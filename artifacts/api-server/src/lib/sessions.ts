import crypto from "node:crypto";
import type { Request } from "express";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import {
  db, usersTable, authSessionsTable, authRefreshTokensTable, authSessionAuditTable,
} from "@workspace/db";
import type { AuthSession } from "@workspace/db";
import { signAccessToken, signRefreshToken } from "./auth";

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;

function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export interface SessionTokenPayload {
  accessToken: string;
  refreshToken: string;
  sessionId: string;
}

export async function createSession(
  user: { id: number; role: string },
  req: Request,
): Promise<SessionTokenPayload> {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
  const absoluteExpiresAt = new Date(now.getTime() + MAX_SESSION_LIFETIME_MS);
  const sessionId = crypto.randomUUID();
  const tokenId = crypto.randomUUID();
  const refreshToken = signRefreshToken({ userId: user.id, sessionId, tokenId });

  let accessToken = "";
  await db.transaction(async (tx) => {
    // Retención acotada: conserva sesiones expiradas 30 días para diagnóstico y luego elimina
    // como máximo 100 por autenticación; la auditoría append-only permanece.
    await tx.execute(sql`DELETE FROM auth_sessions
      WHERE id IN (
        SELECT id FROM auth_sessions
        WHERE expires_at < now() - interval '30 days'
        ORDER BY expires_at
        LIMIT 100
      )`);
    const [currentUser] = await tx.select({ role: usersTable.role, status: usersTable.status })
      .from(usersTable).where(eq(usersTable.id, user.id)).for("update");
    if (!currentUser || currentUser.status !== "active") {
      throw new Error("La cuenta ya no está disponible para iniciar sesión");
    }
    accessToken = signAccessToken({ userId: user.id, role: currentUser.role, sessionId });
    await tx.insert(authSessionsTable).values({
      id: sessionId,
      userId: user.id,
      userAgent: String(req.get("user-agent") ?? "").slice(0, 512) || null,
      createdAt: now,
      lastUsedAt: now,
      expiresAt,
      absoluteExpiresAt,
    });
    await tx.insert(authRefreshTokensTable).values({
      id: tokenId,
      sessionId,
      tokenHash: hashToken(refreshToken),
      issuedAt: now,
      expiresAt,
    });
    await tx.insert(authSessionAuditTable).values({
      userId: user.id,
      sessionId,
      action: "created",
      metadata: { userAgent: String(req.get("user-agent") ?? "").slice(0, 128) },
    });
  });

  return { accessToken, refreshToken, sessionId };
}

export type RefreshRotationResult =
  | { status: "ok"; refreshToken: string; sessionId: string }
  | { status: "reuse" | "invalid" };

export async function rotateRefreshToken(
  rawToken: string,
  payload: { userId: number; sessionId: string; tokenId: string },
): Promise<RefreshRotationResult> {
  return db.transaction(async (tx) => {
    const [tokenRecord] = await tx.select().from(authRefreshTokensTable)
      .where(and(
        eq(authRefreshTokensTable.id, payload.tokenId),
        eq(authRefreshTokensTable.sessionId, payload.sessionId),
      )).for("update");
    if (!tokenRecord || tokenRecord.tokenHash !== hashToken(rawToken) || tokenRecord.expiresAt <= new Date()) {
      return { status: "invalid" };
    }

    const [session] = await tx.select().from(authSessionsTable)
      .where(and(
        eq(authSessionsTable.id, payload.sessionId),
        eq(authSessionsTable.userId, payload.userId),
      )).for("update");
    if (!session) return { status: "invalid" };

    if (tokenRecord.consumedAt) {
      if (!session.revokedAt) {
        const now = new Date();
        await tx.update(authSessionsTable).set({
          revokedAt: now,
          revocationReason: "refresh_token_reuse",
        }).where(eq(authSessionsTable.id, session.id));
        await tx.insert(authSessionAuditTable).values({
          userId: payload.userId,
          sessionId: session.id,
          action: "reuse_detected",
          metadata: { tokenId: payload.tokenId },
        });
      }
      return { status: "reuse" };
    }

    const now = new Date();
    if (session.revokedAt || session.expiresAt <= now || session.absoluteExpiresAt <= now) return { status: "invalid" };

    const expiresAt = new Date(Math.min(now.getTime() + SESSION_TTL_MS, session.absoluteExpiresAt.getTime()));
    const nextTokenId = crypto.randomUUID();
    const nextRefreshToken = signRefreshToken({
      userId: payload.userId,
      sessionId: session.id,
      tokenId: nextTokenId,
    });
    await tx.update(authRefreshTokensTable).set({
      consumedAt: now,
      replacedBy: nextTokenId,
    }).where(eq(authRefreshTokensTable.id, tokenRecord.id));
    await tx.insert(authRefreshTokensTable).values({
      id: nextTokenId,
      sessionId: session.id,
      tokenHash: hashToken(nextRefreshToken),
      issuedAt: now,
      expiresAt,
    });
    await tx.update(authSessionsTable).set({
      lastUsedAt: now,
      expiresAt,
    }).where(eq(authSessionsTable.id, session.id));
    await tx.insert(authSessionAuditTable).values({
      userId: payload.userId,
      sessionId: session.id,
      action: "refreshed",
      metadata: {},
    });
    return { status: "ok", refreshToken: nextRefreshToken, sessionId: session.id };
  });
}

export async function revokeSession(userId: number, sessionId: string, reason: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [session] = await tx.select().from(authSessionsTable)
      .where(and(eq(authSessionsTable.id, sessionId), eq(authSessionsTable.userId, userId)))
      .for("update");
    if (!session) return false;
    if (session.revokedAt) return true;
    const now = new Date();
    await tx.update(authSessionsTable).set({ revokedAt: now, revocationReason: reason }).where(eq(authSessionsTable.id, sessionId));
    await tx.insert(authSessionAuditTable).values({
      userId,
      sessionId,
      action: "revoked",
      metadata: { reason },
    });
    return true;
  });
}

export async function revokeAllSessions(userId: number, reason: string): Promise<number> {
  return db.transaction(async (tx) => {
    // Serializa el cierre global con createSession, que bloquea la misma fila de usuario.
    // Así un login concurrente no puede insertar una sesión fuera del conjunto revocado.
    const [user] = await tx.select({ id: usersTable.id }).from(usersTable)
      .where(eq(usersTable.id, userId)).for("update");
    if (!user) return 0;
    const active = await tx.select({ id: authSessionsTable.id }).from(authSessionsTable)
      .where(and(eq(authSessionsTable.userId, userId), isNull(authSessionsTable.revokedAt), gt(authSessionsTable.expiresAt, new Date())));
    if (active.length === 0) return 0;
    const now = new Date();
    await tx.update(authSessionsTable).set({ revokedAt: now, revocationReason: reason })
      .where(and(eq(authSessionsTable.userId, userId), isNull(authSessionsTable.revokedAt)));
    await tx.insert(authSessionAuditTable).values(active.map((session) => ({
      userId,
      sessionId: session.id,
      action: "revoked_all" as const,
      metadata: { reason },
    })));
    return active.length;
  });
}

export function toSessionSummary(session: AuthSession, currentSessionId: string) {
  return {
    id: session.id,
    userAgent: session.userAgent,
    createdAt: session.createdAt,
    lastUsedAt: session.lastUsedAt,
    expiresAt: session.expiresAt,
    current: session.id === currentSessionId,
  };
}
