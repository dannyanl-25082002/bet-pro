import type { Request, Response, NextFunction } from "express";
import { db, usersTable, userTwoFactorTable, authSessionsTable, adminUserRolesTable, adminRolesTable, adminRolePermissionsTable, adminPermissionsTable } from "@workspace/db";
import { and, eq, gt, isNull } from "drizzle-orm";
import { verifyAccessToken } from "../lib/auth";
import { isTokenRevoked } from "../lib/security";

declare global {
  namespace Express {
    interface Request {
      userId?: number;
      userRole?: string;
      sessionId?: string;
    }
  }
}

/**
 * Valida el token y confirma en base de datos que la cuenta existe y no está bloqueada.
 * El rol se toma de la base de datos (no del token), así que un bloqueo o un cambio de rol
 * surten efecto de inmediato y no cuando caduque el token.
 */
export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith("Bearer ")) {
    res.status(401).json({ error: "No autorizado" });
    return;
  }
  let userId: number;
  let issuedAt: number | undefined;
  let sessionId: string;
  try {
    const payload = verifyAccessToken(authHeader.slice(7));
    userId = payload.userId;
    issuedAt = payload.iat;
    sessionId = payload.sessionId;
  } catch {
    res.status(401).json({ error: "Token inválido o expirado" });
    return;
  }
  try {
    const [user] = await db.select({ id: usersTable.id, role: usersTable.role, status: usersTable.status, tokensValidAfter: usersTable.tokensValidAfter })
      .from(usersTable).where(eq(usersTable.id, userId)).limit(1);
    if (!user || isTokenRevoked(issuedAt, user.tokensValidAfter)) {
      res.status(401).json({ error: "Token inválido o expirado" });
      return;
    }
    if (user.status === "blocked") {
      res.status(403).json({ error: "Cuenta bloqueada. Contacta al administrador." });
      return;
    }
    const [session] = await db.select({ id: authSessionsTable.id }).from(authSessionsTable)
      .where(and(
        eq(authSessionsTable.id, sessionId),
        eq(authSessionsTable.userId, user.id),
        isNull(authSessionsTable.revokedAt),
        gt(authSessionsTable.expiresAt, new Date()),
      )).limit(1);
    if (!session) {
      res.status(401).json({ error: "Sesión revocada o expirada" });
      return;
    }
    req.userId = user.id;
    req.userRole = user.role;
    req.sessionId = session.id;
    next();
  } catch (err) {
    req.log?.error(err);
    res.status(500).json({ error: "Error interno" });
  }
}

/**
 * Con REQUIRE_ADMIN_2FA=true, un admin sin 2FA activado solo puede usar las rutas de configuración del 2FA
 * (/api/auth/2fa/*) hasta que lo active. Actívalo cuando todos los admins ya tengan 2FA configurado.
 */
async function adminMissingRequiredTwoFactor(req: Request): Promise<boolean> {
  if (req.originalUrl.startsWith("/api/auth/2fa")) return false;
  const [record] = await db.select({ enabled: userTwoFactorTable.enabled }).from(userTwoFactorTable)
    .where(eq(userTwoFactorTable.userId, req.userId!)).limit(1);
  if (record?.enabled) return false;
  if (process.env.REQUIRE_ADMIN_2FA === "true") return true;
  const superAdminRole = await db.select({ userId: adminUserRolesTable.userId })
    .from(adminUserRolesTable)
    .innerJoin(adminRolesTable, eq(adminUserRolesTable.roleId, adminRolesTable.id))
    .where(and(eq(adminUserRolesTable.userId, req.userId!), eq(adminRolesTable.key, "super_admin")))
    .limit(1);
  return superAdminRole.length > 0;
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  void requireAuth(req, res, async () => {
    if (req.userRole !== "admin") {
      res.status(403).json({ error: "Acceso denegado" });
      return;
    }
    try {
      if (await adminMissingRequiredTwoFactor(req)) {
        res.status(403).json({ error: "Debes activar la verificación en dos pasos para usar el panel de administración", code: "TWO_FACTOR_SETUP_REQUIRED" });
        return;
      }
    } catch (err) {
      req.log?.error(err);
      res.status(500).json({ error: "Error interno" });
      return;
    }
    next();
  });
}

/** Verifica permisos contra PostgreSQL en cada solicitud; nunca confía en permisos enviados por el cliente. */
export function requirePermission(permission: string) {
  return (req: Request, res: Response, next: NextFunction): void => {
    void requireAuth(req, res, async () => {
      try {
        if (req.userRole !== "admin") {
          res.status(403).json({ error: "Acceso denegado" });
          return;
        }
        const rows = await db.select({ permission: adminPermissionsTable.key })
          .from(adminUserRolesTable)
          .innerJoin(adminRolesTable, eq(adminUserRolesTable.roleId, adminRolesTable.id))
          .innerJoin(adminRolePermissionsTable, eq(adminRolePermissionsTable.roleId, adminRolesTable.id))
          .innerJoin(adminPermissionsTable, eq(adminRolePermissionsTable.permissionId, adminPermissionsTable.id))
          .where(and(eq(adminUserRolesTable.userId, req.userId!), eq(adminPermissionsTable.key, permission)))
          .limit(1);
        if (rows.length === 0) {
          res.status(403).json({ error: "No tienes permiso para realizar esta acción", code: "PERMISSION_DENIED" });
          return;
        }
        if (await adminMissingRequiredTwoFactor(req)) {
          res.status(403).json({ error: "Debes activar la verificación en dos pasos para usar el panel de administración", code: "TWO_FACTOR_SETUP_REQUIRED" });
          return;
        }
        next();
      } catch (err) {
        req.log?.error(err);
        res.status(500).json({ error: "Error interno" });
      }
    });
  };
}

/** Solo un usuario asignado explícitamente al rol de superadministrador puede administrar personal y privilegios. */
export function requireSuperAdmin(req: Request, res: Response, next: NextFunction): void {
  void requireAuth(req, res, async () => {
    try {
      const rows = await db.select({ userId: adminUserRolesTable.userId })
        .from(adminUserRolesTable)
        .innerJoin(adminRolesTable, eq(adminUserRolesTable.roleId, adminRolesTable.id))
        .where(and(eq(adminUserRolesTable.userId, req.userId!), eq(adminRolesTable.key, "super_admin")))
        .limit(1);
      if (rows.length === 0) {
        res.status(403).json({ error: "Se requiere el rol de superadministrador", code: "SUPER_ADMIN_REQUIRED" });
        return;
      }
      const [twoFactor] = await db.select({ enabled: userTwoFactorTable.enabled }).from(userTwoFactorTable)
        .where(eq(userTwoFactorTable.userId, req.userId!)).limit(1);
      if (!twoFactor?.enabled) {
        res.status(403).json({ error: "El superadministrador debe activar la verificación en dos pasos antes de administrar la plataforma", code: "SUPER_ADMIN_2FA_REQUIRED" });
        return;
      }
      next();
    } catch (err) {
      req.log?.error(err);
      res.status(500).json({ error: "Error interno" });
    }
  });
}
