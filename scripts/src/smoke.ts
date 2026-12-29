import { createHmac, randomUUID } from "node:crypto";
import { encryptTwoFactorSecret, generateTotpSecret, hashPassword } from "../../artifacts/api-server/src/lib/auth";
import { db, pool } from "@workspace/db";
import { sql } from "drizzle-orm";
import { createRateLimiter } from "../../artifacts/api-server/src/lib/rate-limit";
import { hashRateLimitKey } from "../../artifacts/api-server/src/lib/rate-limit-key";
/**
 * Recorrido de punta a punta contra una API en marcha:
 * registro → depósito → aprobación → apuesta → liquidación → retiro → conciliación → seguridad de sesión.
 *
 * Uso (SOLO contra desarrollo o staging: liquida un evento real de la base):
 *   API_URL=http://localhost:3000 ADMIN_EMAIL=... ADMIN_PASSWORD=... pnpm --filter @workspace/scripts run smoke
 *
 * El smoke activa un secreto 2FA de prueba en el admin y valida el desafío completo.
 */
const BASE = (process.env.API_URL ?? "http://localhost:3000").replace(/\/+$/, "");
const ADMIN_EMAIL = process.env.ADMIN_EMAIL ?? "";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? "";

// JPEG mínimo en data URL: el servidor solo exige que sea una imagen jpeg/png/webp en base64.
const PROOF = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=";

let failures = 0;
let checks = 0;
const log = (message: string) => console.log(message);

function check(label: string, condition: boolean, detail?: unknown) {
  checks++;
  if (condition) {
    log(`  ✔ ${label}`);
  } else {
    failures++;
    log(`  ✘ ${label}${detail !== undefined ? `  → ${typeof detail === "string" ? detail : JSON.stringify(detail)}` : ""}`);
  }
}

interface ApiResult<T = any> {
  status: number;
  data: T;
}

let refreshCookie: string | null = null;
let refreshCookieHeader = "";
let ciSuperAdminToken: string | undefined;

async function api<T = any>(method: string, path: string, options: { token?: string; body?: unknown; headers?: Record<string, string> } = {}): Promise<ApiResult<T>> {
  const headers: Record<string, string> = {
    ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
    ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
    ...(options.headers ?? {}),
    ...(path.startsWith("/api/auth/") && refreshCookie ? { Cookie: refreshCookie } : {}),
  };
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  // Node fetch no mantiene un cookie jar; conserva explícitamente la cookie HttpOnly para el smoke test.
  const responseHeaders = response.headers as Headers & { getSetCookie?: () => string[] };
  const setCookies = responseHeaders.getSetCookie?.() ?? [response.headers.get("set-cookie") ?? ""];
  for (const setCookie of setCookies) {
    const cookiePair = setCookie.split(";", 1)[0];
    if (cookiePair.startsWith("betpro_refresh=")) {
      refreshCookie = cookiePair.endsWith("=") ? null : cookiePair;
      refreshCookieHeader = setCookie;
    }
  }
  const text = await response.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: response.status, data };
}


