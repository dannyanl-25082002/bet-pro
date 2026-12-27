import { Router } from "express";
import { timingSafeEqual } from "node:crypto";
import { db, usersTable, adminRolesTable, adminUserRolesTable, auditLogTable } from "@workspace/db";
import { eq, sql } from "drizzle-orm";
import { parseRegistration } from "../lib/auth-validation";
import { hashPassword } from "../lib/auth";

const router = Router();

/**
 * Inicializa el primer superadministrador desde variables de entorno.
 * Es idempotente: si ya existe un rol super_admin asignado, no modifica cuentas.
 * Se ejecuta después de las migraciones y antes de abrir el puerto HTTP.
 */
export async function initializeSuperAdminFromEnvironment(): Promise<"disabled" | "already-exists" | "created"> {
  if (process.env.SUPERADMIN_BOOTSTRAP_ENABLED !== "true") return "disabled";

  return db.transaction(async (tx) => {
    // Mismo candado que el endpoint manual: evita carreras entre instancias de Render.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(731942, 12001)`);

    const existing = await tx.select({ id: adminUserRolesTable.userId })
      .from(adminUserRolesTable)
      .innerJoin(adminRolesTable, eq(adminUserRolesTable.roleId, adminRolesTable.id))
      .where(eq(adminRolesTable.key, "super_admin"))
      .limit(1);
    // La comprobación ocurre antes de leer/validar secretos: después del primer alta,
    // el arranque sigue funcionando aunque se retiren las variables sensibles.
    if (existing.length > 0) return "already-exists";

    const token = process.env.SUPERADMIN_BOOTSTRAP_TOKEN;
    if (!token || Buffer.byteLength(token, "utf8") < 32) {
      throw new Error("SUPERADMIN_BOOTSTRAP_TOKEN debe contener al menos 32 bytes");
    }
    if (process.env.SUPERADMIN_BOOTSTRAP_ACCEPT_TERMS !== "true") {
      throw new Error("SUPERADMIN_BOOTSTRAP_ACCEPT_TERMS debe ser true para aceptar los términos");
    }

    const parsed = parseRegistration({
      name: process.env.SUPERADMIN_BOOTSTRAP_NAME,
      username: process.env.SUPERADMIN_BOOTSTRAP_USERNAME,
      email: process.env.SUPERADMIN_BOOTSTRAP_EMAIL,
      phone: process.env.SUPERADMIN_BOOTSTRAP_PHONE,
      password: process.env.SUPERADMIN_BOOTSTRAP_PASSWORD,
      acceptTerms: true,
    });
    if (!parsed.ok) throw new Error(`Configuración SUPERADMIN_BOOTSTRAP inválida: ${parsed.error}`);

    const { name, username, email, phone, password } = parsed.value;
    const duplicate = await tx.select({ id: usersTable.id }).from(usersTable)
      .where(sql`lower(email) = ${email.toLowerCase()} OR lower(username) = ${username.toLowerCase()}`)
      .limit(1);
    if (duplicate.length > 0) {
      throw new Error("La cuenta indicada ya existe, pero todavía no tiene el rol super_admin; requiere revisión manual");
    }

    const [role] = await tx.select({ id: adminRolesTable.id }).from(adminRolesTable)
      .where(eq(adminRolesTable.key, "super_admin")).limit(1);
    if (!role) throw new Error("No existe el rol super_admin; verifica que las migraciones RBAC se hayan aplicado");

    const passwordHash = await hashPassword(password);
    const [user] = await tx.insert(usersTable).values({
      name, username, email, phone, passwordHash, role: "admin", termsAcceptedAt: new Date(),
    }).returning({ id: usersTable.id, email: usersTable.email });

    await tx.insert(adminUserRolesTable).values({
      userId: user.id, roleId: role.id, assignedBy: user.id,
    });
    await tx.insert(auditLogTable).values({
      action: "bootstrap_super_admin",
      entityType: "admin_user",
      entityId: user.id,
      performedBy: user.id,
      details: "Primer superadministrador creado desde variables de entorno",
    });
    return "created";
  });
}

