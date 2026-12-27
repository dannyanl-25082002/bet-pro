import { Router } from "express";
import type { Request, Response } from "express";
import crypto from "node:crypto";
import { db, usersTable, userTwoFactorTable, authSessionsTable, authSessionAuditTable, adminUserRolesTable, adminRolesTable } from "@workspace/db";
import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { hashPassword, comparePassword, signAccessToken, verifyRefreshToken, signTwoFactorToken, verifyTwoFactorToken, encryptTwoFactorSecret, decryptTwoFactorSecret, generateTotpSecret, generateRecoveryCode, verifyTotp, getTotpCounter, createOtpAuthUrl } from "../lib/auth";
import { requireAuth, requireAdmin } from "../middlewares/auth.middleware";
import { normalizeEmail, parseRegistration, validatePassword } from "../lib/auth-validation";
import { createRateLimiter } from "../lib/rate-limit";
import { isTokenRevoked, parseAllowedOrigins, isTrustedRequestOrigin } from "../lib/security";
import { buildPasswordResetEmail, buildVerifyEmail, buildEmailChangedNotice, sendEmail } from "../lib/mailer";
import { logger } from "../lib/logger";
import { createSession, rotateRefreshToken, revokeAllSessions, revokeSession, toSessionSummary } from "../lib/sessions";

const router = Router();
const limiter = createRateLimiter();

// Las respuestas de autenticación nunca deben almacenarse en cachés compartidas o del navegador.
router.use((_req, res, next) => {
  res.setHeader("Cache-Control", "no-store, private");
  res.setHeader("Pragma", "no-cache");
  next();
});
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

const REFRESH_COOKIE = "betpro_refresh";
const REFRESH_COOKIE_MAX_AGE = 7 * 24 * HOUR;
function setRefreshCookie(res: Response, token: string): void {
  res.cookie(REFRESH_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/api/auth",
    maxAge: REFRESH_COOKIE_MAX_AGE,
  });
}
function clearRefreshCookie(res: Response): void {
  res.clearCookie(REFRESH_COOKIE, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/api/auth",
  });
}

/** Devuelve true (y responde 429) si la clave superó el máximo dentro de la ventana. */
async function rateLimited(res: Response, key: string, maxAttempts: number, windowMs: number): Promise<boolean> {
  try {
    const { limited, retryAfterSec } = await limiter.hit(key, maxAttempts, windowMs);
    if (!limited) return false;
    res.setHeader("Retry-After", String(retryAfterSec));
    res.status(429).json({ error: "Demasiados intentos. Espera unos minutos e inténtalo de nuevo." });
    return true;
  } catch (err) {
    logger.error({ err }, "No se pudo consultar el limitador compartido");
    res.status(503).json({ error: "Servicio temporalmente no disponible. Inténtalo de nuevo." });
    return true;
  }
}

function clientIp(req: Request): string {
  return req.ip || "unknown";
}

/** Evita CSRF en endpoints que crean o renuevan la cookie HttpOnly. */
function hasTrustedOrigin(req: Request): boolean {
  const allowed = [
    ...parseAllowedOrigins(process.env.CORS_ORIGINS),
    ...parseAllowedOrigins(process.env.APP_URL),
  ].filter(value => process.env.NODE_ENV !== "production" || value.startsWith("https://"));
  return isTrustedRequestOrigin(req.get("origin"), process.env.NODE_ENV, allowed);
}

// Búsqueda de email sin distinguir mayúsculas (también encuentra cuentas antiguas guardadas con mayúsculas).
const emailEquals = (email: string) => sql`lower(${usersTable.email}) = ${email}`;

function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } } | null;
  return e?.code === "23505" || e?.cause?.code === "23505";
}

