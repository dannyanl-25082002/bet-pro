import { Router } from "express";
import { and, eq, ne, sql } from "drizzle-orm";
import { db, usersTable, adminRolesTable, adminUserRolesTable } from "@workspace/db";
import { requireSuperAdmin } from "../middlewares/auth.middleware";
import { parseRegistration } from "../lib/auth-validation";
import { hashPassword } from "../lib/auth";
import { logAudit } from "../lib/audit";
import { revokeAllSessions } from "../lib/sessions";

const router = Router();
const ASSIGNABLE_ROLES = ["super_admin", "general_admin", "finance_admin", "event_admin", "support_admin"] as const;
type AssignableRole = typeof ASSIGNABLE_ROLES[number];

function isAssignableRole(value: unknown): value is AssignableRole {
  return typeof value === "string" && (ASSIGNABLE_ROLES as readonly string[]).includes(value);
}

router.get("/", requireSuperAdmin, async (req, res) => {
  try {
    const staff = await db.select({
      userId: usersTable.id,
      name: usersTable.name,
      username: usersTable.username,
      email: usersTable.email,
      status: usersTable.status,
      roleKey: adminRolesTable.key,
      roleName: adminRolesTable.name,
      assignedAt: adminUserRolesTable.assignedAt,
      assignedBy: adminUserRolesTable.assignedBy,
    }).from(adminUserRolesTable)
      .innerJoin(usersTable, eq(adminUserRolesTable.userId, usersTable.id))
      .innerJoin(adminRolesTable, eq(adminUserRolesTable.roleId, adminRolesTable.id))
      .orderBy(usersTable.createdAt);
    return res.json({ data: staff });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "No se pudo consultar el personal administrativo" });
  }
});

router.post("/", requireSuperAdmin, async (req, res) => {
  try {
    const roleKey = req.body?.roleKey;
    if (!isAssignableRole(roleKey)) return res.status(400).json({ error: "Rol administrativo no válido" });
    const parsed = parseRegistration(req.body);
    if (!parsed.ok) return res.status(400).json({ error: parsed.error });
    const { name, username, email, phone, password } = parsed.value;
    const passwordHash = await hashPassword(password);
    const created = await db.transaction(async (tx) => {
      const [role] = await tx.select({ id: adminRolesTable.id }).from(adminRolesTable).where(eq(adminRolesTable.key, roleKey)).limit(1);
      if (!role) throw new Error("RBAC_MIGRATION_REQUIRED");
      const [user] = await tx.insert(usersTable).values({ name, username, email, phone, passwordHash, role: "admin" }).returning({
        id: usersTable.id, name: usersTable.name, email: usersTable.email,
      });
      await tx.insert(adminUserRolesTable).values({ userId: user.id, roleId: role.id, assignedBy: req.userId! });
      return user;
    });
    await logAudit({ action: "create_admin", entityType: "admin_user", entityId: created.id, performedBy: req.userId!, details: `Rol asignado: ${roleKey}` });
    return res.status(201).json({ ...created, roleKey });
  } catch (err) {
    if ((err as { code?: string })?.code === "23505" || (err as { cause?: { code?: string } })?.cause?.code === "23505") {
      return res.status(409).json({ error: "El email o nombre de usuario ya existe" });
    }
    if (err instanceof Error && err.message === "RBAC_MIGRATION_REQUIRED") return res.status(503).json({ error: "La migración RBAC debe aplicarse primero" });
    req.log.error(err);
    return res.status(500).json({ error: "No se pudo crear el administrador" });
  }
});

