import crypto from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import {
  db, usersTable, userTwoFactorTable, adminRolesTable, adminUserRolesTable,
  authSessionsTable, authSessionAuditTable,
  adminMfaRecoveryEventsTable, adminMfaRecoveryApprovalsTable,
} from "@workspace/db";
import {
  encryptTwoFactorSecret, generateRecoveryCode, hashPassword, verifyTotp,
} from "./auth";

export interface MfaRecoveryApproval {
  approverId: string;
  token: string;
  expectedTokenSha256: string;
}

export function validateMfaRecoveryApprovals(approvals: readonly [MfaRecoveryApproval, MfaRecoveryApproval]): [string, string] {
  const [first, second] = approvals;
  if (!first.approverId.trim() || !second.approverId.trim() || first.approverId === second.approverId) {
    throw new MfaRecoveryError("APPROVERS_NOT_INDEPENDENT", "Se requieren dos responsables distintos.");
  }
  if (first.token.length < 43 || second.token.length < 43 || first.token === second.token) {
    throw new MfaRecoveryError("INVALID_APPROVAL", "Las autorizaciones no son válidas.");
  }
  const firstHash = sha256(first.token);
  const secondHash = sha256(second.token);
  if (!constantTimeHexEqual(firstHash, first.expectedTokenSha256) ||
      !constantTimeHexEqual(secondHash, second.expectedTokenSha256)) {
    throw new MfaRecoveryError("INVALID_APPROVAL", "Una o ambas autorizaciones no son válidas.");
  }
  if (firstHash === secondHash) {
    throw new MfaRecoveryError("APPROVERS_NOT_INDEPENDENT", "Las dos autorizaciones deben ser diferentes.");
  }
  return [firstHash, secondHash];
}

export interface RecoverSuperAdminMfaInput {
  targetUserId: number;
  incidentId: string;
  reason: string;
  newTotpSecret: string;
  verificationCode: string;
  approvals: readonly [MfaRecoveryApproval, MfaRecoveryApproval];
}

export interface RecoverSuperAdminMfaResult {
  incidentId: string;
  targetUserId: number;
  revokedSessions: number;
  recoveryCodes: string[];
}

export class MfaRecoveryError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message);
    this.name = "MfaRecoveryError";
  }
}