/** Genera el enlace de verificación del correo (24 h) y lo envía. Nunca debe romper la operación que lo llama. */
async function issueEmailVerification(user: { id: number; email: string }): Promise<boolean> {
  const token = crypto.randomBytes(32).toString("hex");
  await db.update(usersTable).set({ emailVerifyToken: hashResetToken(token), emailVerifyExpiry: new Date(Date.now() + 24 * HOUR) }).where(eq(usersTable.id, user.id));
  const appUrl = (process.env.APP_URL || "").replace(/\/+$/, "");
  if (!appUrl && process.env.NODE_ENV === "production") {
    logger.error("APP_URL no está configurada: no se puede construir el enlace de verificación");
    return false;
  }
  const verifyUrl = `${appUrl}/verify-email?token=${token}`;
  if (process.env.NODE_ENV !== "production") logger.info({ verifyUrl }, "Enlace de verificación (solo desarrollo)");
  return sendEmail(buildVerifyEmail(user.email, verifyUrl));
}

let dummyHashPromise: Promise<string> | null = null;
/** Para que un email inexistente tarde lo mismo que uno real (evita enumerar cuentas por tiempo de respuesta). */
function burnPasswordCheck(password: string) {
  dummyHashPromise ??= hashPassword(crypto.randomBytes(16).toString("hex"));
  return dummyHashPromise.then(hash => comparePassword(password, hash));
}

function formatUser(user: typeof usersTable.$inferSelect) {
  return {
    id: user.id,
    name: user.name,
    username: user.username,
    email: user.email,
    phone: user.phone,
    role: user.role,
    status: user.status,
    balance: parseFloat(user.balance),
    retainedBalance: parseFloat(user.retainedBalance),
    emailVerified: Boolean(user.emailVerifiedAt),
    createdAt: user.createdAt,
  };
}

function hashResetToken(token: string) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function parseRecoveryHashes(value: string | null | undefined): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

async function consumeRecoveryCode(record: typeof userTwoFactorTable.$inferSelect, code: string) {
  // Bloquea la fila para impedir que dos solicitudes consuman simultáneamente el mismo código.
  return db.transaction(async (tx) => {
    const [current] = await tx.select().from(userTwoFactorTable)
      .where(eq(userTwoFactorTable.id, record.id)).for("update");
    if (!current?.enabled) return false;
    const hashes = parseRecoveryHashes(current.recoveryCodesHash);
    for (let index = 0; index < hashes.length; index++) {
      if (await comparePassword(code.replace(/[-\s]/g, "").toUpperCase(), hashes[index])) {
        hashes.splice(index, 1);
        await tx.update(userTwoFactorTable)
          .set({ recoveryCodesHash: JSON.stringify(hashes), lastUsedCounter: getTotpCounter(), updatedAt: new Date() })
          .where(eq(userTwoFactorTable.id, current.id));
        return true;
      }
    }
    return false;
  });
}

/** Verifica y marca un TOTP dentro del mismo bloqueo para impedir su reutilización concurrente. */
async function consumeTotpCode(userId: number, code: string): Promise<number | null> {
  return db.transaction(async (tx) => {
    const [current] = await tx.select().from(userTwoFactorTable)
      .where(eq(userTwoFactorTable.userId, userId)).for("update");
    if (!current?.enabled || !current.secretEncrypted) return null;
    const counter = verifyTotp(decryptTwoFactorSecret(current.secretEncrypted), code, current.lastUsedCounter);
    if (counter === null) return null;
    await tx.update(userTwoFactorTable)
      .set({ lastUsedCounter: counter, updatedAt: new Date() })
      .where(eq(userTwoFactorTable.id, current.id));
    return counter;
  });
}