router.patch("/:userId/role", requireSuperAdmin, async (req, res) => {
  try {
    const userId = Number(req.params.userId);
    const roleKey = req.body?.roleKey;
    if (!Number.isSafeInteger(userId) || userId <= 0) return res.status(400).json({ error: "ID no válido" });
    if (!isAssignableRole(roleKey)) return res.status(400).json({ error: "Rol administrativo no válido" });
    if (userId === req.userId) return res.status(400).json({ error: "No puedes cambiar tu propio rol desde esta sesión" });
    const result = await db.transaction(async (tx) => {
      const [target] = await tx.select({ id: usersTable.id, role: usersTable.role }).from(usersTable)
        .where(eq(usersTable.id, userId)).for("update").limit(1);
      if (!target || target.role !== "admin") throw new Error("ADMIN_NOT_FOUND");
      const [role] = await tx.select({ id: adminRolesTable.id }).from(adminRolesTable).where(eq(adminRolesTable.key, roleKey)).limit(1);
      if (!role) throw new Error("RBAC_MIGRATION_REQUIRED");
      if (roleKey !== "super_admin") {
        const currentSuper = await tx.select({ userId: adminUserRolesTable.userId }).from(adminUserRolesTable)
          .innerJoin(adminRolesTable, eq(adminUserRolesTable.roleId, adminRolesTable.id))
          .where(and(eq(adminRolesTable.key, "super_admin"), eq(adminUserRolesTable.userId, userId))).limit(1);
        if (currentSuper.length) {
          const others = await tx.select({ count: sql<number>`count(*)::int` }).from(adminUserRolesTable)
            .innerJoin(adminRolesTable, eq(adminUserRolesTable.roleId, adminRolesTable.id))
            .innerJoin(usersTable, eq(adminUserRolesTable.userId, usersTable.id))
            .where(and(eq(adminRolesTable.key, "super_admin"), eq(usersTable.status, "active"), ne(usersTable.id, userId)));
          if (Number(others[0]?.count ?? 0) === 0) throw new Error("LAST_SUPERADMIN");
        }
      }
      await tx.delete(adminUserRolesTable).where(eq(adminUserRolesTable.userId, userId));
      await tx.insert(adminUserRolesTable).values({ userId, roleId: role.id, assignedBy: req.userId! });
      return { userId, roleKey };
    });
    await logAudit({ action: "change_admin_role", entityType: "admin_user", entityId: userId, performedBy: req.userId!, details: `Nuevo rol: ${roleKey}` });
    return res.json(result);
  } catch (err) {
    if (err instanceof Error && err.message === "ADMIN_NOT_FOUND") return res.status(404).json({ error: "Administrador no encontrado" });
    if (err instanceof Error && err.message === "LAST_SUPERADMIN") return res.status(409).json({ error: "No puedes retirar el último superadministrador activo" });
    if (err instanceof Error && err.message === "RBAC_MIGRATION_REQUIRED") return res.status(503).json({ error: "La migración RBAC debe aplicarse primero" });
    req.log.error(err);
    return res.status(500).json({ error: "No se pudo cambiar el rol administrativo" });
  }
});

router.post("/:userId/block", requireSuperAdmin, async (req, res) => {
  try {
    const userId = Number(req.params.userId);
    if (!Number.isSafeInteger(userId) || userId <= 0) return res.status(400).json({ error: "ID no válido" });
    if (userId === req.userId) return res.status(400).json({ error: "No puedes bloquear tu propia cuenta" });
    const superAdmin = await db.select({ id: adminUserRolesTable.userId }).from(adminUserRolesTable)
      .innerJoin(adminRolesTable, eq(adminUserRolesTable.roleId, adminRolesTable.id))
      .where(and(eq(adminUserRolesTable.userId, userId), eq(adminRolesTable.key, "super_admin"))).limit(1);
    if (superAdmin.length) {
      const active = await db.select({ count: sql<number>`count(*)::int` }).from(adminUserRolesTable)
        .innerJoin(adminRolesTable, eq(adminUserRolesTable.roleId, adminRolesTable.id))
        .innerJoin(usersTable, eq(adminUserRolesTable.userId, usersTable.id))
        .where(and(eq(adminRolesTable.key, "super_admin"), eq(usersTable.status, "active"), ne(usersTable.id, userId)));
      if (Number(active[0]?.count ?? 0) === 0) return res.status(409).json({ error: "No puedes bloquear el último superadministrador activo" });
    }
    const [updated] = await db.update(usersTable).set({ status: "blocked", updatedAt: new Date() })
      .where(and(eq(usersTable.id, userId), eq(usersTable.role, "admin"))).returning({ id: usersTable.id });
    if (!updated) return res.status(404).json({ error: "Administrador no encontrado" });
    await revokeAllSessions(userId, "admin_blocked");
    await logAudit({ action: "block_admin", entityType: "admin_user", entityId: userId, performedBy: req.userId!, details: "Cuenta administrativa bloqueada" });
    return res.json({ message: "Administrador bloqueado" });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "No se pudo bloquear el administrador" });
  }
});

export default router;
