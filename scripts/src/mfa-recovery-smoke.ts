import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { db, pool, usersTable, adminRolesTable, adminUserRolesTable, userTwoFactorTable, authSessionsTable, adminMfaRecoveryEventsTable, adminMfaRecoveryApprovalsTable } from "@workspace/db";
import { decryptTwoFactorSecret, encryptTwoFactorSecret, generateTotpSecret, hashPassword } from "../../artifacts/api-server/src/lib/auth";
import { MfaRecoveryError, recoverSuperAdminMfa } from "../../artifacts/api-server/src/lib/admin-mfa-recovery";

function totp(secret: string): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0, buffer = 0;
  const bytes: number[] = [];
  for (const char of secret) {
    buffer = (buffer << 5) | alphabet.indexOf(char);
    bits += 5;
    if (bits >= 8) { bytes.push((buffer >>> (bits - 8)) & 255); bits -= 8; }
  }
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const digest = createHmac("sha1", Buffer.from(bytes)).update(counter).digest();
  const offset = digest[digest.length - 1] & 15;
  const binary = ((digest[offset] & 127) << 24) | ((digest[offset + 1] & 255) << 16) | ((digest[offset + 2] & 255) << 8) | (digest[offset + 3] & 255);
  return String(binary % 1_000_000).padStart(6, "0");
}
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
function check(label: string, ok: boolean) { if (!ok) throw new Error(`MFA recovery smoke failed: ${label}`); console.log(`  ✔ ${label}`); }

async function main() {
  console.log("\nMFA recovery PostgreSQL integration");
  const stamp = Date.now();
  const [user] = await db.insert(usersTable).values({
    name: "CI Recovery", username: `recovery-${stamp}`, email: `recovery-${stamp}@example.test`,
    phone: "5355550011", passwordHash: await hashPassword("RecoverySmoke123!"),
    role: "admin", emailVerifiedAt: new Date(), termsAcceptedAt: new Date(),
  }).returning({ id: usersTable.id });
  const [role] = await db.select({ id: adminRolesTable.id }).from(adminRolesTable).where(eq(adminRolesTable.key, "super_admin")).limit(1);
  if (!role) throw new Error("super_admin role missing");
  await db.insert(adminUserRolesTable).values({ userId: user.id, roleId: role.id, assignedBy: user.id });
  const oldSecret = generateTotpSecret();
  await db.insert(userTwoFactorTable).values({ userId: user.id, enabled: true, secretEncrypted: encryptTwoFactorSecret(oldSecret), recoveryCodesHash: "[]" });
  const now = new Date();
  const sessionIds = [randomUUID(), randomUUID()];
  await db.insert(authSessionsTable).values(sessionIds.map(id => ({
    id, userId: user.id, userAgent: "ci-recovery", createdAt: now, lastUsedAt: now,
    expiresAt: new Date(now.getTime() + 3600000), absoluteExpiresAt: new Date(now.getTime() + 86400000),
  })));

  const token1 = randomBytes(32).toString("base64url"), token2 = randomBytes(32).toString("base64url");
  const approver1Id = "ci-security-approver", approver2Id = "ci-operations-approver";
  const base = {
    targetUserId: user.id,
    reason: "CI integration test: controlled recovery after administrator MFA lockout.",
    approvals: [
      { approverId: approver1Id, token: token1, expectedTokenSha256: hash(token1) },
      { approverId: approver2Id, token: token2, expectedTokenSha256: hash(token2) },
    ] as const,
  };
  const invalid = generateTotpSecret();
  let invalidRejected = false;
  try {
    await recoverSuperAdminMfa({ ...base, incidentId: randomUUID(), newTotpSecret: invalid, verificationCode: totp(invalid),
      approvals: [base.approvals[0], { ...base.approvals[1], expectedTokenSha256: "0".repeat(64) }] });
  } catch (error) { invalidRejected = error instanceof MfaRecoveryError && error.code === "INVALID_APPROVAL"; }
  check("rechaza autorizaciones inválidas antes de cambiar la cuenta", invalidRejected);

  const secretA = generateTotpSecret(), secretB = generateTotpSecret();
  const outcomes = await Promise.allSettled([
    recoverSuperAdminMfa({ ...base, incidentId: randomUUID(), newTotpSecret: secretA, verificationCode: totp(secretA) }),
    recoverSuperAdminMfa({ ...base, incidentId: randomUUID(), newTotpSecret: secretB, verificationCode: totp(secretB) }),
  ]);
  const successes = outcomes.filter(x => x.status === "fulfilled");
  check("solo una recuperación concurrente consume el par de autorizaciones", successes.length === 1);
  if (successes.length !== 1 || successes[0].status !== "fulfilled") throw new Error("Recovery concurrency test failed");
  const result = successes[0].value;
  check("se generan diez códigos de recuperación", result.recoveryCodes.length === 10);
  check("se revocan las sesiones de la cuenta", result.revokedSessions === 2);
  const sessions = await db.select().from(authSessionsTable).where(eq(authSessionsTable.userId, user.id));
  check("todas las sesiones quedan revocadas", sessions.length === 2 && sessions.every(s => s.revokedAt && s.revocationReason === "admin_mfa_break_glass_recovery"));
  const approvals = await db.select().from(adminMfaRecoveryApprovalsTable).where(eq(adminMfaRecoveryApprovalsTable.incidentId, result.incidentId));
  check("se guardan dos hashes de autorizaciones", approvals.length === 2 && approvals.every(a => a.tokenHash !== token1 && a.tokenHash !== token2));
  const [newFactor] = await db.select().from(userTwoFactorTable).where(eq(userTwoFactorTable.id, twoFactor.id)).limit(1);
  check("el secreto nuevo almacenado corresponde al autenticador verificado", Boolean(newFactor?.secretEncrypted && decryptTwoFactorSecret(newFactor.secretEncrypted) === (result.incidentId === incident1 ? secret1 : secret2)));
  const events = await db.select().from(adminMfaRecoveryEventsTable).where(eq(adminMfaRecoveryEventsTable.incidentId, result.incidentId));
  check("queda un evento con dos responsables distintos", events.length === 1 && events[0].approver1Id !== events[0].approver2Id);

  let replayRejected = false;
  try {
    const again = generateTotpSecret();
    await recoverSuperAdminMfa({ ...base, incidentId: randomUUID(), newTotpSecret: again, verificationCode: totp(again) });
  } catch (error) { replayRejected = error instanceof MfaRecoveryError && error.code === "APPROVAL_ALREADY_USED"; }
  check("las autorizaciones no se pueden reutilizar", replayRejected);
  let immutable = false;
  try {
    await db.execute(sql`UPDATE admin_mfa_recovery_events SET reason = 'tampered' WHERE incident_id = ${result.incidentId}`);
  } catch {
    immutable = true;
  }
  check("el registro de recuperación es inmutable", immutable);
  console.log("MFA recovery PostgreSQL integration: PASS");
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => { await pool.end().catch(() => undefined); });