// POST /api/auth/register
router.post("/register", async (req, res) => {
  try {
    if (!hasTrustedOrigin(req)) return res.status(403).json({ error: "Origen no permitido" });
    if (await rateLimited(res, `register:${clientIp(req)}`, 10, HOUR)) return;
    const parsed = parseRegistration(req.body);
    if (!parsed.ok) return res.status(400).json({ error: parsed.error });
    const { name, username, email, phone, password } = parsed.value;
    const existing = await db.select({ id: usersTable.id }).from(usersTable).where(emailEquals(email)).limit(1);
    if (existing.length > 0) return res.status(400).json({ error: "El email ya está registrado" });
    const existingUsername = await db.select({ id: usersTable.id }).from(usersTable).where(sql`lower(${usersTable.username}) = ${username.toLowerCase()}`).limit(1);
    if (existingUsername.length > 0) return res.status(400).json({ error: "El nombre de usuario ya está en uso" });
    const passwordHash = await hashPassword(password);
    const [user] = await db.insert(usersTable).values({ name, username, email, phone, passwordHash, termsAcceptedAt: new Date() }).returning();
    issueEmailVerification(user).then(sent => { if (!sent) logger.error({ userId: user.id }, "Verification email was not delivered"); }).catch(err => logger.error({ err, userId: user.id }, "Could not issue verification email"));
    const session = await createSession(user, req);
    setRefreshCookie(res, session.refreshToken);
    return res.status(201).json({ accessToken: session.accessToken, user: formatUser(user) });
  } catch (err) {
    if (isUniqueViolation(err)) return res.status(400).json({ error: "El email o el nombre de usuario ya están registrados" });
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// POST /api/auth/login
// Límite por IP (alto, porque muchos usuarios comparten IP en redes móviles) y límite por cuenta (bajo).
router.post("/login", async (req, res) => {
  try {
    if (!hasTrustedOrigin(req)) return res.status(403).json({ error: "Origen no permitido" });
    if (await rateLimited(res, `login-ip:${clientIp(req)}`, 100, 15 * MINUTE)) return;
    const email = normalizeEmail(req.body?.email);
    const password = req.body?.password;
    if (!email || typeof password !== "string" || !password) {
      return res.status(400).json({ error: "Email y contraseña requeridos" });
    }
    const accountKey = `login-account:${email}`;
    if (await rateLimited(res, accountKey, 10, 15 * MINUTE)) return;
    const [user] = await db.select().from(usersTable).where(emailEquals(email)).limit(1);
    if (!user) {
      await burnPasswordCheck(password);
      return res.status(401).json({ error: "Credenciales inválidas" });
    }
    // Primero la contraseña: así un tercero no puede saber si una cuenta existe o está bloqueada.
    const valid = await comparePassword(password, user.passwordHash);
    if (!valid) {
      return res.status(401).json({ error: "Credenciales inválidas" });
    }
    if (user.status === "blocked") {
      return res.status(403).json({ error: "Cuenta bloqueada. Contacta al administrador." });
    }
    await limiter.reset(accountKey);
    if (user.role === "admin") {
      const [twoFactor] = await db.select().from(userTwoFactorTable).where(eq(userTwoFactorTable.userId, user.id)).limit(1);
      if (twoFactor?.enabled && twoFactor.secretEncrypted) {
        return res.json({ twoFactorRequired: true, tempToken: signTwoFactorToken({ userId: user.id, role: user.role }) });
      }
    }
    const session = await createSession(user, req);
    setRefreshCookie(res, session.refreshToken);
    return res.json({ accessToken: session.accessToken, user: formatUser(user) });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// POST /api/auth/refresh
router.post("/refresh", async (req, res) => {
  try {
    if (!hasTrustedOrigin(req)) return res.status(403).json({ error: "Origen no permitido" });
    if (await rateLimited(res, `refresh:${clientIp(req)}`, 300, 15 * MINUTE)) return;
    const refreshToken = req.cookies?.[REFRESH_COOKIE];
    if (typeof refreshToken !== "string" || !refreshToken) return res.status(401).json({ error: "Sesión no disponible" });
    let payload: ReturnType<typeof verifyRefreshToken>;
    try {
      payload = verifyRefreshToken(refreshToken);
    } catch {
      clearRefreshCookie(res);
      return res.status(401).json({ error: "Refresh token inválido" });
    }
    const [user] = await db.select().from(usersTable).where(eq(usersTable.id, payload.userId)).limit(1);
    if (!user || isTokenRevoked(payload.iat, user.tokensValidAfter)) {
      clearRefreshCookie(res);
      return res.status(401).json({ error: "Sesión no válida" });
    }
    if (user.status === "blocked") {
      clearRefreshCookie(res);
      return res.status(403).json({ error: "Cuenta bloqueada. Contacta al administrador." });
    }
    const rotation = await rotateRefreshToken(refreshToken, payload);
    if (rotation.status !== "ok") {
      clearRefreshCookie(res);
      if (rotation.status === "reuse") {
        logger.warn({ userId: user.id, sessionId: payload.sessionId }, "Reutilización de refresh token detectada; sesión revocada");
      }
      return res.status(401).json({ error: "Sesión no válida. Inicia sesión nuevamente." });
    }
    const newAccessToken = signAccessToken({ userId: user.id, role: user.role, sessionId: rotation.sessionId });
    setRefreshCookie(res, rotation.refreshToken);
    return res.json({ accessToken: newAccessToken, user: formatUser(user) });
  } catch (err) {
    req.log.error(err);
    // Un fallo de PostgreSQL no invalida una cookie válida: el cliente puede reintentar.
    return res.status(503).json({ error: "No se pudo renovar la sesión temporalmente" });
  }
});

// POST /api/auth/logout — revoca los tokens existentes de la cuenta y elimina la cookie local.
router.post("/logout", requireAuth, async (req, res) => {
  try {
    if (!hasTrustedOrigin(req)) return res.status(403).json({ error: "Origen no permitido" });
    await revokeSession(req.userId!, req.sessionId!, "logout");
    clearRefreshCookie(res);
    return res.status(204).end();
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "No se pudo cerrar la sesión" });
  }
});

// GET /api/auth/sessions — sesiones activas del usuario autenticado.
router.get("/sessions", requireAuth, async (req, res) => {
  try {
    const sessions = await db.select().from(authSessionsTable)
      .where(and(
        eq(authSessionsTable.userId, req.userId!),
        isNull(authSessionsTable.revokedAt),
        gt(authSessionsTable.expiresAt, new Date()),
      ))
      .orderBy(desc(authSessionsTable.lastUsedAt));
    return res.json({ sessions: sessions.map(session => toSessionSummary(session, req.sessionId!)) });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "No se pudieron consultar las sesiones" });
  }
});

// DELETE /api/auth/sessions/:sessionId — revoca una sesión concreta del propio usuario.
router.delete("/sessions/:sessionId", requireAuth, async (req, res) => {
  try {
    if (!hasTrustedOrigin(req)) return res.status(403).json({ error: "Origen no permitido" });
    const sessionParam = req.params.sessionId;
    const sessionId = Array.isArray(sessionParam) ? sessionParam[0] : sessionParam;
    if (typeof sessionId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sessionId)) {
      return res.status(400).json({ error: "Identificador de sesión inválido" });
    }
    const revoked = await revokeSession(req.userId!, sessionId, "user_revoked");
    if (!revoked) return res.status(404).json({ error: "Sesión no encontrada" });
    if (sessionId === req.sessionId) clearRefreshCookie(res);
    return res.status(204).end();
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "No se pudo revocar la sesión" });
  }
});

