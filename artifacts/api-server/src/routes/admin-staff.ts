import { Router } from "express";
import { and, eq, ne, sql } from "drizzle-orm";
import { db, usersTable, adminRolesTable, adminUserRolesTable, adminPermissionsTable, adminRolePermissionsTable, auditLogTable } from "@workspace/db";
import { requireSuperAdmin } from "../middlewares/auth.middleware";
import { parseRegistration } from "../lib/auth-validation";
import { hashPassword } from "../lib/auth";
import { revokeAllSessions } from "../lib/sessions";

const router = Router();
function isAssignableRole(value: unknown): value is string { return typeof value === "string" && /^[a-z][a-z0-9_]{2,39}$/.test(value); }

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
      const [user] = await tx.insert(usersTable).values({ name, username, email, phone, passwordHash, role: "admin", termsAcceptedAt: new Date() }).returning({
        id: usersTable.id, name: usersTable.name, email: usersTable.email,
      });
      await tx.insert(adminUserRolesTable).values({ userId: user.id, roleId: role.id, assignedBy: req.userId! });
      await tx.insert(auditLogTable).values({
        action: "create_admin", entityType: "admin_user", entityId: user.id,
        performedBy: req.userId!, details: `Rol asignado: ${roleKey}`,
      });
      return user;
    });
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
      await tx.execute(sql`SELECT pg_advisory_xact_lock(731942, 12002)`);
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
      await tx.insert(auditLogTable).values({
        action: "change_admin_role", entityType: "admin_user", entityId: userId,
        performedBy: req.userId!, details: `Nuevo rol: ${roleKey}`,
      });
      return { userId, roleKey };
    });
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
    const updated = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(731942, 12002)`);
      const [target] = await tx.select({ id: usersTable.id, status: usersTable.status }).from(usersTable)
        .where(and(eq(usersTable.id, userId), eq(usersTable.role, "admin"))).for("update").limit(1);
      if (!target) throw new Error("ADMIN_NOT_FOUND");
      const isSuperAdmin = await tx.select({ id: adminUserRolesTable.userId }).from(adminUserRolesTable)
        .innerJoin(adminRolesTable, eq(adminUserRolesTable.roleId, adminRolesTable.id))
        .where(and(eq(adminUserRolesTable.userId, userId), eq(adminRolesTable.key, "super_admin"))).limit(1);
      if (isSuperAdmin.length) {
        const active = await tx.select({ count: sql<number>`count(*)::int` }).from(adminUserRolesTable)
          .innerJoin(adminRolesTable, eq(adminUserRolesTable.roleId, adminRolesTable.id))
          .innerJoin(usersTable, eq(adminUserRolesTable.userId, usersTable.id))
          .where(and(eq(adminRolesTable.key, "super_admin"), eq(usersTable.status, "active"), ne(usersTable.id, userId)));
        if (Number(active[0]?.count ?? 0) === 0) throw new Error("LAST_SUPERADMIN");
      }
      const [row] = await tx.update(usersTable).set({ status: "blocked", updatedAt: new Date() })
        .where(and(eq(usersTable.id, userId), eq(usersTable.status, "active"))).returning({ id: usersTable.id });
      await tx.insert(auditLogTable).values({
        action: "block_admin", entityType: "admin_user", entityId: userId,
        performedBy: req.userId!, details: "Cuenta administrativa bloqueada",
      });
      return row ?? { id: userId };
    });
    await revokeAllSessions(userId, "admin_blocked");
    return res.json({ message: "Administrador bloqueado" });
  } catch (err) {
    if (err instanceof Error && err.message === "ADMIN_NOT_FOUND") return res.status(404).json({ error: "Administrador no encontrado" });
    if (err instanceof Error && err.message === "LAST_SUPERADMIN") return res.status(409).json({ error: "No puedes bloquear el último superadministrador activo" });
    req.log.error(err);
    return res.status(500).json({ error: "No se pudo bloquear el administrador" });
  }
});


router.get("/roles", requireSuperAdmin, async (req, res) => {
  try {
    const roles = await db.select({
      id: adminRolesTable.id, key: adminRolesTable.key, name: adminRolesTable.name,
      isSystem: adminRolesTable.isSystem, permission: adminPermissionsTable.key,
    }).from(adminRolesTable)
      .leftJoin(adminRolePermissionsTable, eq(adminRolePermissionsTable.roleId, adminRolesTable.id))
      .leftJoin(adminPermissionsTable, eq(adminRolePermissionsTable.permissionId, adminPermissionsTable.id))
      .orderBy(adminRolesTable.key);
    const grouped = new Map<number, { id: number; key: string; name: string; isSystem: boolean; permissions: string[] }>();
    for (const row of roles) {
      const item = grouped.get(row.id) ?? { id: row.id, key: row.key, name: row.name, isSystem: row.isSystem, permissions: [] };
      if (row.permission) item.permissions.push(row.permission);
      grouped.set(row.id, item);
    }
    return res.json({ data: [...grouped.values()] });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "No se pudieron consultar los roles" });
  }
});

router.post("/roles", requireSuperAdmin, async (req, res) => {
  try {
    const { key, name, permissions } = req.body ?? {};
    if (typeof key !== "string" || !/^[a-z][a-z0-9_]{2,39}$/.test(key) || typeof name !== "string" || name.trim().length < 3 || name.trim().length > 80) {
      return res.status(400).json({ error: "Clave o nombre de rol no válido" });
    }
    if (!Array.isArray(permissions) || permissions.length === 0 || permissions.length > 40 || !permissions.every((p: unknown) => typeof p === "string") || new Set(permissions).size !== permissions.length) {
      return res.status(400).json({ error: "Debes indicar permisos válidos para el rol" });
    }
    if (permissions.includes("admins.manage")) return res.status(400).json({ error: "La gestión de administradores es exclusiva del superadministrador" });
    const created = await db.transaction(async (tx) => {
      const known = await tx.select({ id: adminPermissionsTable.id, key: adminPermissionsTable.key }).from(adminPermissionsTable);
      const byKey = new Map(known.map(p => [p.key, p.id]));
      if (permissions.some((p: string) => !byKey.has(p))) throw new Error("UNKNOWN_PERMISSION");
      const [role] = await tx.insert(adminRolesTable).values({ key, name: name.trim(), isSystem: false }).returning({ id: adminRolesTable.id, key: adminRolesTable.key, name: adminRolesTable.name });
      await tx.insert(adminRolePermissionsTable).values(permissions.map((p: string) => ({ roleId: role.id, permissionId: byKey.get(p)! })));
      await tx.insert(auditLogTable).values({
        action: "create_admin_role", entityType: "admin_role", entityId: role.id,
        performedBy: req.userId!, details: `Rol personalizado creado: ${key}`,
      });
      return role;
    });
    return res.status(201).json({ ...created, permissions });
  } catch (err) {
    if ((err as { code?: string })?.code === "23505" || (err as { cause?: { code?: string } })?.cause?.code === "23505") return res.status(409).json({ error: "La clave de rol ya existe" });
    if (err instanceof Error && err.message === "UNKNOWN_PERMISSION") return res.status(400).json({ error: "Uno o más permisos no existen" });
    req.log.error(err);
    return res.status(500).json({ error: "No se pudo crear el rol" });
  }
});

router.put("/roles/:roleId/permissions", requireSuperAdmin, async (req, res) => {
  try {
    const roleId = Number(req.params.roleId);
    const permissions = req.body?.permissions;
    if (!Number.isSafeInteger(roleId) || roleId <= 0) return res.status(400).json({ error: "ID de rol no válido" });
    if (!Array.isArray(permissions) || permissions.length > 40 || !permissions.every((p: unknown) => typeof p === "string") || new Set(permissions).size !== permissions.length) return res.status(400).json({ error: "Lista de permisos no válida" });
    if (permissions.includes("admins.manage")) return res.status(400).json({ error: "La gestión de administradores es exclusiva del superadministrador" });
    const result = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(731942, 12002)`);
      const [role] = await tx.select().from(adminRolesTable).where(eq(adminRolesTable.id, roleId)).for("update").limit(1);
      if (!role) throw new Error("ROLE_NOT_FOUND");
      if (role.isSystem) throw new Error("SYSTEM_ROLE_IMMUTABLE");
      const known = await tx.select({ id: adminPermissionsTable.id, key: adminPermissionsTable.key }).from(adminPermissionsTable);
      const byKey = new Map(known.map(p => [p.key, p.id]));
      if (permissions.some((p: string) => !byKey.has(p))) throw new Error("UNKNOWN_PERMISSION");
      await tx.delete(adminRolePermissionsTable).where(eq(adminRolePermissionsTable.roleId, roleId));
      if (permissions.length) await tx.insert(adminRolePermissionsTable).values(permissions.map((p: string) => ({ roleId, permissionId: byKey.get(p)! })));
      await tx.insert(auditLogTable).values({
        action: "update_admin_role_permissions", entityType: "admin_role", entityId: roleId,
        performedBy: req.userId!, details: JSON.stringify(permissions),
      });
      return { roleId, permissions };
    });
    return res.json(result);
  } catch (err) {
    if (err instanceof Error && err.message === "ROLE_NOT_FOUND") return res.status(404).json({ error: "Rol no encontrado" });
    if (err instanceof Error && err.message === "SYSTEM_ROLE_IMMUTABLE") return res.status(409).json({ error: "Los roles de sistema no se modifican; crea un rol personalizado" });
    if (err instanceof Error && err.message === "UNKNOWN_PERMISSION") return res.status(400).json({ error: "Uno o más permisos no existen" });
    req.log.error(err);
    return res.status(500).json({ error: "No se pudieron actualizar los permisos" });
  }
});


router.get("/permissions", requireSuperAdmin, async (req, res) => {
  try {
    const permissions = await db.select({ key: adminPermissionsTable.key, description: adminPermissionsTable.description })
      .from(adminPermissionsTable).orderBy(adminPermissionsTable.key);
    return res.json({ data: permissions });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "No se pudieron consultar los permisos disponibles" });
  }
});

export default router;