function validBootstrapSecret(provided: unknown, expected: string): boolean {
  if (typeof provided !== "string") return false;
  const providedBytes = Buffer.from(provided, "utf8");
  const expectedBytes = Buffer.from(expected, "utf8");
  if (providedBytes.length !== expectedBytes.length) return false;
  return timingSafeEqual(providedBytes, expectedBytes);
}

/**
 * One-time bootstrap. Requires a high-entropy server-side secret and an empty super-admin slot.
 * It never creates sample users and cannot be used again after the first super-admin is assigned.
 */
router.post("/super-admin", async (req, res) => {
  const expected = process.env.SUPERADMIN_BOOTSTRAP_TOKEN;
  if (!expected || Buffer.byteLength(expected, "utf8") < 32) {
    return res.status(503).json({ error: "El bootstrap administrativo no está habilitado" });
  }
  if (!validBootstrapSecret(req.get("X-Superadmin-Bootstrap-Token"), expected)) {
    return res.status(404).json({ error: "Recurso no disponible" });
  }

  const parsed = parseRegistration(req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  const { name, username, email, phone, password } = parsed.value;

  try {
    const created = await db.transaction(async (tx) => {
      // Serializa intentos concurrentes: solo una petición puede ocupar el primer puesto.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(731942, 12001)`);
      const existing = await tx.select({ id: adminUserRolesTable.userId })
        .from(adminUserRolesTable)
        .innerJoin(adminRolesTable, eq(adminUserRolesTable.roleId, adminRolesTable.id))
        .where(eq(adminRolesTable.key, "super_admin"))
        .limit(1);
      if (existing.length > 0) throw new Error("SUPERADMIN_ALREADY_INITIALIZED");

      const duplicate = await tx.select({ id: usersTable.id }).from(usersTable)
        .where(sql`lower(email) = ${email.toLowerCase()} OR lower(username) = ${username.toLowerCase()}`)
        .limit(1);
      if (duplicate.length > 0) throw new Error("ACCOUNT_ALREADY_EXISTS");

      const [role] = await tx.select({ id: adminRolesTable.id }).from(adminRolesTable)
        .where(eq(adminRolesTable.key, "super_admin")).limit(1);
      if (!role) throw new Error("RBAC_MIGRATION_REQUIRED");

      const passwordHash = await hashPassword(password);
      const [user] = await tx.insert(usersTable).values({
        name, username, email, phone, passwordHash, role: "admin", termsAcceptedAt: new Date(),
      }).returning({ id: usersTable.id, email: usersTable.email });

      await tx.insert(adminUserRolesTable).values({ userId: user.id, roleId: role.id, assignedBy: user.id });
      await tx.insert(auditLogTable).values({
        action: "bootstrap_super_admin", entityType: "admin_user", entityId: user.id,
        performedBy: user.id, details: "Primer superadministrador inicializado mediante bootstrap de un solo uso",
      });
      return user;
    });

    return res.status(201).json({ message: "Superadministrador inicializado. Configura 2FA antes de operar.", user: created });
  } catch (err) {
    if (err instanceof Error && err.message === "SUPERADMIN_ALREADY_INITIALIZED") {
      return res.status(409).json({ error: "El superadministrador ya fue inicializado" });
    }
    if (err instanceof Error && err.message === "ACCOUNT_ALREADY_EXISTS") {
      return res.status(409).json({ error: "El email o usuario ya existe" });
    }
    if (err instanceof Error && err.message === "RBAC_MIGRATION_REQUIRED") {
      return res.status(503).json({ error: "La migración RBAC debe aplicarse antes del bootstrap" });
    }
    req.log.error(err);
    return res.status(500).json({ error: "No se pudo inicializar el superadministrador" });
  }
});

export default router;