// DELETE /api/auth/sessions — revoca todas las sesiones del usuario, incluida la actual.
router.delete("/sessions", requireAuth, async (req, res) => {
  try {
    if (!hasTrustedOrigin(req)) return res.status(403).json({ error: "Origen no permitido" });
    await revokeAllSessions(req.userId!, "user_revoked_all");
    clearRefreshCookie(res);
    return res.status(204).end();
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "No se pudieron revocar las sesiones" });
  }
});

// POST /api/auth/forgot-password
// Siempre responde igual exista o no la cuenta. El email se envía en segundo plano.
router.post("/forgot-password", async (req, res) => {
  const genericResponse = { message: "Si el email existe, recibirás instrucciones para recuperar tu contraseña." };
  try {
    if (await rateLimited(res, `forgot-ip:${clientIp(req)}`, 20, HOUR)) return;
    const email = normalizeEmail(req.body?.email);
    if (!email) return res.json(genericResponse);
    if (await rateLimited(res, `forgot-account:${email}`, 3, HOUR)) return;
    const [user] = await db.select().from(usersTable).where(emailEquals(email)).limit(1);
    if (user && user.status !== "blocked") {
      const token = crypto.randomBytes(32).toString("hex");
      const expiry = new Date(Date.now() + HOUR);
      await db.update(usersTable).set({ resetToken: hashResetToken(token), resetTokenExpiry: expiry }).where(eq(usersTable.id, user.id));
      const appUrl = (process.env.APP_URL || "").replace(/\/+$/, "");
      if (!appUrl && process.env.NODE_ENV === "production") {
        logger.error("APP_URL no está configurada: no se puede construir el enlace de recuperación");
      } else {
        const resetUrl = `${appUrl}/reset-password?token=${token}`;
        if (process.env.NODE_ENV !== "production") logger.info({ resetUrl }, "Enlace de recuperación (solo desarrollo)");
        void sendEmail(buildPasswordResetEmail(user.email, resetUrl)).then(sent => {
          if (!sent) logger.error({ userId: user.id }, "Password recovery email could not be delivered");
        });
      }
    }
    return res.json(genericResponse);
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// POST /api/auth/reset-password
router.post("/reset-password", async (req, res) => {
  try {
    if (await rateLimited(res, `reset-ip:${clientIp(req)}`, 20, 15 * MINUTE)) return;
    const { token, password } = req.body ?? {};
    if (typeof token !== "string" || !token || typeof password !== "string") return res.status(400).json({ error: "Token y contraseña requeridos" });
    const passwordError = validatePassword(password);
    if (passwordError) return res.status(400).json({ error: passwordError });
    const [user] = await db.select().from(usersTable).where(eq(usersTable.resetToken, hashResetToken(token))).limit(1);
    if (!user || !user.resetTokenExpiry || user.resetTokenExpiry < new Date()) {
      return res.status(400).json({ error: "Token inválido o expirado" });
    }
    const passwordHash = await hashPassword(password);
    // Al restablecer la contraseña se cierran todas las sesiones abiertas de la cuenta.
    await db.update(usersTable).set({ passwordHash, resetToken: null, resetTokenExpiry: null, tokensValidAfter: new Date() }).where(eq(usersTable.id, user.id));
    await revokeAllSessions(user.id, "password_reset");
    clearRefreshCookie(res);
    return res.json({ message: "Contraseña actualizada correctamente" });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// GET /api/auth/2fa/status
router.get("/2fa/status", requireAdmin, async (req, res) => {
  const [record] = await db.select().from(userTwoFactorTable).where(eq(userTwoFactorTable.userId, req.userId!)).limit(1);
  return res.json({ enabled: Boolean(record?.enabled) });
});

// POST /api/auth/2fa/setup
router.post("/2fa/setup", requireAdmin, async (req, res) => {
  try {
    const [user] = await db.select().from(usersTable).where(eq(usersTable.id, req.userId!)).limit(1);
    if (!user) return res.status(404).json({ error: "Usuario no encontrado" });
    const secret = generateTotpSecret();
    const encrypted = encryptTwoFactorSecret(secret);
    const [existing] = await db.select().from(userTwoFactorTable).where(eq(userTwoFactorTable.userId, user.id)).limit(1);
    if (existing) {
      await db.update(userTwoFactorTable).set({ pendingSecretEncrypted: encrypted, updatedAt: new Date() }).where(eq(userTwoFactorTable.id, existing.id));
    } else {
      await db.insert(userTwoFactorTable).values({ userId: user.id, pendingSecretEncrypted: encrypted });
    }
    return res.json({ secret, otpauthUrl: createOtpAuthUrl(secret, user.email) });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "No se pudo iniciar la configuración de doble verificación" });
  }
});

// POST /api/auth/2fa/verify-setup
router.post("/2fa/verify-setup", requireAdmin, async (req, res) => {
  try {
    const setupKey = `2fa-setup:${req.userId}`;
    if (await rateLimited(res, setupKey, 10, 15 * MINUTE)) return;
    const [record] = await db.select().from(userTwoFactorTable).where(eq(userTwoFactorTable.userId, req.userId!)).limit(1);
    if (!record?.pendingSecretEncrypted) return res.status(400).json({ error: "Primero inicia la configuración de doble verificación" });
    const secret = decryptTwoFactorSecret(record.pendingSecretEncrypted);
    const counter = verifyTotp(secret, req.body.code);
    if (counter === null) return res.status(400).json({ error: "Código inválido o expirado" });
    const recoveryCodes = Array.from({ length: 8 }, generateRecoveryCode);
    const recoveryHashes = await Promise.all(recoveryCodes.map(code => hashPassword(code)));
    // Activar MFA y revocar las sesiones anteriores en una sola transacción.
    // createSession bloquea la misma fila de usuario, evitando que un login antiguo sobreviva al cambio.
    await db.transaction(async (tx) => {
      await tx.select({ id: usersTable.id }).from(usersTable)
        .where(eq(usersTable.id, req.userId!)).for("update");
      await tx.update(userTwoFactorTable).set({
        enabled: true,
        secretEncrypted: record.pendingSecretEncrypted,
        pendingSecretEncrypted: null,
        recoveryCodesHash: JSON.stringify(recoveryHashes),
        lastUsedCounter: counter,
        updatedAt: new Date(),
      }).where(eq(userTwoFactorTable.id, record.id));
      const activeSessions = await tx.select({ id: authSessionsTable.id }).from(authSessionsTable)
        .where(and(eq(authSessionsTable.userId, req.userId!), isNull(authSessionsTable.revokedAt), gt(authSessionsTable.expiresAt, new Date())))
        .for("update");
      if (activeSessions.length > 0) {
        const now = new Date();
        await tx.update(authSessionsTable).set({ revokedAt: now, revocationReason: "two_factor_enabled" })
          .where(and(eq(authSessionsTable.userId, req.userId!), isNull(authSessionsTable.revokedAt)));
        await tx.insert(authSessionAuditTable).values(activeSessions.map(session => ({
          userId: req.userId!,
          sessionId: session.id,
          action: "revoked_all" as const,
          metadata: { reason: "two_factor_enabled" },
        })));
      }
    });
    await limiter.reset(setupKey);
    return res.json({ enabled: true, recoveryCodes, reauthenticate: true });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "No se pudo activar la doble verificación" });
  }
});

// POST /api/auth/2fa/verify
router.post("/2fa/verify", async (req, res) => {
  try {
    if (await rateLimited(res, `2fa-ip:${clientIp(req)}`, 60, 15 * MINUTE)) return;
    if (!hasTrustedOrigin(req)) return res.status(403).json({ error: "Origen no permitido" });
    const { tempToken, code } = req.body ?? {};
    const normalizedCode = typeof code === "string" ? code.replace(/[-\s]/g, "") : "";
    if (typeof tempToken !== "string" || !tempToken || !/^(?:\d{6}|[a-fA-F0-9]{10})$/.test(normalizedCode)) {
      return res.status(400).json({ error: "Token temporal y código válido requeridos" });
    }
    const payload = verifyTwoFactorToken(tempToken);
    const twoFactorKey = `2fa-account:${payload.userId}`;
    if (await rateLimited(res, twoFactorKey, 10, 15 * MINUTE)) return;
    if (payload.role !== "admin") return res.status(403).json({ error: "La doble verificación solo aplica a administradores" });
    const [record] = await db.select().from(userTwoFactorTable).where(eq(userTwoFactorTable.userId, payload.userId)).limit(1);
    if (!record?.enabled || !record.secretEncrypted) return res.status(400).json({ error: "La doble verificación no está activa" });
    const counter = await consumeTotpCode(payload.userId, normalizedCode);
    if (counter === null) {
      const consumed = await consumeRecoveryCode(record, normalizedCode);
      if (!consumed) return res.status(401).json({ error: "Código inválido o ya utilizado" });
    }
    const [user] = await db.select().from(usersTable).where(eq(usersTable.id, payload.userId)).limit(1);
    // El rol y el estado actuales prevalecen sobre los claims emitidos al iniciar el desafío 2FA.
    if (!user || user.status !== "active" || user.role !== "admin") {
      return res.status(403).json({ error: "Cuenta administrativa no disponible" });
    }
    await limiter.reset(twoFactorKey);
    const session = await createSession(user, req);
    setRefreshCookie(res, session.refreshToken);
    return res.json({ accessToken: session.accessToken, user: formatUser(user) });
  } catch {
    return res.status(401).json({ error: "Verificación inválida o expirada" });
  }
});

// POST /api/auth/2fa/disable
router.post("/2fa/disable", requireAdmin, async (req, res) => {
  try {
    const disableKey = `2fa-disable:${req.userId}`;
    if (await rateLimited(res, disableKey, 5, 15 * MINUTE)) return;
    if (process.env.REQUIRE_ADMIN_2FA === "true") {
      return res.status(403).json({ error: "La política de la plataforma exige mantener la doble verificación activa", code: "ADMIN_MFA_REQUIRED" });
    }
    const superAdminRole = await db.select({ userId: adminUserRolesTable.userId })
      .from(adminUserRolesTable)
      .innerJoin(adminRolesTable, eq(adminUserRolesTable.roleId, adminRolesTable.id))
      .where(and(eq(adminUserRolesTable.userId, req.userId!), eq(adminRolesTable.key, "super_admin")))
      .limit(1);
    if (superAdminRole.length > 0) {
      return res.status(403).json({ error: "La verificación en dos pasos es obligatoria y no puede desactivarse para el superadministrador", code: "SUPER_ADMIN_MFA_REQUIRED" });
    }
    const { password, code } = req.body;
    const [user] = await db.select().from(usersTable).where(eq(usersTable.id, req.userId!)).limit(1);
    const [record] = await db.select().from(userTwoFactorTable).where(eq(userTwoFactorTable.userId, req.userId!)).limit(1);
    if (!user || !record?.enabled || !record.secretEncrypted) return res.status(400).json({ error: "La doble verificación no está activa" });
    if (!password || !(await comparePassword(password, user.passwordHash))) return res.status(400).json({ error: "Contraseña incorrecta" });
    const validTotp = verifyTotp(decryptTwoFactorSecret(record.secretEncrypted), code, record.lastUsedCounter);
    if (validTotp === null && !(await consumeRecoveryCode(record, String(code)))) return res.status(400).json({ error: "Código inválido" });
    await db.delete(userTwoFactorTable).where(eq(userTwoFactorTable.id, record.id));
    await limiter.reset(disableKey);
    return res.json({ message: "Doble verificación desactivada" });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "No se pudo desactivar la doble verificación" });
  }
});