async function refreshWithCookie(cookie: string): Promise<{ status: number; data: any }> {
  const response = await fetch(`${BASE}/api/auth/refresh`, {
    method: "POST",
    headers: { Cookie: cookie },
  });
  const text = await response.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: response.status, data };
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function base32Decode(value: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0;
  let buffer = 0;
  const output: number[] = [];
  for (const char of value) {
    const index = alphabet.indexOf(char);
    if (index < 0) throw new Error("Secreto TOTP inválido");
    buffer = (buffer << 5) | index;
    bits += 5;
    if (bits >= 8) { output.push((buffer >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(output);
}

function totpCode(secret: string, timestamp = Date.now()): string {
  const counterBuffer = Buffer.alloc(8);
  counterBuffer.writeBigUInt64BE(BigInt(Math.floor(timestamp / 30_000)));
  const digest = createHmac("sha1", base32Decode(secret)).update(counterBuffer).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary = ((digest[offset] & 0x7f) << 24) | ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) | (digest[offset + 3] & 0xff);
  return String(binary % 1_000_000).padStart(6, "0");
}
const cents = (value: number) => Math.round(value * 100);
// Misma regla que el servidor: cuota total y pago redondeados a 2 decimales, mitad hacia arriba.
const expectedPayout = (stake: number, odds: number) => Math.floor((cents(stake) * cents(odds) + 50) / 100) / 100;
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

// Conserva la configuración 2FA del administrador de pruebas para restaurarla incluso si falla el smoke.
let adminTwoFactorSnapshot: {
  userId: number;
  existed: boolean;
  enabled?: boolean;
  secretEncrypted?: string | null;
  pendingSecretEncrypted?: string | null;
  lastUsedCounter?: number | null;
  updatedAt?: Date | null;
} | null = null;

async function main() {
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD) throw new Error("Define ADMIN_EMAIL y ADMIN_PASSWORD (cuenta admin sin 2FA)");
  const stamp = Date.now();
  const email = `smoke+${stamp}@example.com`;
  const password = "Smoke1234x";

  log("\n1. Salud");
  check("GET /api/healthz responde 200", (await api("GET", "/api/healthz")).status === 200);
  check("GET /api/readyz responde 200 (base conectada)", (await api("GET", "/api/readyz")).status === 200);

  log("\\n1a. Rate limiting compartido en PostgreSQL");
  const limiter = createRateLimiter();
  const rateLimitKey = `smoke-rate-limit:${randomUUID()}`;
  const keyHash = hashRateLimitKey(rateLimitKey);
  check("la clave se almacena como HMAC hexadecimal, no como identificador", /^[a-f0-9]{64}$/.test(keyHash) && keyHash !== rateLimitKey);
  await limiter.reset(rateLimitKey);
  const concurrentHits = await Promise.all(
    Array.from({ length: 20 }, () => limiter.hit(rateLimitKey, 10, 60_000)),
  );
  const allowedHits = concurrentHits.filter(result => !result.limited).length;
  const blockedHits = concurrentHits.filter(result => result.limited).length;
  check("20 solicitudes concurrentes respetan exactamente el límite de 10", allowedHits === 10 && blockedHits === 10, { allowedHits, blockedHits });
  check("Retry-After es positivo y no supera la ventana", concurrentHits.every(result => result.retryAfterSec >= 1 && result.retryAfterSec <= 60), concurrentHits.map(result => result.retryAfterSec));
  await limiter.reset(rateLimitKey);
  const afterReset = await limiter.hit(rateLimitKey, 10, 60_000);
  check("reset elimina el contador compartido", afterReset.limited === false && afterReset.retryAfterSec >= 1 && afterReset.retryAfterSec <= 60, afterReset);
  await limiter.reset(rateLimitKey);

  // Reproduce la carrera: el barrido selecciona una fila vencida mientras otra
  // transacción la bloquea y renueva su ventana. El DELETE debe revalidar reset_at.
  const sweepRaceKey = `smoke-rate-limit-sweep:${randomUUID()}`;
  const sweepRaceHash = hashRateLimitKey(sweepRaceKey);
  await db.execute(sql`INSERT INTO rate_limit_buckets (key_hash, hit_count, reset_at)
    VALUES (${sweepRaceHash}, 4, now() - interval '100 years')`);
  const lockClient = await pool.connect();
  const sweepClient = await pool.connect();
  let sweepIsBlocked = false;
  let transactionOpen = false;
  try {
    await lockClient.query("BEGIN");
    transactionOpen = true;
    await lockClient.query(
      "SELECT key_hash FROM rate_limit_buckets WHERE key_hash = $1 FOR UPDATE",
      [sweepRaceHash],
    );
    const lockPidResult = await lockClient.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
    const sweepPidResult = await sweepClient.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
    const lockPid = Number(lockPidResult.rows[0]?.pid);
    const sweepPid = Number(sweepPidResult.rows[0]?.pid);
    if (!lockPid || !sweepPid || lockPid === sweepPid) {
      throw new Error("La prueba no obtuvo dos conexiones PostgreSQL independientes");
    }

    // La consulta usa una conexión dedicada: no depende de la asignación interna
    // del pool ni de que un timer arbitrario coincida con el inicio del DELETE.
    const sweepPromise = sweepClient.query(
      `/* smoke_rate_limit_sweep_race */
       WITH expired AS (
         SELECT key_hash FROM rate_limit_buckets WHERE reset_at <= now()
         ORDER BY reset_at LIMIT 500
       )
       DELETE FROM rate_limit_buckets AS buckets USING expired
       WHERE buckets.key_hash = expired.key_hash
         AND buckets.reset_at <= now()`,
    );

    // Espera el bloqueo del PID exacto del barrido, y verifica que el PID
    // bloqueador sea la transacción que mantiene el FOR UPDATE.
    for (let attempt = 0; attempt < 100; attempt++) {
      const activity = await lockClient.query<{ wait_event_type: string | null; blockers: number[] }>(
        `SELECT activity.wait_event_type,
                pg_blocking_pids(activity.pid) AS blockers
         FROM pg_stat_activity AS activity
         WHERE activity.pid = $1
           AND activity.datname = current_database()`,
        [sweepPid],
      );
      const row = activity.rows[0];
      const blockers = (row?.blockers ?? []).map(Number);
      if (row?.wait_event_type === "Lock" && blockers.includes(lockPid)) {
        sweepIsBlocked = true;
        break;
      }
      await sleep(20);
    }
    check("la limpieza llega a esperar el bloqueo de la fila", sweepIsBlocked);
    if (!sweepIsBlocked) {
      throw new Error("La limpieza no quedó bloqueada por la conexión que mantiene FOR UPDATE");
    }

    await lockClient.query(
      `UPDATE rate_limit_buckets
       SET hit_count = 5, reset_at = now() + interval '1 minute'
       WHERE key_hash = $1`,
      [sweepRaceHash],
    );
    await lockClient.query("COMMIT");
    transactionOpen = false;
    await sweepPromise;
  } finally {
    if (transactionOpen) {
      await lockClient.query("ROLLBACK").catch(() => undefined);
    }
    sweepClient.release();
    lockClient.release();
  }
  const sweepRaceRow = await db.execute(sql`SELECT hit_count, reset_at > now() AS renewed
    FROM rate_limit_buckets WHERE key_hash = ${sweepRaceHash}`);
  check("el barrido no elimina un contador renovado concurrentemente",
    sweepRaceRow.rows.length === 1 &&
    Number((sweepRaceRow.rows[0] as { hit_count: number }).hit_count) === 5 &&
    (sweepRaceRow.rows[0] as { renewed: boolean }).renewed === true,
    sweepRaceRow.rows);
  await db.execute(sql`DELETE FROM rate_limit_buckets WHERE key_hash = ${sweepRaceHash}`);

  log("\n2. Registro y sesión");
  const base = { name: "Smoke Test", username: `smoke${stamp}`.slice(0, 30), email, phone: "5355550000", password };
  check("registro sin aceptar términos se rechaza (400)", (await api("POST", "/api/auth/register", { body: { ...base, acceptTerms: false } })).status === 400);
  check("contraseña débil se rechaza (400)", (await api("POST", "/api/auth/register", { body: { ...base, password: "corta", acceptTerms: true } })).status === 400);
  const registered = await api("POST", "/api/auth/register", { body: { ...base, acceptTerms: true } });
  check(
    "registro válido responde 201 con access token y cookie HttpOnly",
    registered.status === 201 && !!registered.data?.accessToken &&
      !registered.data?.refreshToken && !!refreshCookie &&
      /httponly/i.test(refreshCookieHeader) && /samesite=lax/i.test(refreshCookieHeader) &&
      /path=\/api\/auth/i.test(refreshCookieHeader),
    registered.data,
  );
  const userId: number = registered.data?.user?.id;
  let token: string = registered.data?.accessToken;
  const duplicate = await api("POST", "/api/auth/register", { body: { ...base, email: email.toUpperCase(), username: `${base.username}x`.slice(0, 30), acceptTerms: true } });
  check("email repetido con otras mayúsculas se rechaza", duplicate.status === 400, duplicate.data);
  const me = await api("GET", "/api/users/me", { token });
  check("GET /api/users/me devuelve el usuario", me.status === 200 && me.data?.email === email, me.data);
  const firstRefreshCookie = refreshCookie;
  const refreshed = await api("POST", "/api/auth/refresh");
  check("refresh por cookie HttpOnly rota el token y devuelve access token", refreshed.status === 200 && !!refreshed.data?.accessToken && !refreshed.data?.refreshToken && !!refreshCookie && refreshCookie !== firstRefreshCookie, refreshed.data);
  const sessionListA = await api("GET", "/api/auth/sessions", { token });
  const sessionA = sessionListA.data?.sessions?.[0];
  check("la sesión de registro aparece en el listado con dispositivo y marca actual", sessionListA.status === 200 && sessionListA.data?.sessions?.length === 1 && sessionA?.current === true && !!sessionA?.id, sessionListA.data);

  // Carrera real: dos peticiones presentan exactamente el mismo refresh token al mismo tiempo.
  const loginRace = await api("POST", "/api/auth/login", { body: { email, password } });
  const raceAccessToken: string = loginRace.data?.accessToken;
  const raceCookie = refreshCookie;
  const [raceA, raceB] = await Promise.all([
    refreshWithCookie(raceCookie!),
    refreshWithCookie(raceCookie!),
  ]);
  const raceStatuses = [raceA.status, raceB.status].sort((a, b) => a - b);
  check("dos refresh concurrentes del mismo token producen exactamente un éxito y un rechazo", loginRace.status === 200 && !!raceCookie && raceStatuses[0] === 200 && raceStatuses[1] === 401, { raceA, raceB });
  check("la carrera concurrente detecta replay y revoca la sesión/familia", (await api("GET", "/api/users/me", { token: raceAccessToken })).status === 401);

  // Reutilizar el refresh token ya consumido debe revocar toda su sesión/familia.
  refreshCookie = firstRefreshCookie;
  const replayedRefresh = await api("POST", "/api/auth/refresh");
  check("reutilizar un refresh token consumido responde 401", replayedRefresh.status === 401, replayedRefresh.data);
  check("la reutilización revoca inmediatamente el access token de esa sesión", (await api("GET", "/api/users/me", { token })).status === 401);

  // Dos inicios de sesión crean sesiones independientes; revocar una no afecta a la otra.
  const loginB = await api("POST", "/api/auth/login", { body: { email, password } });
  const tokenB: string = loginB.data?.accessToken;
  const loginC = await api("POST", "/api/auth/login", { body: { email, password } });
  const tokenC: string = loginC.data?.accessToken;
  const sessionListBC = await api("GET", "/api/auth/sessions", { token: tokenC });
  const sessionsBC = sessionListBC.data?.sessions ?? [];
  const sessionB = sessionsBC.find((session: any) => session.current === false);
  const sessionC = sessionsBC.find((session: any) => session.current === true);
  check("cada login crea una sesión independiente", loginB.status === 200 && loginC.status === 200 && sessionsBC.length === 2 && !!sessionB && !!sessionC, sessionsBC);
  const revokeB = await api("DELETE", `/api/auth/sessions/${sessionB?.id}`, { token: tokenC });
  check("se puede revocar otra sesión del mismo usuario", revokeB.status === 204, revokeB.data);
  check("la sesión revocada pierde acceso inmediatamente", (await api("GET", "/api/users/me", { token: tokenB })).status === 401);
  check("revocar otro dispositivo no afecta a la sesión actual", (await api("GET", "/api/users/me", { token: tokenC })).status === 200);
  const revokeCurrent = await api("DELETE", `/api/auth/sessions/${sessionC?.id}`, { token: tokenC });
  check("se puede revocar también la sesión actual", revokeCurrent.status === 204);
  check("la sesión actual revocada deja de autorizar peticiones", (await api("GET", "/api/users/me", { token: tokenC })).status === 401);

  const loginD = await api("POST", "/api/auth/login", { body: { email, password } });
  token = loginD.data?.accessToken;
  const activeSessions = await api("GET", "/api/auth/sessions", { token });
  check("una nueva autenticación crea una sesión limpia después de las revocaciones", loginD.status === 200 && activeSessions.status === 200 && activeSessions.data?.sessions?.length === 1 && activeSessions.data.sessions[0].current === true, activeSessions.data);
  const revokeAll = await api("DELETE", "/api/auth/sessions", { token });
  check("el cierre global revoca todas las sesiones (204)", revokeAll.status === 204);
  check("el cierre global invalida inmediatamente el access token actual", (await api("GET", "/api/users/me", { token })).status === 401);
  const loginE = await api("POST", "/api/auth/login", { body: { email, password } });
  token = loginE.data?.accessToken;
  check("el usuario puede crear una sesión nueva después del cierre global", loginE.status === 200 && (await api("GET", "/api/users/me", { token })).status === 200);

  const sessionAudit = await db.execute(sql`SELECT action FROM auth_session_audit WHERE user_id = ${userId}`);
  const sessionActions = sessionAudit.rows.map((row: any) => row.action);
  check("la auditoría registra creación, rotación, reutilización y revocaciones", ["created", "refreshed", "reuse_detected", "revoked", "revoked_all"].every(action => sessionActions.includes(action)), sessionActions);
  for (const [label, statement] of [
    ["UPDATE", sql`UPDATE auth_session_audit SET action = 'tampered' WHERE user_id = ${userId}`],
    ["DELETE", sql`DELETE FROM auth_session_audit WHERE user_id = ${userId}`],
    ["TRUNCATE", sql`TRUNCATE TABLE auth_session_audit`],
  ] as const) {
    let sessionAuditSqlState: string | undefined;
    try {
      await db.execute(statement);
    } catch (error) {
      const failure = error as { code?: string; cause?: { code?: string } };
      sessionAuditSqlState = failure.code ?? failure.cause?.code;
    }
    check(`la auditoría de sesiones bloquea ${label} con SQLSTATE 55000`, sessionAuditSqlState === "55000", sessionAuditSqlState);
  }
  const retainedSessionAudit = await db.execute(sql`SELECT count(*)::int AS n FROM auth_session_audit WHERE user_id = ${userId}`);
  check("la evidencia de auditoría permanece tras los intentos de modificación", Number((retainedSessionAudit.rows[0] as { n: number }).n) > 0);

  check("sin token: 401", (await api("GET", "/api/wallet")).status === 401);

  log("\n3. Administrador y autenticación 2FA");
  const adminLookup = await db.execute(sql`SELECT id FROM users WHERE lower(email) = lower(${ADMIN_EMAIL}) LIMIT 1`);
  const adminUserId = Number((adminLookup.rows[0] as { id: number } | undefined)?.id);
  if (!adminUserId) throw new Error("No se encontró la cuenta ADMIN_EMAIL para probar 2FA");
  // Las cuentas administrativas creadas por el entorno de CI reciben un rol explícito en RBAC.
  await db.execute(sql`INSERT INTO admin_user_roles (user_id, role_id) SELECT ${adminUserId}, id FROM admin_roles WHERE key = 'general_admin' ON CONFLICT DO NOTHING`);
  const previousTwoFactor = await db.execute(sql`SELECT enabled, secret_encrypted, pending_secret_encrypted,
      last_used_counter, updated_at
    FROM user_two_factor WHERE user_id = ${adminUserId} LIMIT 1`);
  const previousRecord = previousTwoFactor.rows[0] as {
    enabled: boolean; secret_encrypted: string | null; pending_secret_encrypted: string | null;
    last_used_counter: number | null; updated_at: Date | null;
  } | undefined;
  adminTwoFactorSnapshot = previousRecord
    ? {
        userId: adminUserId, existed: true, enabled: previousRecord.enabled,
        secretEncrypted: previousRecord.secret_encrypted,
        pendingSecretEncrypted: previousRecord.pending_secret_encrypted,
        lastUsedCounter: previousRecord.last_used_counter, updatedAt: previousRecord.updated_at,
      }
    : { userId: adminUserId, existed: false };

  const testTotpSecret = generateTotpSecret();
  await db.execute(sql`INSERT INTO user_two_factor (user_id, enabled, secret_encrypted, last_used_counter, updated_at)
    VALUES (${adminUserId}, true, ${encryptTwoFactorSecret(testTotpSecret)}, NULL, now())
    ON CONFLICT (user_id) DO UPDATE SET enabled = true, secret_encrypted = EXCLUDED.secret_encrypted,
      pending_secret_encrypted = NULL, last_used_counter = NULL, updated_at = now()`);
  const adminChallenge = await api("POST", "/api/auth/login", { body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } });
  check("login de admin con 2FA devuelve desafío temporal y no crea access token", adminChallenge.status === 200 &&
    adminChallenge.data?.twoFactorRequired === true && !!adminChallenge.data?.tempToken && !adminChallenge.data?.accessToken, adminChallenge.data);
  if (!adminChallenge.data?.tempToken) throw new Error("No se obtuvo el desafío 2FA para el admin");
  const verifiedAdmin = await api("POST", "/api/auth/2fa/verify", {
    body: { tempToken: adminChallenge.data.tempToken, code: totpCode(testTotpSecret) },
  });
  const admin: string = verifiedAdmin.data?.accessToken;
  check("verificar TOTP completa el login y entrega access token", verifiedAdmin.status === 200 && !!admin && !!refreshCookie, verifiedAdmin.data);
  if (!admin) throw new Error("La verificación 2FA no creó una sesión de admin");

  // Fuerza un fallo de auditoría mediante una restricción temporal en PostgreSQL.
  // NOT VALID evita revisar filas históricas, pero bloquea cualquier nueva fila que incumpla la condición.
  const rollbackEmail = `ci-audit-rollback-${stamp}@example.test`;
  await db.execute(sql`ALTER TABLE audit_log ADD CONSTRAINT ci_reject_admin_audit_check
    CHECK (action <> 'create_user' OR details NOT LIKE '%ci-audit-rollback%') NOT VALID`);
  let rollbackCreate: ApiResult;
  try {
    rollbackCreate = await api("POST", "/api/admin/users", {
      token: admin,
      body: {
        name: "CI Audit Rollback", username: `ci-ar-${stamp}`,
        email: rollbackEmail, phone: "5355550007", password: "AuditRollback123!", acceptTerms: true,
      },
    });
  } finally {
    await db.execute(sql`ALTER TABLE audit_log DROP CONSTRAINT IF EXISTS ci_reject_admin_audit_check`);
  }
  const rolledBackUser = await db.execute(sql`SELECT id FROM users WHERE lower(email) = lower(${rollbackEmail}) LIMIT 1`);
  check("un fallo de auditoría revierte la creación de usuario en la misma transacción",
    rollbackCreate!.status === 500 && rolledBackUser.rows.length === 0,
    { status: rollbackCreate!.status, remainingRows: rolledBackUser.rows.length });

  log("\\n3.1 Bootstrap del superadministrador");
  if (process.env.CI === "true" && process.env.SUPERADMIN_BOOTSTRAP_TOKEN) {
    const bootstrapBody = {
      name: "CI Superadministrator",
      username: `ci-superadmin-${stamp}`,
      email: `ci-superadmin-${stamp}@example.test`,
      phone: "5355550004",
      password: "BootstrapSmoke123!",
      acceptTerms: true,
    };
    const bootstrapHeaders = { "X-Superadmin-Bootstrap-Token": process.env.SUPERADMIN_BOOTSTRAP_TOKEN };
    const [bootstrapA, bootstrapB] = await Promise.all([
      api("POST", "/api/admin/bootstrap/super-admin", { body: bootstrapBody, headers: bootstrapHeaders }),
      api("POST", "/api/admin/bootstrap/super-admin", { body: bootstrapBody, headers: bootstrapHeaders }),
    ]);
    const bootstrapCreated = [bootstrapA, bootstrapB].find(result => result.status === 201);
    const bootstrapConflict = [bootstrapA, bootstrapB].find(result => result.status === 409);
    const superAdminId = Number(bootstrapCreated?.data?.user?.id);
    check("dos bootstrap concurrentes crean un único superadministrador",
      !!superAdminId && bootstrapConflict?.status === 409,
      { first: bootstrapA, second: bootstrapB });
    if (!superAdminId) throw new Error("No se pudo crear el superadministrador de prueba");

    const firstSuperLogin = await api("POST", "/api/auth/login", {
      body: { email: bootstrapBody.email, password: bootstrapBody.password },
    });
    const beforeMfa = await api("GET", "/api/admin/staff", { token: firstSuperLogin.data?.accessToken });
    const beforeMfaDashboard = await api("GET", "/api/admin/dashboard", { token: firstSuperLogin.data?.accessToken });
    check("el superadministrador sin MFA no puede usar rutas administrativas",
      firstSuperLogin.status === 200 && !!firstSuperLogin.data?.accessToken &&
      beforeMfa.status === 403 && beforeMfa.data?.code === "SUPER_ADMIN_2FA_REQUIRED" &&
      beforeMfaDashboard.status === 403 && beforeMfaDashboard.data?.code === "TWO_FACTOR_SETUP_REQUIRED",
      { staff: beforeMfa.data, dashboard: beforeMfaDashboard.data });

    const setupMfa = await api("POST", "/api/auth/2fa/setup", { token: firstSuperLogin.data.accessToken });
    const superTotpSecret = setupMfa.data?.secret as string;
    const verifiedSetup = await api("POST", "/api/auth/2fa/verify-setup", {
      token: firstSuperLogin.data.accessToken, body: { code: totpCode(superTotpSecret) },
    });
    const oldSessionAfterMfa = await api("GET", "/api/admin/dashboard", { token: firstSuperLogin.data.accessToken });
    check("activar MFA invalida la sesión anterior y obliga a iniciar sesión otra vez",
      setupMfa.status === 200 && verifiedSetup.status === 200 && verifiedSetup.data?.reauthenticate === true &&
      oldSessionAfterMfa.status === 401,
      { setup: setupMfa.status, verify: verifiedSetup.status, oldSession: oldSessionAfterMfa.status });

    const superLoginChallenge = await api("POST", "/api/auth/login", {
      body: { email: bootstrapBody.email, password: bootstrapBody.password },
    });
    const superVerified = await api("POST", "/api/auth/2fa/verify", {
      body: { tempToken: superLoginChallenge.data?.tempToken, code: verifiedSetup.data?.recoveryCodes?.[0] },
    });
    const superAdminToken: string = superVerified.data?.accessToken;
    ciSuperAdminToken = superAdminToken;
    check("el superadministrador puede iniciar sesión con MFA",
      superLoginChallenge.data?.twoFactorRequired === true && superVerified.status === 200 && !!superAdminToken,
      superVerified.data);
    const staffAccess = await api("GET", "/api/admin/staff", { token: superAdminToken });
    check("el superadministrador con MFA accede a la gestión de personal",
      staffAccess.status === 200 && Array.isArray(staffAccess.data?.data),
      staffAccess.data);
    const superPermissions = await api("GET", "/api/admin/access/permissions", { token: superAdminToken });
    check("el superadministrador recibe todos sus permisos efectivos para la navegación",
      superPermissions.status === 200 && superPermissions.data?.permissions?.includes("admins.manage"),
      superPermissions.data);

    const customRoleKey = `ci_support_${stamp}`;
    const customRoleCreate = await api("POST", "/api/admin/staff/roles", {
      token: superAdminToken,
      body: { key: customRoleKey, name: "CI Support Role", permissions: ["support.manage"] },
    });
    const customRoleId = Number(customRoleCreate.data?.id);
    check("el superadministrador puede crear un rol personalizado",
      customRoleCreate.status === 201 && Number.isSafeInteger(customRoleId), customRoleCreate.data);
    const customRoleUpdate = await api("PUT", `/api/admin/staff/roles/${customRoleId}/permissions`, {
      token: superAdminToken, body: { permissions: ["support.manage", "users.read"] },
    });
    check("el superadministrador puede editar permisos de un rol personalizado",
      customRoleUpdate.status === 200 && customRoleUpdate.data?.permissions?.length === 2,
      customRoleUpdate.data);

    // Carrera real PostgreSQL: escrituras simultáneas sobre un rol deben serializarse
    // y nunca dejar permisos parcialmente borrados/insertados.
    const concurrentPermissionSets = Array.from({ length: 12 }, (_, index) =>
      index % 2 === 0 ? ["support.manage"] : ["support.manage", "users.read"]);
    const concurrentPermissionWrites = await Promise.all(concurrentPermissionSets.map(permissions =>
      api("PUT", `/api/admin/staff/roles/${customRoleId}/permissions`, {
        token: superAdminToken, body: { permissions },
      })));
    const finalPermissionRows = await db.execute(sql`SELECT p.key FROM admin_role_permissions rp
      JOIN admin_permissions p ON p.id = rp.permission_id
      WHERE rp.role_id = ${customRoleId} ORDER BY p.key`);
    const finalPermissionKeys = (finalPermissionRows.rows as Array<{ key: string }>).map(row => row.key);
    const completePermissionSet =
      JSON.stringify(finalPermissionKeys) === JSON.stringify(["support.manage"]) ||
      JSON.stringify(finalPermissionKeys) === JSON.stringify(["support.manage", "users.read"]);
    const concurrentPermissionAudit = await db.execute(sql`SELECT count(*)::int AS count FROM audit_log
      WHERE entity_id = ${customRoleId} AND action = 'update_admin_role_permissions'`);
    check("12 revocaciones/asignaciones concurrentes de permisos terminan sin estado parcial",
      concurrentPermissionWrites.every(result => result.status === 200) && completePermissionSet &&
      Number((concurrentPermissionAudit.rows[0] as { count: number }).count) === 13,
      { statuses: concurrentPermissionWrites.map(result => result.status), finalPermissionKeys, auditCount: concurrentPermissionAudit.rows[0] });

    const customStaffEmail = `ci-custom-staff-${stamp}@example.test`;
    const customStaffCreate = await api("POST", "/api/admin/staff", {
      token: superAdminToken,
      body: {
        name: "CI Custom Role Staff", username: `ci-custom-${stamp}`, email: customStaffEmail,
        phone: "5355550006", password: "CustomStaff123!", acceptTerms: true, roleKey: customRoleKey,
      },
    });
    const customStaffId = Number(customStaffCreate.data?.id);
    check("se puede asignar un rol personalizado a un administrador",
      customStaffCreate.status === 201 && Number.isSafeInteger(customStaffId), customStaffCreate.data);
    if (Number.isSafeInteger(customStaffId)) {
      // La revocación debe surtir efecto en la siguiente petición, incluso usando el mismo access token.
      await db.execute(sql`UPDATE users SET email_verified_at = NOW() WHERE id = ${customStaffId}`);
      const grantRead = await api("PUT", `/api/admin/staff/roles/${customRoleId}/permissions`, {
        token: superAdminToken, body: { permissions: ["users.read", "support.manage"] },
      });
      const customStaffLogin = await api("POST", "/api/auth/login", {
        body: { email: customStaffEmail, password: "CustomStaff123!" },
      });
      const customStaffToken = customStaffLogin.data?.accessToken;
      const beforeRevocation = await api("GET", "/api/admin/users", { token: customStaffToken });
      const revokeRead = await api("PUT", `/api/admin/staff/roles/${customRoleId}/permissions`, {
        token: superAdminToken, body: { permissions: ["support.manage"] },
      });
      const afterRevocation = await api("GET", "/api/admin/users", { token: customStaffToken });
      check("revocar users.read bloquea inmediatamente la siguiente petición del mismo administrador",
        grantRead.status === 200 && !!customStaffToken && beforeRevocation.status === 200 &&
        revokeRead.status === 200 && afterRevocation.status === 403,
        { login: customStaffLogin.status, before: beforeRevocation.status, after: afterRevocation.status });

      const assignmentTargets = Array.from({ length: 10 }, (_, index) =>
        index % 2 === 0 ? customRoleKey : "support_admin");
      const concurrentAssignments = await Promise.all(assignmentTargets.map(roleKey =>
        api("PATCH", `/api/admin/staff/${customStaffId}/role`, {
          token: superAdminToken, body: { roleKey },
        })));
      const assignedRows = await db.execute(sql`SELECT r.key FROM admin_user_roles ur
        JOIN admin_roles r ON r.id = ur.role_id WHERE ur.user_id = ${customStaffId}`);
      const assignmentAudit = await db.execute(sql`SELECT count(*)::int AS count FROM audit_log
        WHERE entity_id = ${customStaffId} AND action = 'change_admin_role'`);
      check("10 cambios concurrentes de rol dejan una sola asignación válida y cada cambio auditado",
        concurrentAssignments.every(result => result.status === 200) &&
        assignedRows.rows.length === 1 &&
        [customRoleKey, "support_admin"].includes(String((assignedRows.rows[0] as { key: string } | undefined)?.key)) &&
        Number((assignmentAudit.rows[0] as { count: number }).count) === 10,
        { statuses: concurrentAssignments.map(result => result.status), assignedRows: assignedRows.rows, auditCount: assignmentAudit.rows[0] });
      await api("POST", `/api/admin/staff/${customStaffId}/block`, { token: superAdminToken });
    }
    const forbiddenCustomRole = await api("POST", "/api/admin/staff/roles", {
      token: superAdminToken,
      body: { key: `ci_privileged_${stamp}`, name: "CI Privileged Role", permissions: ["admins.manage"] },
    });
    check("un rol personalizado no puede recibir admins.manage",
      forbiddenCustomRole.status === 400, forbiddenCustomRole.data);
    const systemRoleRows = await db.execute(sql`SELECT id FROM admin_roles WHERE key = 'super_admin' LIMIT 1`);
    const systemRoleId = Number((systemRoleRows.rows[0] as { id: number }).id);
    const immutableSystemRole = await api("PUT", `/api/admin/staff/roles/${systemRoleId}/permissions`, {
      token: superAdminToken, body: { permissions: ["dashboard.view"] },
    });
    check("los roles del sistema no pueden modificarse",
      immutableSystemRole.status === 409, immutableSystemRole.data);
    const roleAuditRows = await db.execute(sql`SELECT count(*)::int AS count FROM audit_log
      WHERE entity_id = ${customRoleId} AND action IN ('create_admin_role','update_admin_role_permissions')`);
    check("crear y editar roles queda auditado",
      Number((roleAuditRows.rows[0] as { count: number }).count) === 16, roleAuditRows.rows[0]);

    const disableSuperMfa = await api("POST", "/api/auth/2fa/disable", {
      token: superAdminToken, body: { password: bootstrapBody.password, code: totpCode(superTotpSecret) },
    });
    check("el superadministrador no puede desactivar MFA",
      disableSuperMfa.status === 403 && disableSuperMfa.data?.code === "SUPER_ADMIN_MFA_REQUIRED",
      disableSuperMfa.data);

    const secondSuperAdminCreate = await api("POST", "/api/admin/staff", {
      token: superAdminToken,
      body: {
        name: "CI Second Superadmin",
        username: `ci2-${stamp}`,
        email: `ci-superadmin-second-${stamp}@example.test`,
        phone: "5355550005",
        password: "SecondBootstrap123!",
        acceptTerms: true,
        roleKey: "super_admin",
      },
    });
    const secondSuperAdminId = Number(secondSuperAdminCreate.data?.id);
    check("el superadministrador puede crear otro superadministrador",
      secondSuperAdminCreate.status === 201 && Number.isSafeInteger(secondSuperAdminId),
      secondSuperAdminCreate.data);
    const secondSuperTotp = generateTotpSecret();
    await db.execute(sql`INSERT INTO user_two_factor (user_id, enabled, secret_encrypted, updated_at)
      VALUES (${secondSuperAdminId}, true, ${encryptTwoFactorSecret(secondSuperTotp)}, NOW())`);
    const secondSuperLogin = await api("POST", "/api/auth/login", {
      body: { email: `ci-superadmin-second-${stamp}@example.test`, password: "SecondBootstrap123!" },
    });
    const secondSuperVerified = await api("POST", "/api/auth/2fa/verify", {
      body: { tempToken: secondSuperLogin.data?.tempToken, code: totpCode(secondSuperTotp) },
    });
    const secondSuperToken: string = secondSuperVerified.data?.accessToken;
    check("el segundo superadministrador inicia sesión con MFA",
      secondSuperLogin.data?.twoFactorRequired === true && secondSuperVerified.status === 200 && !!secondSuperToken,
      secondSuperVerified.data);
    const [demoteFirst, demoteSecond] = await Promise.all([
      api("PATCH", `/api/admin/staff/${secondSuperAdminId}/role`, {
        token: superAdminToken, body: { roleKey: "general_admin" },
      }),
      api("PATCH", `/api/admin/staff/${superAdminId}/role`, {
        token: secondSuperToken, body: { roleKey: "general_admin" },
      }),
    ]);
    const successfulDemotions = [demoteFirst, demoteSecond].filter(result => result.status === 200).length;
    const activeSuperAdmins = await db.execute(sql`SELECT u.id FROM admin_user_roles ur
      JOIN admin_roles r ON r.id = ur.role_id JOIN users u ON u.id = ur.user_id
      WHERE r.key = 'super_admin' AND u.status = 'active'`);
    check("dos degradaciones concurrentes nunca eliminan al último superadministrador",
      successfulDemotions === 1 && activeSuperAdmins.rows.length === 1,
      { first: demoteFirst.status, second: demoteSecond.status, remaining: activeSuperAdmins.rows });
    if (Number((activeSuperAdmins.rows[0] as { id: number } | undefined)?.id) === secondSuperAdminId) {
      ciSuperAdminToken = secondSuperToken;
    } else {
      ciSuperAdminToken = superAdminToken;
    }

    const superAdminCount = await db.execute(sql`SELECT count(*)::int AS count
      FROM admin_user_roles ur JOIN admin_roles r ON r.id = ur.role_id WHERE r.key = 'super_admin'`);
    const bootstrapAudit = await db.execute(sql`SELECT id FROM audit_log
      WHERE action = 'bootstrap_super_admin' AND entity_id = ${superAdminId} LIMIT 1`);
    check("el bootstrap deja un único superadministrador y un registro auditable",
      Number((superAdminCount.rows[0] as { count: number }).count) === 1 && bootstrapAudit.rows.length === 1,
      { count: superAdminCount.rows[0], auditRows: bootstrapAudit.rows.length });
  } else {
    check("el bootstrap permanece deshabilitado sin secreto de servidor",
      (await api("POST", "/api/admin/bootstrap/super-admin", { body: {} })).status === 503);
  }

  log("\\n3a. RBAC y separación de funciones financieras");
  check("un administrador general no puede consultar la gestión de personal",
    (await api("GET", "/api/admin/staff", { token: admin })).status === 403);
  check("un administrador general no puede cambiar el umbral reservado al superadministrador",
    (await api("GET", "/api/admin/withdrawal-approval-settings", { token: admin })).status === 403);
  const generalPermissions = await api("GET", "/api/admin/access/permissions", { token: admin });
  check("el administrador general recibe solo sus permisos asignados",
    generalPermissions.status === 200 &&
    generalPermissions.data?.permissions?.includes("finance.withdrawals.review") &&
    !generalPermissions.data?.permissions?.includes("admins.manage"),
    generalPermissions.data);

  const selfDepositResult = await db.execute(sql`INSERT INTO deposits (user_id, amount, method, from_phone, reference)
    VALUES (${adminUserId}, 1, 'transfermovil', '5355550000', ${`SELFDEP${stamp}`}) RETURNING id`);
  const selfDepositId = Number((selfDepositResult.rows[0] as { id: number }).id);
  const selfDepositReview = await api("POST", `/api/deposits/${selfDepositId}/review`, {
    token: admin, body: { action: "approved" },
  });
  check("un administrador no puede aprobar su propio depósito",
    selfDepositReview.status === 403 && selfDepositReview.data?.code === "SELF_FINANCIAL_REVIEW_FORBIDDEN",
    selfDepositReview.data);
  await db.execute(sql`DELETE FROM deposits WHERE id = ${selfDepositId}`);

  const selfWithdrawalResult = await db.execute(sql`INSERT INTO withdrawals (user_id, amount, method, to_phone, holder_name)
    VALUES (${adminUserId}, 1, 'transfermovil', '5355550000', 'Smoke Admin') RETURNING id`);
  const selfWithdrawalId = Number((selfWithdrawalResult.rows[0] as { id: number }).id);
  const selfWithdrawalReview = await api("POST", `/api/withdrawals/${selfWithdrawalId}/review`, {
    token: admin, body: { action: "completed" },
  });
  check("un administrador no puede aprobar su propio retiro",
    selfWithdrawalReview.status === 403 && selfWithdrawalReview.data?.code === "SELF_FINANCIAL_REVIEW_FORBIDDEN",
    selfWithdrawalReview.data);
  await db.execute(sql`DELETE FROM withdrawals WHERE id = ${selfWithdrawalId}`);

  const adminSessions = await api("GET", "/api/auth/sessions", { token: admin });
  check("la verificación 2FA crea una sesión persistente marcada como actual",
    adminSessions.status === 200 && adminSessions.data?.sessions?.some((session: any) => session.current === true && !!session.id),
    adminSessions.data);
  const pendingAgeReviews = await api("GET", "/api/responsible-gaming/admin/age-verification/pending", { token: admin });
  check("el panel admin lista usuarios pendientes de verificación de edad",
    pendingAgeReviews.status === 200 && pendingAgeReviews.data?.data?.some((row: any) => row.id === userId),
    pendingAgeReviews.data);
  const ageReview = await api("POST", `/api/responsible-gaming/admin/users/${userId}/age-verification`, {
    token: admin, body: { verified: true, reason: "Verificación de prueba completada por smoke test" },
  });
  check("el admin registra la verificación de edad con motivo auditable",
    ageReview.status === 200 && ageReview.data?.userId === userId && !!ageReview.data?.ageVerifiedAt,
    ageReview.data);
  const rejectedAgeReview = await api("POST", `/api/responsible-gaming/admin/users/${userId}/age-verification`, {
    token: admin, body: { verified: false, reason: "Documentación insuficiente para confirmar edad" },
  });
  const pendingAfterRejection = await api("GET", "/api/responsible-gaming/admin/age-verification/pending", { token: admin });
  check("el rechazo de edad queda persistido y no vuelve a la cola pendiente",
    rejectedAgeReview.status === 200 && rejectedAgeReview.data?.status === "rejected" &&
    !pendingAfterRejection.data?.data?.some((row: any) => row.id === userId),
    { rejectedAgeReview: rejectedAgeReview.data, pending: pendingAfterRejection.data });
  const restoreAgeReview = await api("POST", `/api/responsible-gaming/admin/users/${userId}/age-verification`, {
    token: admin, body: { verified: true, reason: "Revisión posterior completada para continuar el smoke" },
  });
  check("la revisión posterior puede aprobar al usuario rechazado",
    restoreAgeReview.status === 200 && restoreAgeReview.data?.status === "verified",
    restoreAgeReview.data);

  // Configuración de método exclusivamente para la base PostgreSQL efímera del CI.
  // No utiliza ni modifica cuentas reales de producción.
  await db.execute(sql`INSERT INTO settings (key, value) VALUES ('payment_info', ${JSON.stringify({
    transfermovil: { enabled: true, cardNumber: "0000000000000000", holderName: "CI Test Account", bank: "CI Test Bank", instructions: "Solo entorno automatizado" },
    enzona: { enabled: false, accountNumber: "", holderName: "", instructions: "" },
    saldoMovil: { enabled: false, phone: "", holderName: "", carrier: "ETECSA", instructions: "" },
    crypto: { enabled: false },
  })}) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);

  log("\n4. Depósito");
  const reference = `SMK${stamp}`;
  const depositBody = { amount: 400, method: "transfermovil", fromPhone: "5355550000", reference, proofImageUrl: PROOF };
  check("monto negativo se rechaza (400)", (await api("POST", "/api/deposits", { token, body: { ...depositBody, amount: -5, reference: `${reference}N` } })).status === 400);
  check("depósito inferior al mínimo de 200 CUP se rechaza (400)", (await api("POST", "/api/deposits", { token, body: { ...depositBody, amount: 199.99, reference: `${reference}MIN` } })).status === 400);
  check("método inexistente se rechaza (400)", (await api("POST", "/api/deposits", { token, body: { ...depositBody, method: "paypal", reference: `${reference}M` } })).status === 400);
  const deposit = await api("POST", "/api/deposits", { token, body: depositBody });
  check("depósito válido responde 201", deposit.status === 201, deposit.data);
  const duplicateDeposit = await api("POST", "/api/deposits", { token, body: { ...depositBody, reference: reference.toLowerCase() } });
  check("misma referencia (otras mayúsculas) se rechaza (409)", duplicateDeposit.status === 409, duplicateDeposit.data);
  const pending = await api("GET", "/api/admin/deposits?status=pending&limit=100", { token: admin });
  const adminDeposit = (pending.data?.data ?? []).find((d: any) => d.reference === reference);
  check("el depósito aparece en el listado de admin sin la imagen (hasProof)", !!adminDeposit && adminDeposit.hasProof === true && adminDeposit.proofImageUrl === undefined, adminDeposit ? Object.keys(adminDeposit) : pending.data);
  const detail = await api("GET", `/api/deposits/${adminDeposit?.id}`, { token: admin });
  check("el detalle sí trae el comprobante", detail.status === 200 && typeof detail.data?.proofImageUrl === "string", detail.status);
  const approved = await api("POST", `/api/deposits/${adminDeposit?.id}/review`, { token: admin, body: { action: "approved" } });
  check("admin aprueba el depósito", approved.status === 200, approved.data);
  const secondApproval = await api("POST", `/api/deposits/${adminDeposit?.id}/review`, { token: admin, body: { action: "approved" } });
  check("aprobar dos veces se rechaza (400)", secondApproval.status === 400, secondApproval.data);
  let wallet = (await api("GET", "/api/wallet", { token })).data;
  check("saldo = 360 tras depósito bruto de 400 CUP y comisión del 10%", wallet?.balance === 360 && Number(deposit.data?.feeAmount) === 40 && Number(deposit.data?.netAmount) === 360, { wallet, deposit: { feeAmount: deposit.data?.feeAmount, netAmount: deposit.data?.netAmount } });

  log("\n5. Apuesta");
  const events = await api("GET", "/api/events?status=upcoming&limit=50");
  let picked: { eventId: number; marketId: number; oddsId: number; odds: number; second?: { oddsId: number } } | null = null;
  for (const event of events.data?.data ?? []) {
    if (new Date(event.startTime).getTime() <= Date.now()) continue;
    const detailEvent = await api("GET", `/api/events/${event.id}`);
    const market = (detailEvent.data?.markets ?? []).find((m: any) => m.isActive && !m.isLocked && (m.odds ?? []).filter((o: any) => o.isActive).length >= 2);
    if (market) {
      const [first, second] = market.odds.filter((o: any) => o.isActive);
      picked = { eventId: event.id, marketId: market.id, oddsId: first.id, odds: first.value, second: { oddsId: second.id } };
      break;
    }
  }
  check("hay un evento próximo con mercado abierto", !!picked);
  if (!picked) throw new Error("No hay eventos próximos con cuotas: ejecuta el seed de desarrollo");
  const stake = 10;
  const selection = { oddsId: picked.oddsId, eventId: picked.eventId, marketId: picked.marketId, oddsValue: picked.odds };
  check("apuesta simple con 2 selecciones se rechaza (400)", (await api("POST", "/api/bets", { token, body: { type: "single", amount: stake, selections: [selection, { ...selection, oddsId: picked.second!.oddsId }] } })).status === 400);
  check("combinada con dos selecciones del mismo evento se rechaza (400)", (await api("POST", "/api/bets", { token, body: { type: "combined", amount: stake, selections: [selection, { ...selection, oddsId: picked.second!.oddsId }] } })).status === 400);
  check("monto con 3 decimales se rechaza (400)", (await api("POST", "/api/bets", { token, body: { type: "single", amount: 10.005, selections: [selection] } })).status === 400);
  const settings = await api("GET", "/api/admin/betting-settings", { token: admin });
  if (settings.data?.acceptOddsChanges === false) {
    const changed = await api("POST", "/api/bets", { token, body: { type: "single", amount: stake, selections: [{ ...selection, oddsValue: picked.odds + 1 }] } });
    check("cuota distinta a la vigente se rechaza (409 ODDS_CHANGED)", changed.status === 409 && changed.data?.code === "ODDS_CHANGED", changed.data);
  } else {
    log("  · (se omite la prueba de cuota cambiada: 'Aceptar cambios de cuota' está activado)");
  }
  const promotionCode = `SMOKE${stamp}`.slice(0, 32).toUpperCase();
  const promotion = await api("POST", "/api/promotions", {
    token: admin,
    body: {
      code: promotionCode,
      title: "Promoción de integración",
      description: "Prueba automatizada de límites",
      oddsBoostPercent: 10,
      startsAt: new Date(Date.now() - 60_000).toISOString(),
      endsAt: new Date(Date.now() + 60 * 60_000).toISOString(),
      maxRedemptions: 1,
      maxPerUser: 1,
      isActive: true,
    },
  });
  check("admin crea una promoción limitada para la prueba (201)", promotion.status === 201, promotion.data);
  const activePromotions = await api("GET", "/api/promotions/active", { token });
  check("el usuario solo recibe promociones activas y vigentes", activePromotions.status === 200 && activePromotions.data.some((item: any) => item.code === promotionCode), activePromotions.data);
  const betBody = { type: "single", amount: stake, selections: [selection], promotionCode };
  const betKey = randomUUID();
  check("apuesta válida sin clave idempotente se rechaza (400)", (await api("POST", "/api/bets", { token, body: betBody })).status === 400);
  const [betAttemptA, betAttemptB] = await Promise.all([
    api("POST", "/api/bets", { token, body: betBody, headers: { "Idempotency-Key": betKey } }),
    api("POST", "/api/bets", { token, body: betBody, headers: { "Idempotency-Key": betKey } }),
  ]);
  const bet = [betAttemptA, betAttemptB].find(result => result.status === 201) ?? betAttemptA;
  const betReplay = [betAttemptA, betAttemptB].find(result => result.status === 200) ?? betAttemptB;
  check("dos apuestas simultáneas con la misma clave crean una sola operación", bet.status === 201 && betReplay.status === 200 && betReplay.data?.id === bet.data?.id, { first: betAttemptA, second: betAttemptB });
  const betConflict = await api("POST", "/api/bets", { token, body: { ...betBody, amount: stake + 1 }, headers: { "Idempotency-Key": betKey } });
  check("reutilizar clave de apuesta con otro contenido se rechaza (409)", betConflict.status === 409 && betConflict.data?.code === "IDEMPOTENCY_KEY_REUSED", betConflict.data);
  const betId: number = bet.data?.id;
  const expectedPromotionalPayout = Math.round(expectedPayout(stake, picked.odds) * 1.1 * 100) / 100;
  check("la mejora promocional se aplica a la ganancia potencial", bet.data?.potentialWin === expectedPromotionalPayout, { esperado: expectedPromotionalPayout, recibido: bet.data?.potentialWin });
  const promoLimit = await api("POST", "/api/bets", {
    token,
    body: betBody,
    headers: { "Idempotency-Key": randomUUID() },
  });
  check("la misma promoción no supera el límite de un uso por usuario/global (409)", promoLimit.status === 409 && promoLimit.data?.code === "PROMO_LIMIT", promoLimit.data);
  wallet = (await api("GET", "/api/wallet", { token })).data;
  check("saldo = depósito neto menos apuesta y retenido = apuesta", Math.abs(wallet?.balance - (360 - stake)) < 0.005 && Math.abs(wallet?.retainedBalance - stake) < 0.005, wallet);

  log("\\n5a. Protección de cotizaciones Cash Out");
  const quoteLimiter = createRateLimiter();
  const quoteLimitKey = `cashout-quote:${userId}`;
  await quoteLimiter.reset(quoteLimitKey);
  const quoteAttempts = await Promise.all(Array.from({ length: 21 }, () =>
    api("POST", `/api/bets/${betId}/cashout/quote`, { token }),
  ));
  const allowedQuotes = quoteAttempts.filter(result => result.status === 201).length;
  const blockedQuotes = quoteAttempts.filter(result => result.status === 429).length;
  check("el endpoint limita cotizaciones concurrentes a 20 por minuto y cuenta", allowedQuotes === 20 && blockedQuotes === 1, { allowedQuotes, blockedQuotes });
  const limitedQuote = quoteAttempts.find(result => result.status === 429);
  check("el bloqueo devuelve Retry-After y código explícito", !!limitedQuote && limitedQuote.data?.code === "CASHOUT_RATE_LIMITED" && Number(limitedQuote.data?.retryAfterSeconds) > 0);
  if (Number.isSafeInteger(betId) && betId > 0) {
    await db.execute(sql`DELETE FROM cashout_quotes WHERE bet_id = ${betId} AND user_id = ${userId}`);
  }
  await quoteLimiter.reset(quoteLimitKey);

  log("\n5b. Ejecución transaccional de Cash Out");
  const cashoutStake = 2;
  const cashoutBetResult = await api("POST", "/api/bets", {
    token,
    body: { type: "single", amount: cashoutStake, selections: [selection] },
    headers: { "Idempotency-Key": randomUUID() },
  });
  check("se crea una apuesta de prueba para Cash Out", cashoutBetResult.status === 201, cashoutBetResult.data);
  const cashoutBetId = Number(cashoutBetResult.data?.id);
  const changedQuoteResult = await api("POST", `/api/bets/${cashoutBetId}/cashout/quote`, { token });
  const changedQuoteId = Number(changedQuoteResult.data?.quoteId);
  check("se obtiene una cotización para comprobar cambios", changedQuoteResult.status === 201 && changedQuoteId > 0, changedQuoteResult.data);
  if (changedQuoteId > 0) {
    await db.execute(sql`UPDATE cashout_quotes SET offered_amount = offered_amount + 0.01 WHERE id = ${changedQuoteId}`);
    const changedAcceptance = await api("POST", `/api/bets/${cashoutBetId}/cashout`, {
      token, body: { quoteId: changedQuoteId }, headers: { "Idempotency-Key": randomUUID() },
    });
    check("Cash Out rechaza una cotización cuyo importe fue alterado (409)", changedAcceptance.status === 409 && changedAcceptance.data?.code === "CASHOUT_QUOTE_CHANGED", changedAcceptance.data);
  }
  const expiredQuoteResult = await api("POST", `/api/bets/${cashoutBetId}/cashout/quote`, { token });
  const expiredQuoteId = Number(expiredQuoteResult.data?.quoteId);
  check("se obtiene una cotización para comprobar expiración", expiredQuoteResult.status === 201 && expiredQuoteId > 0, expiredQuoteResult.data);
  if (expiredQuoteId > 0) {
    await db.execute(sql`UPDATE cashout_quotes SET expires_at = NOW() - interval '1 second' WHERE id = ${expiredQuoteId}`);
    const expiredAcceptance = await api("POST", `/api/bets/${cashoutBetId}/cashout`, {
      token, body: { quoteId: expiredQuoteId }, headers: { "Idempotency-Key": randomUUID() },
    });
    check("Cash Out rechaza una cotización vencida (409)", expiredAcceptance.status === 409 && expiredAcceptance.data?.code === "CASHOUT_QUOTE_EXPIRED", expiredAcceptance.data);
  }
  const validQuoteResult = await api("POST", `/api/bets/${cashoutBetId}/cashout/quote`, { token });
  const validQuoteId = Number(validQuoteResult.data?.quoteId);
  const cashoutKey = randomUUID();
  const [cashoutAttemptA, cashoutAttemptB] = await Promise.all([
    api("POST", `/api/bets/${cashoutBetId}/cashout`, { token, body: { quoteId: validQuoteId }, headers: { "Idempotency-Key": cashoutKey } }),
    api("POST", `/api/bets/${cashoutBetId}/cashout`, { token, body: { quoteId: validQuoteId }, headers: { "Idempotency-Key": cashoutKey } }),
  ]);
  const cashoutAccepted = [cashoutAttemptA, cashoutAttemptB].find(result => result.status === 200 && result.data?.replayed === false);
  const cashoutReplay = [cashoutAttemptA, cashoutAttemptB].find(result => result.status === 200 && result.data?.replayed === true);
  check("dos aceptaciones simultáneas liquidan una sola vez y la segunda reproduce el resultado",
    !!cashoutAccepted && !!cashoutReplay && cashoutAccepted.data?.status === "cashed_out" &&
    cashoutAccepted.data?.id === cashoutReplay.data?.id,
    { first: cashoutAttemptA, second: cashoutAttemptB });
  const cashoutAmount = Number(cashoutAccepted?.data?.actualWin ?? 0);
  check("el Cash Out acredita un importe positivo y cierra la apuesta", cashoutAmount > 0 && cashoutAccepted?.data?.status === "cashed_out", cashoutAccepted?.data);
  const reusedCashoutKey = await api("POST", `/api/bets/${cashoutBetId}/cashout`, {
    token, body: { quoteId: changedQuoteId }, headers: { "Idempotency-Key": cashoutKey },
  });
  check("reutilizar la clave de Cash Out con otra cotización se rechaza (409)",
    reusedCashoutKey.status === 409 && reusedCashoutKey.data?.code === "CASHOUT_IDEMPOTENCY_REUSED",
    reusedCashoutKey.data);
  const cashoutBaselineBalance = 360 - stake - cashoutStake + cashoutAmount;
  wallet = (await api("GET", "/api/wallet", { token })).data;
  check("saldo y retenido quedan conciliados después del Cash Out",
    Math.abs(wallet?.balance - cashoutBaselineBalance) < 0.005 && wallet?.retainedBalance === 10,
    wallet);

  log("\n6. Liquidación");
  const unforcedBetSettlement = await api("POST", `/api/admin/bets/${betId}/settle`, { token: admin, body: { status: "won" } });
  check("no permite liquidar manualmente una apuesta con selecciones pendientes sin forzar (409)", unforcedBetSettlement.status === 409, unforcedBetSettlement.data);
  const forcedWithoutReason = await api("POST", `/api/admin/bets/${betId}/settle`, { token: admin, body: { status: "won", force: true } });
  check("exige motivo para una liquidación forzada (400)", forcedWithoutReason.status === 400, forcedWithoutReason.data);
  const pendingBetDetails = await api("GET", `/api/bets/${betId}`, { token });
  const firstSelectionId = pendingBetDetails.data?.selections?.[0]?.id;
  if (firstSelectionId) {
    const premature = await api("POST", `/api/events/selections/${firstSelectionId}/resolve`, {
      token: admin, body: { status: "cancelled", notes: "Prueba de bloqueo previo al cierre" },
    });
    check("no permite resolver manualmente antes de finalizar el evento (409)", premature.status === 409, premature.data);
  }
  const [settleA, settleB] = await Promise.all([
    api("POST", `/api/events/${picked.eventId}/settle`, { token: admin, body: { homeScore: 2, awayScore: 1 } }),
    api("POST", `/api/events/${picked.eventId}/settle`, { token: admin, body: { homeScore: 0, awayScore: 2 } }),
  ]);
  const settle = [settleA, settleB].find(result => result.status === 200) ?? settleA;
  const rejectedConcurrent = [settleA, settleB].find(result => result.status === 409);
  check("dos liquidaciones simultáneas con marcadores distintos: solo una gana el bloqueo", settle.status === 200 && !!rejectedConcurrent, { first: settleA, second: settleB });
  const again = await api("POST", `/api/events/${picked.eventId}/settle`, { token: admin, body: { homeScore: 2, awayScore: 1 } });
  check("liquidar otra vez se rechaza (409)", again.status === 409, again.data);
  const scoreEditAfterSettlement = await api("PATCH", `/api/events/${picked.eventId}`, { token: admin, body: { homeScore: 9, awayScore: 9 } });
  check("no permite modificar el marcador por edición general tras iniciar liquidación (409)", scoreEditAfterSettlement.status === 409, scoreEditAfterSettlement.data);
  let betAfter = (await api("GET", `/api/bets/${betId}`, { token })).data;
  if (betAfter?.status === "pending") {
    log("  · la selección quedó pendiente (mercado no automático): se resuelve a mano como 'anulada'");
    const manual = await api("GET", "/api/admin/pending-selections?limit=100", { token: admin });
    const item = (manual.data?.data ?? []).find((s: any) => s.betId === betId);
    check("aparece en 'Resolución manual'", !!item, manual.data);
    if (item) {
      const missingReason = await api("POST", `/api/events/selections/${item.id}/resolve`, { token: admin, body: { status: "cancelled" } });
      check("exige motivo para una resolución manual (400)", missingReason.status === 400, missingReason.data);
      const resolved = await api("POST", `/api/events/selections/${item.id}/resolve`, { token: admin, body: { status: "cancelled", notes: "Smoke test: resolución manual controlada" } });
      check("admin resuelve la selección con motivo", resolved.status === 200, resolved.data);
    }
    betAfter = (await api("GET", `/api/bets/${betId}`, { token })).data;
  }
  check("la apuesta ya no está pendiente", betAfter?.status !== "pending", betAfter?.status);
  const finalStats = await api("GET", "/api/bets/stats", { token });
  const expectedWinRate = finalStats.data?.totalWon + finalStats.data?.totalLost > 0
    ? Number(((finalStats.data.totalWon / (finalStats.data.totalWon + finalStats.data.totalLost)) * 100).toFixed(2))
    : 0;
  check("las estadísticas exponen apuestas decididas y calculan win rate solo sobre ganadas/perdidas",
    finalStats.status === 200 &&
    finalStats.data?.totalDecided === finalStats.data?.totalWon + finalStats.data?.totalLost &&
    finalStats.data?.winRate === expectedWinRate,
    finalStats.data);
  wallet = (await api("GET", "/api/wallet", { token })).data;
  const expectedBalance = betAfter?.status === "won" ? cashoutBaselineBalance + betAfter.actualWin : betAfter?.status === "cancelled" ? cashoutBaselineBalance + 10 : cashoutBaselineBalance;
  check(`saldo final correcto para apuesta '${betAfter?.status}'`, Math.abs(wallet?.balance - expectedBalance) < 0.005 && wallet?.retainedBalance === 0, { esperado: expectedBalance, wallet });
  if (betAfter?.status === "won") check("el pago es exactamente la ganancia potencial mostrada", betAfter.actualWin === bet.data?.potentialWin, { pagado: betAfter.actualWin, potencial: bet.data?.potentialWin });

  const settlementAudit = await api("GET", "/api/admin/settlement-audit?limit=100", { token: admin });
  check("el registro de liquidaciones es consultable por admin", settlementAudit.status === 200 && Array.isArray(settlementAudit.data?.data) && settlementAudit.data.data.some((row: any) => row.eventId === picked!.eventId && row.action === "event_settled"), settlementAudit.data);
  const auditRow = settlementAudit.data?.data?.find((row: any) => row.eventId === picked!.eventId && row.action === "event_settled");
  if (auditRow) {
    for (const [label, statement] of [
      ["UPDATE", sql`UPDATE bet_settlement_audit SET notes = 'tampered' WHERE id = ${auditRow.id}`],
      ["DELETE", sql`DELETE FROM bet_settlement_audit WHERE id = ${auditRow.id}`],
      ["TRUNCATE", sql`TRUNCATE TABLE bet_settlement_audit`],
    ] as const) {
      let sqlState: string | undefined;
      try { await db.transaction(async tx => { await tx.execute(statement); }); }
      catch (error) {
        const failure = error as { code?: string; cause?: { code?: string } };
        sqlState = failure.code ?? failure.cause?.code;
      }
      check(`el registro de liquidaciones bloquea ${label} con SQLSTATE 55000`, sqlState === "55000", { sqlState });
    }
    const intact = await db.execute(sql`SELECT id FROM bet_settlement_audit WHERE id = ${auditRow.id}`);
    check("la evidencia de liquidación permanece intacta", intact.rows.length === 1, intact.rows.length);
  }

  log("\n7. Retiro");
  const available = wallet?.paymentBalances?.find((b: any) => b.method === "transfermovil")?.availableBalance ?? 0;
  const withdrawAmount = Math.min(300, Math.floor(available));
  if (withdrawAmount >= 1) {
    const balanceBefore = wallet.balance;
    check("retiro con monto cero se rechaza (400)", (await api("POST", "/api/withdrawals", { token, body: { amount: 0, method: "transfermovil", toPhone: "5355550001", holderName: "Smoke Test" } })).status === 400);
    check("retiro mayor al saldo se rechaza (400)", (await api("POST", "/api/withdrawals", { token, body: { amount: 999999, method: "transfermovil", toPhone: "5355550001", holderName: "Smoke Test" } })).status === 400);
    const withdrawalBody = { amount: withdrawAmount, method: "transfermovil", toPhone: "5355550001", holderName: "Smoke Test", notes: "smoke idempotency" };
    const withdrawalKey = randomUUID();
    check("retiro válido sin clave idempotente se rechaza (400)", (await api("POST", "/api/withdrawals", { token, body: withdrawalBody })).status === 400);
    const [withdrawalAttemptA, withdrawalAttemptB] = await Promise.all([
      api("POST", "/api/withdrawals", { token, body: withdrawalBody, headers: { "Idempotency-Key": withdrawalKey } }),
      api("POST", "/api/withdrawals", { token, body: withdrawalBody, headers: { "Idempotency-Key": withdrawalKey } }),
    ]);
    const withdrawal = [withdrawalAttemptA, withdrawalAttemptB].find(result => result.status === 201) ?? withdrawalAttemptA;
    const withdrawalReplay = [withdrawalAttemptA, withdrawalAttemptB].find(result => result.status === 200) ?? withdrawalAttemptB;
    check("dos retiros simultáneos con la misma clave crean una sola reserva", withdrawal.status === 201 && withdrawalReplay.status === 200 && withdrawalReplay.data?.id === withdrawal.data?.id, { first: withdrawalAttemptA, second: withdrawalAttemptB });
    check("retiro guarda comisión y neto calculados al 30%", Number(withdrawal.data?.feePercent) === 30 && Number(withdrawal.data?.feeAmount) === Number((withdrawAmount * 0.3).toFixed(2)) && Number(withdrawal.data?.netAmount) === Number((withdrawAmount * 0.7).toFixed(2)), { feePercent: withdrawal.data?.feePercent, feeAmount: withdrawal.data?.feeAmount, netAmount: withdrawal.data?.netAmount });
    const withdrawalConflict = await api("POST", "/api/withdrawals", { token, body: { ...withdrawalBody, notes: "contenido diferente" }, headers: { "Idempotency-Key": withdrawalKey } });
    check("reutilizar clave de retiro con otro contenido se rechaza (409)", withdrawalConflict.status === 409 && withdrawalConflict.data?.code === "IDEMPOTENCY_KEY_REUSED", withdrawalConflict.data);
    wallet = (await api("GET", "/api/wallet", { token })).data;
    check("el monto se reserva (saldo baja, retenido sube)", Math.abs(wallet.balance - (balanceBefore - withdrawAmount)) < 0.005 && Math.abs(wallet.retainedBalance - withdrawAmount) < 0.005, wallet);
    const completed = await api("POST", `/api/withdrawals/${withdrawal.data?.id}/review`, { token: admin, body: { action: "completed" } });
    check("admin completa el retiro", completed.status === 200, completed.data);
    wallet = (await api("GET", "/api/wallet", { token })).data;
    check("tras completar, lo retenido vuelve a 0", wallet?.retainedBalance === 0, wallet);
  } else {
    log("  · (se omite: no queda saldo retirable)");
  }

  log("\n7a. Doble aprobación financiera");
  const previousThresholdRows = await db.execute(sql`SELECT value FROM settings WHERE key = 'withdrawal_second_approval_threshold' LIMIT 1`);
  const previousThreshold = (previousThresholdRows.rows[0] as { value: string } | undefined)?.value;
  const financeAdminEmail = `smoke-finance-${stamp}@example.test`;
  const financeAdminPassword = "FinanceSmoke123x";
  const financeAdminHash = await hashPassword(financeAdminPassword);
  const financeAdminResult = await db.execute(sql`INSERT INTO users
    (name, username, email, phone, password_hash, role, status, email_verified_at, terms_accepted_at)
    VALUES ('Smoke Finance Admin', ${`smoke-finance-${stamp}`}, ${financeAdminEmail}, '5355550002',
      ${financeAdminHash}, 'admin', 'active', NOW(), NOW()) RETURNING id`);
  const financeAdminId = Number((financeAdminResult.rows[0] as { id: number }).id);
  await db.execute(sql`INSERT INTO admin_user_roles (user_id, role_id)
    SELECT ${financeAdminId}, id FROM admin_roles WHERE key = 'finance_admin' ON CONFLICT DO NOTHING`);
  const financeTotpSecret = generateTotpSecret();
  await db.execute(sql`INSERT INTO user_two_factor (user_id, enabled, secret_encrypted, updated_at)
    VALUES (${financeAdminId}, true, ${encryptTwoFactorSecret(financeTotpSecret)}, NOW())`);
  const financeLogin = await api("POST", "/api/auth/login", {
    body: { email: financeAdminEmail, password: financeAdminPassword },
  });
  const financeVerified = financeLogin.data?.tempToken
    ? await api("POST", "/api/auth/2fa/verify", {
        body: { tempToken: financeLogin.data.tempToken, code: totpCode(financeTotpSecret) },
      })
    : financeLogin;
  const financeAdminToken: string = financeVerified.data?.accessToken;
  check("el administrador financiero inicia sesión con MFA y obtiene su sesión",
    financeVerified.status === 200 && !!financeAdminToken && financeAdminId !== adminUserId,
    financeVerified.data);
  if (!financeAdminToken) throw new Error("No se pudo autenticar al administrador financiero de prueba");

  const dualApprovalUserResult = await db.execute(sql`INSERT INTO users
    (name, username, email, phone, password_hash, role, status, email_verified_at, terms_accepted_at, balance, retained_balance)
    VALUES ('Smoke Dual Approval User', ${`smoke-dual-${stamp}`}, ${`smoke-dual-${stamp}@example.test`},
      '5355550003', ${await hashPassword("DualApproval123x")}, 'user', 'active', NOW(), NOW(), 0, 1)
    RETURNING id`);
  const dualApprovalUserId = Number((dualApprovalUserResult.rows[0] as { id: number }).id);
  await db.execute(sql`INSERT INTO user_payment_balances (user_id, method, available_balance, retained_balance)
    VALUES (${dualApprovalUserId}, 'transfermovil', 0, 1)`);
  const dualWithdrawalResult = await db.execute(sql`INSERT INTO withdrawals
    (user_id, amount, method, to_phone, holder_name, status)
    VALUES (${dualApprovalUserId}, 1, 'transfermovil', '5355550003', 'Smoke Dual Approval', 'pending')
    RETURNING id`);
  const dualWithdrawalId = Number((dualWithdrawalResult.rows[0] as { id: number }).id);

  try {
    await db.execute(sql`INSERT INTO settings (key, value) VALUES ('withdrawal_second_approval_threshold', '1.00')
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
    const firstApproval = await api("POST", `/api/withdrawals/${dualWithdrawalId}/review`, {
      token: admin, body: { action: "completed", adminNotes: "Primera aprobación de prueba" },
    });
    check("la primera aprobación deja el retiro pendiente de un segundo administrador",
      firstApproval.status === 202 && firstApproval.data?.approvalState === "awaiting_second_approval" &&
      firstApproval.data?.reviewedBy === adminUserId && firstApproval.data?.secondApprovalRequired === true,
      firstApproval.data);
    const sameApprover = await api("POST", `/api/withdrawals/${dualWithdrawalId}/review`, {
      token: admin, body: { action: "completed" },
    });
    check("el primer aprobador no puede completar la segunda aprobación",
      sameApprover.status === 403, sameApprover.data);
    const genericAdminBlock = await api("POST", `/api/admin/users/${financeAdminId}/block`, { token: admin });
    check("un administrador general no puede bloquear cuentas administrativas",
      genericAdminBlock.status === 403, genericAdminBlock.data);
    const genericAdminReset = await api("POST", `/api/admin/users/${financeAdminId}/reset-password`, {
      token: admin, body: { newPassword: "ResetSmoke123x" },
    });
    check("un administrador general no puede restablecer contraseñas administrativas",
      genericAdminReset.status === 403, genericAdminReset.data);
    const secondApproval = await api("POST", `/api/withdrawals/${dualWithdrawalId}/review`, {
      token: financeAdminToken, body: { action: "completed", adminNotes: "Segunda aprobación de prueba" },
    });
    check("un administrador financiero distinto completa el retiro",
      secondApproval.status === 200 && secondApproval.data?.reviewedBy === adminUserId &&
      secondApproval.data?.secondApprovedBy === financeAdminId &&
      secondApproval.data?.status === "completed",
      secondApproval.data);
    const dualApprovalAuditRows = await db.execute(sql`SELECT action FROM audit_log
      WHERE entity_id = ${dualWithdrawalId}
        AND action IN ('withdrawal_first_approval','withdrawal_second_approval_completed')`);
    check("ambas aprobaciones financieras quedan auditadas dentro de sus transacciones",
      dualApprovalAuditRows.rows.length === 2, dualApprovalAuditRows.rows);
  } finally {
    if (previousThreshold !== undefined) {
      await db.execute(sql`UPDATE settings SET value = ${previousThreshold} WHERE key = 'withdrawal_second_approval_threshold'`);
    } else {
      await db.execute(sql`DELETE FROM settings WHERE key = 'withdrawal_second_approval_threshold'`);
    }
    if (ciSuperAdminToken) {
      await api("POST", `/api/admin/staff/${financeAdminId}/block`, { token: ciSuperAdminToken });
    } else {
      await db.execute(sql`UPDATE users SET status = 'blocked', updated_at = NOW() WHERE id = ${financeAdminId}`);
    }
    await api("POST", `/api/admin/users/${dualApprovalUserId}/block`, { token: admin });
  }

  log("\n8. Conciliación");
  const reconciliation = await api("GET", "/api/admin/reconciliation", { token: admin });
  check("informe financiero de conciliación responde y es de solo lectura", reconciliation.status === 200 && reconciliation.data?.readOnly === true && typeof reconciliation.data?.usersChecked === "number", reconciliation.data);
  check("el flujo registra operaciones financieras idempotentes", Array.isArray(reconciliation.data?.financialOperations) && reconciliation.data.financialOperations.length > 0, reconciliation.data?.financialOperations);

  log("\n8a. Inmutabilidad del registro financiero");
  const auditKey = `smoke-immutable:${randomUUID()}`;
  await db.execute(sql`INSERT INTO financial_operations (idempotency_key, operation_type, user_id, reference_type, reference_id, amount, metadata)
    VALUES (${auditKey}, 'admin_adjustment', ${userId}, 'smoke_test', ${userId}, 0.01, '{"smoke":true}'::jsonb)`);
  for (const [label, statement] of [
    ["UPDATE", sql`UPDATE financial_operations SET amount = 0.02 WHERE idempotency_key = ${auditKey}`],
    ["DELETE", sql`DELETE FROM financial_operations WHERE idempotency_key = ${auditKey}`],
    ["TRUNCATE", sql`TRUNCATE TABLE financial_operations`],
  ] as const) {
    let sqlState: string | undefined;
    try {
      await db.transaction(async tx => { await tx.execute(statement); });
    } catch (error) {
      const failure = error as { code?: string; cause?: { code?: string } };
      sqlState = failure.code ?? failure.cause?.code;
    }
    check(`el trigger bloquea ${label} con SQLSTATE 55000`, sqlState === "55000", { sqlState });
  }
  const immutableRow = await db.execute(sql`SELECT id FROM financial_operations WHERE idempotency_key = ${auditKey}`);
  check("el registro permanece intacto tras los intentos de mutación", immutableRow.rows.length === 1, immutableRow.rows.length);

  log("\\n8a. Inmutabilidad de claves de idempotencia");
  const requestKey = `smoke-request:${randomUUID()}`;
  await db.execute(sql`INSERT INTO financial_request_idempotency (idempotency_key, user_id, request_type, fingerprint, resource_id)
    VALUES (${requestKey}, ${userId}, 'bet', ${"a".repeat(64)}, ${userId})`);
  for (const [label, statement] of [
    ["UPDATE", sql`UPDATE financial_request_idempotency SET fingerprint = ${"b".repeat(64)} WHERE idempotency_key = ${requestKey}`],
    ["DELETE", sql`DELETE FROM financial_request_idempotency WHERE idempotency_key = ${requestKey}`],
    ["TRUNCATE", sql`TRUNCATE TABLE financial_request_idempotency`],
  ] as const) {
    let sqlState: string | undefined;
    try {
      await db.transaction(async tx => { await tx.execute(statement); });
    } catch (error) {
      const failure = error as { code?: string; cause?: { code?: string } };
      sqlState = failure.code ?? failure.cause?.code;
    }
    check(`la tabla de idempotencia bloquea ${label} con SQLSTATE 55000`, sqlState === "55000", { sqlState });
  }
  const requestRow = await db.execute(sql`SELECT idempotency_key FROM financial_request_idempotency WHERE idempotency_key = ${requestKey}`);
  check("la clave de idempotencia permanece intacta", requestRow.rows.length === 1, requestRow.rows.length);

  const byMethodAvailable = sum((wallet?.paymentBalances ?? []).map((b: any) => b.availableBalance));
  const byMethodRetained = sum((wallet?.paymentBalances ?? []).map((b: any) => b.retainedBalance));
  check("saldo total = suma de saldos por método", Math.abs(wallet.balance - byMethodAvailable) < 0.005, { balance: wallet.balance, porMetodo: byMethodAvailable });
  check("retenido total = suma de retenidos por método", Math.abs(wallet.retainedBalance - byMethodRetained) < 0.005, { retenido: wallet.retainedBalance, porMetodo: byMethodRetained });

  log("\n8b. Administración de usuarios");
  const balanceBefore = wallet.balance;
  const adjust = (body: unknown, key = randomUUID()) => api("POST", `/api/admin/users/${userId}/balance`, { token: admin, body, headers: { "Idempotency-Key": key } });
  check("ajuste con 3 decimales se rechaza (400)", (await adjust({ amount: 1.005, type: "add", reason: "smoke test", method: "transfermovil" })).status === 400);
  check("ajuste sin motivo se rechaza (400)", (await adjust({ amount: 5, type: "add", method: "transfermovil" })).status === 400);
  const adjustmentKey = randomUUID();
  const adjustmentBody = { amount: 5, type: "add", reason: "smoke test idempotencia", method: "transfermovil" };
  const added = await adjust(adjustmentBody, adjustmentKey);
  check("admin suma 5 al saldo", added.status === 200 && Math.abs(added.data?.balance - (balanceBefore + 5)) < 0.005, added.data);
  const replayedAdjustment = await adjust(adjustmentBody, adjustmentKey);
  check("reintentar el mismo ajuste no duplica el saldo", replayedAdjustment.status === 200 && Math.abs(replayedAdjustment.data?.balance - (balanceBefore + 5)) < 0.005, replayedAdjustment.data);
  const conflictingAdjustment = await adjust({ ...adjustmentBody, amount: 6 }, adjustmentKey);
  check("reutilizar la clave con otro contenido se rechaza (409)", conflictingAdjustment.status === 409, conflictingAdjustment.data);
  const subtracted = await adjust({ amount: 5, type: "subtract", reason: "smoke test (revierte)", method: "transfermovil" });
  check("admin resta 5 y el saldo vuelve al original", subtracted.status === 200 && Math.abs(subtracted.data?.balance - balanceBefore) < 0.005, subtracted.data);
  const edited = await api("PATCH", `/api/admin/users/${userId}`, { token: admin, body: { name: "Smoke Editado" } });
  check("admin edita el nombre del usuario", edited.status === 200 && edited.data?.name === "Smoke Editado", edited.data);
  check("la gestión genérica rechaza cambios de privilegios (403)", (await api("PATCH", `/api/admin/users/${userId}`, { token: admin, body: { role: "superadmin" } })).status === 403);
  check("un admin no puede quitarse su propio rol", (await api("PATCH", `/api/admin/users/${adminUserId}`, { token: admin, body: { role: "user" } })).status === 403);
  const list = await api("GET", `/api/admin/users?search=${encodeURIComponent("smoke+" + stamp)}&limit=5`, { token: admin });
  check("la búsqueda de usuarios los encuentra", list.status === 200 && (list.data?.data ?? []).some((u: any) => u.id === userId), list.data?.total);
  const dashboard = await api("GET", "/api/admin/dashboard", { token: admin });
  check("el dashboard responde con totales", dashboard.status === 200 && typeof dashboard.data?.totalUsers === "number", dashboard.data);
  const finances = await api("GET", "/api/reports/finances?period=monthly", { token: admin });
  check("el reporte financiero devuelve 12 meses", finances.status === 200 && Array.isArray(finances.data) && finances.data.length === 12, finances.data);

  const legacyExclusionUntil = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const legacyExclusion = await api("PATCH", "/api/users/responsible-settings", {
    token, body: { selfExcludedUntil: legacyExclusionUntil },
  });
  check("la ruta de perfil registra una autoexclusión heredada",
    legacyExclusion.status === 200 && !!legacyExclusion.data?.selfExcludedUntil, legacyExclusion.data);
  const unifiedControls = await api("GET", "/api/responsible-gaming", { token });
  check("la API unificada refleja la autoexclusión heredada",
    unifiedControls.status === 200 && !!unifiedControls.data?.selfExcludedUntil, unifiedControls.data);
  const legacyCancel = await api("PATCH", "/api/users/responsible-settings", {
    token, body: { selfExcludedUntil: null },
  });
  check("la ruta heredada tampoco permite cancelar una autoexclusión activa", legacyCancel.status === 409, legacyCancel.data);
  const legacyAudit = await db.execute(sql`SELECT id FROM responsible_gaming_audit WHERE user_id = ${userId} AND action = 'self_exclusion_started' LIMIT 1`);
  check("la ruta heredada registra la autoexclusión en auditoría", legacyAudit.rows.length === 1, legacyAudit.rows);

  log("\n9. Seguridad de la sesión");
  const unblockedList = await api("GET", "/api/bets?limit=1000000", { token });
  check("el límite de página se acota a 100", unblockedList.status === 200 && unblockedList.data?.limit === 100, unblockedList.data?.limit);
  await sleep(1100); // los tokens tienen resolución de segundos
  const oldToken = token;
  const changed = await api("POST", "/api/auth/change-password", { token, body: { currentPassword: password, newPassword: "Smoke5678y" } });
  check("cambio de contraseña responde 200 con tokens nuevos", changed.status === 200 && !!changed.data?.accessToken, changed.data);
  check("el token anterior queda revocado (401)", (await api("GET", "/api/users/me", { token: oldToken })).status === 401);
  token = changed.data?.accessToken;
  check("el token nuevo funciona", (await api("GET", "/api/users/me", { token })).status === 200);
  check("la contraseña anterior ya no sirve (401)", (await api("POST", "/api/auth/login", { body: { email, password } })).status === 401);
  check("un admin no puede bloquearse a sí mismo", (await api("POST", `/api/admin/users/${adminUserId}/block`, { token: admin })).status === 400);
  check("admin bloquea al usuario de prueba", (await api("POST", `/api/admin/users/${userId}/block`, { token: admin })).status === 200);
  check("el usuario bloqueado pierde acceso al instante (403)", (await api("GET", "/api/users/me", { token })).status === 403);
  check("tampoco puede renovar la sesión por cookie (403)", (await api("POST", "/api/auth/refresh")).status === 403);
  check("un usuario con historial no se puede eliminar (409)", (await api("DELETE", `/api/admin/users/${userId}`, { token: admin })).status === 409);

  log(`\n${failures === 0 ? "✔ TODO BIEN" : `✘ ${failures} comprobación(es) fallaron`} (${checks} comprobaciones)`);
  log(`Usuario de prueba: ${email} (queda bloqueado; puedes borrarlo de la base si quieres).`);
}

main()
  .catch(err => {
    failures++;
    console.error(`\nError inesperado: ${err instanceof Error ? err.message : err}`);
  })
  .finally(async () => {
    if (adminTwoFactorSnapshot) {
      try {
        const snapshot = adminTwoFactorSnapshot;
        if (snapshot.existed) {
          await db.execute(sql`UPDATE user_two_factor SET
            enabled = ${snapshot.enabled},
            secret_encrypted = ${snapshot.secretEncrypted},
            pending_secret_encrypted = ${snapshot.pendingSecretEncrypted},
            last_used_counter = ${snapshot.lastUsedCounter},
            updated_at = ${snapshot.updatedAt}
            WHERE user_id = ${snapshot.userId}`);
        } else {
          await db.execute(sql`DELETE FROM user_two_factor WHERE user_id = ${snapshot.userId}`);
        }
        log("Configuración 2FA previa del administrador restaurada.");
      } catch (restoreError) {
        failures++;
        console.error("No se pudo restaurar la configuración 2FA del administrador:", restoreError);
      }
    }
    process.exit(failures === 0 ? 0 : 1);
  });