function sha256(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

function constantTimeHexEqual(actual: string, expected: string): boolean {
  if (!/^[a-f0-9]{64}$/i.test(expected) || !/^[a-f0-9]{64}$/i.test(actual)) return false;
  const left = Buffer.from(actual, "hex");
  const right = Buffer.from(expected, "hex");
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

/**
 * Offline break-glass operation. The caller must obtain two independent, one-time
 * operator credentials and verify the replacement authenticator before calling.
 * All database changes, approval consumption, session revocation and audit records
 * commit atomically. No HTTP route exposes this operation.
 */
export async function recoverSuperAdminMfa(input: RecoverSuperAdminMfaInput): Promise<RecoverSuperAdminMfaResult> {
  const { targetUserId, incidentId, reason, newTotpSecret, verificationCode, approvals } = input;

  if (!Number.isSafeInteger(targetUserId) || targetUserId <= 0) {
    throw new MfaRecoveryError("INVALID_TARGET", "El identificador del administrador no es válido.");
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(incidentId)) {
    throw new MfaRecoveryError("INVALID_INCIDENT", "El identificador del incidente no es válido.");
  }
  if (typeof reason !== "string" || reason.trim().length < 20 || reason.trim().length > 500) {
    throw new MfaRecoveryError("INVALID_REASON", "La justificación debe tener entre 20 y 500 caracteres.");
  }
  if (!/^[A-Z2-7]{32}$/.test(newTotpSecret) || !/^\d{6}$/.test(verificationCode)) {
    throw new MfaRecoveryError("INVALID_NEW_FACTOR", "El nuevo factor MFA o su código de verificación no es válido.");
  }
  const counter = verifyTotp(newTotpSecret, verificationCode);
  if (counter === null) {
    throw new MfaRecoveryError("NEW_FACTOR_NOT_VERIFIED", "No se pudo verificar el nuevo autenticador. No se modificó la cuenta.");
  }

  const [first, second] = approvals;
  const [firstHash, secondHash] = validateMfaRecoveryApprovals(approvals);

  // Se generan antes de la transacción; solo se devuelven si el commit termina correctamente.
  const recoveryCodes = Array.from({ length: 10 }, generateRecoveryCode);
  const recoveryHashes = await Promise.all(recoveryCodes.map(hashPassword));
  const encryptedSecret = encryptTwoFactorSecret(newTotpSecret);

  try {
    const revokedSessions = await db.transaction(async (tx) => {
      // Serializa todas las recuperaciones y evita que una autorización concurrente se consuma dos veces.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(731942, 12003)`);

      const [usedFirst] = await tx.select({ id: adminMfaRecoveryApprovalsTable.id })
        .from(adminMfaRecoveryApprovalsTable)
        .where(eq(adminMfaRecoveryApprovalsTable.tokenHash, firstHash)).limit(1);
      const [usedSecond] = await tx.select({ id: adminMfaRecoveryApprovalsTable.id })
        .from(adminMfaRecoveryApprovalsTable)
        .where(eq(adminMfaRecoveryApprovalsTable.tokenHash, secondHash)).limit(1);
      if (usedFirst || usedSecond) throw new MfaRecoveryError("APPROVAL_ALREADY_USED", "Una autorización ya fue consumida y no puede reutilizarse.");

      const [target] = await tx.select({
        id: usersTable.id, email: usersTable.email, role: usersTable.role, status: usersTable.status,
      }).from(usersTable).where(eq(usersTable.id, targetUserId)).for("update").limit(1);
      if (!target || target.role !== "admin") throw new MfaRecoveryError("TARGET_NOT_ADMIN", "La cuenta indicada no es una cuenta administrativa.");
      if (target.status !== "active") throw new MfaRecoveryError("TARGET_NOT_ACTIVE", "La cuenta administrativa está bloqueada; no se puede recuperar MFA.");

      const [superAdmin] = await tx.select({ userId: adminUserRolesTable.userId })
        .from(adminUserRolesTable)
        .innerJoin(adminRolesTable, eq(adminUserRolesTable.roleId, adminRolesTable.id))
        .where(and(eq(adminUserRolesTable.userId, targetUserId), eq(adminRolesTable.key, "super_admin")))
        .limit(1);
      if (!superAdmin) throw new MfaRecoveryError("TARGET_NOT_SUPERADMIN", "La cuenta indicada no tiene el rol superadministrador.");

      const [twoFactor] = await tx.select().from(userTwoFactorTable)
        .where(eq(userTwoFactorTable.userId, targetUserId)).for("update").limit(1);
      if (!twoFactor?.enabled || !twoFactor.secretEncrypted) {
        throw new MfaRecoveryError("MFA_NOT_ENABLED", "La cuenta no tiene MFA activo; esta herramienta solo recupera un factor existente.");
      }

      await tx.insert(adminMfaRecoveryEventsTable).values({
        incidentId,
        targetUserId,
        approver1Id: first.approverId,
        approver2Id: second.approverId,
        reason: reason.trim(),
      });
      await tx.insert(adminMfaRecoveryApprovalsTable).values([
        { incidentId, approverId: first.approverId, tokenHash: firstHash },
        { incidentId, approverId: second.approverId, tokenHash: secondHash },
      ]);

      await tx.update(userTwoFactorTable).set({
        enabled: true,
        secretEncrypted: encryptedSecret,
        pendingSecretEncrypted: null,
        recoveryCodesHash: JSON.stringify(recoveryHashes),
        lastUsedCounter: counter,
        updatedAt: new Date(),
      }).where(eq(userTwoFactorTable.id, twoFactor.id));

      const sessions = await tx.select({ id: authSessionsTable.id })
        .from(authSessionsTable)
        .where(and(eq(authSessionsTable.userId, targetUserId), isNull(authSessionsTable.revokedAt)))
        .for("update");
      const now = new Date();
      if (sessions.length > 0) {
        await tx.update(authSessionsTable).set({
          revokedAt: now,
          revocationReason: "admin_mfa_break_glass_recovery",
        }).where(and(eq(authSessionsTable.userId, targetUserId), isNull(authSessionsTable.revokedAt)));
        await tx.insert(authSessionAuditTable).values(sessions.map(session => ({
          userId: targetUserId,
          sessionId: session.id,
          action: "revoked_all" as const,
          metadata: { reason: "admin_mfa_break_glass_recovery", incidentId },
        })));
      }
      await tx.update(usersTable).set({ tokensValidAfter: now, updatedAt: now }).where(eq(usersTable.id, targetUserId));
      return sessions.length;
    });
    return { incidentId, targetUserId, revokedSessions, recoveryCodes };
  } catch (error) {
    if (error instanceof MfaRecoveryError) throw error;
    const cause = error as { code?: string; cause?: { code?: string } };
    if (cause?.code === "23505" || cause?.cause?.code === "23505") {
      throw new MfaRecoveryError("APPROVAL_ALREADY_USED", "Una autorización ya fue consumida o el incidente ya existe.");
    }
    throw error;
  }
}