// POST /api/auth/change-password
router.post("/change-password", requireAuth, async (req, res) => {
  try {
    if (await rateLimited(res, `change-password:${req.userId}`, 10, 15 * MINUTE)) return;
    const { currentPassword, newPassword } = req.body ?? {};
    if (typeof currentPassword !== "string" || !currentPassword) return res.status(400).json({ error: "La contraseña actual es obligatoria" });
    const passwordError = validatePassword(newPassword);
    if (passwordError) return res.status(400).json({ error: passwordError });
    if (newPassword === currentPassword) return res.status(400).json({ error: "La nueva contraseña debe ser distinta de la actual" });
    const [user] = await db.select().from(usersTable).where(eq(usersTable.id, req.userId!)).limit(1);
    if (!user) return res.status(404).json({ error: "Usuario no encontrado" });
    const valid = await comparePassword(currentPassword, user.passwordHash);
    if (!valid) return res.status(400).json({ error: "Contraseña actual incorrecta" });
    const passwordHash = await hashPassword(newPassword);
    // Revoca todas las sesiones existentes y crea una sesión nueva para el dispositivo actual.
    await db.update(usersTable).set({ passwordHash, tokensValidAfter: new Date() }).where(eq(usersTable.id, user.id));
    await revokeAllSessions(user.id, "password_changed");
    const session = await createSession(user, req);
    setRefreshCookie(res, session.refreshToken);
    return res.json({ message: "Contraseña actualizada correctamente", accessToken: session.accessToken });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// POST /api/auth/verify-email
router.post("/verify-email", async (req, res) => {
  try {
    if (await rateLimited(res, `verify-ip:${clientIp(req)}`, 30, 15 * MINUTE)) return;
    const token = req.body?.token;
    if (typeof token !== "string" || !token) return res.status(400).json({ error: "Token requerido" });
    const [user] = await db.select().from(usersTable).where(eq(usersTable.emailVerifyToken, hashResetToken(token))).limit(1);
    if (!user || !user.emailVerifyExpiry || user.emailVerifyExpiry < new Date()) {
      return res.status(400).json({ error: "El enlace no es válido o ya venció. Solicita uno nuevo desde tu cuenta." });
    }
    await db.update(usersTable).set({ emailVerifiedAt: new Date(), emailVerifyToken: null, emailVerifyExpiry: null }).where(eq(usersTable.id, user.id));
    return res.json({ message: "Correo verificado correctamente" });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// POST /api/auth/resend-verification
router.post("/resend-verification", requireAuth, async (req, res) => {
  try {
    if (await rateLimited(res, `resend-verification:${req.userId}`, 3, HOUR)) return;
    const [user] = await db.select().from(usersTable).where(eq(usersTable.id, req.userId!)).limit(1);
    if (!user) return res.status(404).json({ error: "Usuario no encontrado" });
    if (user.emailVerifiedAt) return res.json({ message: "Tu correo ya está verificado" });
    const sent = await issueEmailVerification(user);
    if (!sent) return res.status(503).json({ error: "No se pudo enviar el correo. Inténtalo más tarde." });
    return res.json({ message: "Te enviamos un nuevo enlace de verificación" });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// POST /api/auth/change-email
// Pide la contraseña, deja el correo nuevo sin verificar y avisa al correo anterior.
router.post("/change-email", requireAuth, async (req, res) => {
  try {
    if (await rateLimited(res, `change-email:${req.userId}`, 5, HOUR)) return;
    const newEmail = normalizeEmail(req.body?.newEmail);
    const { password } = req.body ?? {};
    if (!newEmail) return res.status(400).json({ error: "El correo nuevo no es válido" });
    if (typeof password !== "string" || !password) return res.status(400).json({ error: "La contraseña es obligatoria" });
    const [user] = await db.select().from(usersTable).where(eq(usersTable.id, req.userId!)).limit(1);
    if (!user) return res.status(404).json({ error: "Usuario no encontrado" });
    if (!(await comparePassword(password, user.passwordHash))) return res.status(400).json({ error: "Contraseña incorrecta" });
    if (newEmail === user.email.toLowerCase()) return res.status(400).json({ error: "Ese ya es tu correo actual" });
    const taken = await db.select({ id: usersTable.id }).from(usersTable).where(sql`lower(${usersTable.email}) = ${newEmail} AND ${usersTable.id} <> ${user.id}`).limit(1);
    if (taken.length > 0) return res.status(409).json({ error: "Ese correo ya está en uso" });
    const previousEmail = user.email;
    const [updated] = await db.update(usersTable)
      .set({ email: newEmail, emailVerifiedAt: null, emailVerifyToken: null, emailVerifyExpiry: null, updatedAt: new Date() })
      .where(eq(usersTable.id, user.id)).returning();
    issueEmailVerification(updated).then(sent => { if (!sent) logger.error({ userId: updated.id }, "Verification email was not delivered after email change"); }).catch(err => logger.error({ err, userId: updated.id }, "Could not issue verification email after email change"));
    void sendEmail(buildEmailChangedNotice(previousEmail, newEmail));
    return res.json(formatUser(updated));
  } catch (err) {
    if (isUniqueViolation(err)) return res.status(409).json({ error: "Ese correo ya está en uso" });
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

export default router;
