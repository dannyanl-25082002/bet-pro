import type { Request, Response, NextFunction } from "express";
import { db, usersTable, userTwoFactorTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { verifyAccessToken } from "../lib/auth";
import { isTokenRevoked } from "../lib/security";

declare global {
  namespace Express {
    interface Request {
      userId?: number;
      userRole?: string;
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
  try {
    const payload = verifyAccessToken(authHeader.slice(7));
    userId = payload.userId;
    issuedAt = payload.iat;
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
    req.userId = user.id;
    req.userRole = user.role;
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
  if (process.env.REQUIRE_ADMIN_2FA !== "true") return false;
  if (req.originalUrl.startsWith("/api/auth/2fa")) return false;
  const [record] = await db.select({ enabled: userTwoFactorTable.enabled }).from(userTwoFactorTable)
    .where(eq(userTwoFactorTable.userId, req.userId!)).limit(1);
  return !record?.enabled;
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
