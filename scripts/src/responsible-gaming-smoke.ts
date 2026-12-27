import { randomUUID } from "node:crypto";
import { db, pool } from "@workspace/db";
import { sql } from "drizzle-orm";

let failures = 0;
function check(label: string, ok: boolean, detail?: unknown) {
  if (ok) console.log("  ✔ " + label);
  else {
    failures++;
    console.error("  ✘ " + label, detail ?? "");
  }
}
function errorInfo(error: unknown) {
  const value = error as { code?: string; message?: string; cause?: { code?: string; message?: string } };
  return { code: value?.code ?? value?.cause?.code, message: value?.cause?.message ?? value?.message ?? "" };
}
async function expectGuard(label: string, statement: ReturnType<typeof sql>, expected: string) {
  try {
    await db.execute(statement);
    check(label, false, "La operación fue aceptada");
  } catch (error) {
    const info = errorInfo(error);
    check(label, info.code === "P0001" && info.message.includes(expected), info);
  }
}
async function main() {
  console.log("\n10. Triggers PostgreSQL de juego responsable");
  const found = await db.execute(sql`SELECT id FROM users WHERE email LIKE 'smoke+%@example.com' ORDER BY created_at DESC LIMIT 1`);
  const userId = Number((found.rows[0] as { id: number } | undefined)?.id);
  if (!Number.isInteger(userId) || userId <= 0) throw new Error("No se encontró el usuario de prueba creado por smoke.ts");

  const previous = await db.execute(sql`SELECT * FROM responsible_gaming_controls WHERE user_id = ${userId}`);
  const prior = previous.rows[0] as Record<string, unknown> | undefined;
  const previousUser = await db.execute(sql`SELECT self_excluded_until FROM users WHERE id = ${userId}`);
  const priorLegacyExclusion = (previousUser.rows[0] as { self_excluded_until: Date | null } | undefined)?.self_excluded_until ?? null;
  try {
    // El smoke HTTP prueba la ruta heredada antes que esta suite; aislamos su estado temporal.
    await db.execute(sql`UPDATE users SET self_excluded_until = NULL WHERE id = ${userId}`);
    await db.execute(sql`INSERT INTO responsible_gaming_controls (
      user_id, daily_loss_limit, daily_deposit_limit, cool_off_until, self_excluded_until, self_exclusion_permanent
    ) VALUES (${userId}, 0.01, 0.01, NULL, NULL, false)
    ON CONFLICT (user_id) DO UPDATE SET
      daily_loss_limit = 0.01, daily_deposit_limit = 0.01,
      cool_off_until = NULL, self_excluded_until = NULL, self_exclusion_permanent = false, updated_at = now()`);
    await expectGuard("el trigger impide exceder el límite de pérdidas", sql`INSERT INTO bets (user_id, type, amount, total_odds, potential_win)
      VALUES (${userId}, 'single', 1.00, 2.00, 2.00)`, "RESPONSIBLE_GAMING_DAILY_LOSS_LIMIT");
    await expectGuard("el trigger impide exceder el límite de depósitos", sql`INSERT INTO deposits (user_id, amount, method, reference)
      VALUES (${userId}, 1.00, 'transfermovil', ${"RG-" + randomUUID()})`, "RESPONSIBLE_GAMING_DAILY_DEPOSIT_LIMIT");

    await db.execute(sql`UPDATE responsible_gaming_controls SET daily_loss_limit = NULL, daily_deposit_limit = NULL,
      cool_off_until = now() + interval '1 hour' WHERE user_id = ${userId}`);
    await expectGuard("el trigger bloquea apuestas durante el período de enfriamiento", sql`INSERT INTO bets (user_id, type, amount, total_odds, potential_win)
      VALUES (${userId}, 'single', 1.00, 2.00, 2.00)`, "RESPONSIBLE_GAMING_COOL_OFF");

    await db.execute(sql`UPDATE responsible_gaming_controls SET cool_off_until = NULL,
      self_exclusion_permanent = true WHERE user_id = ${userId}`);
    await expectGuard("el trigger bloquea depósitos durante la autoexclusión permanente", sql`INSERT INTO deposits (user_id, amount, method, reference)
      VALUES (${userId}, 1.00, 'transfermovil', ${"RG-" + randomUUID()})`, "RESPONSIBLE_GAMING_ACCOUNT_RESTRICTED");

    const audit = await db.execute(sql`INSERT INTO responsible_gaming_audit (user_id, actor_user_id, action, details)
      VALUES (${userId}, ${userId}, 'admin_review', '{"source":"ci-smoke"}'::jsonb) RETURNING id`);
    const auditId = Number((audit.rows[0] as { id: number }).id);
    let auditCode: string | undefined;
    try {
      await db.execute(sql`UPDATE responsible_gaming_audit SET details = '{}'::jsonb WHERE id = ${auditId}`);
    } catch (error) { auditCode = errorInfo(error).code; }
    check("la auditoría de juego responsable es append-only", auditCode === "55000", { auditCode });
  } finally {
    await db.execute(sql`UPDATE users SET self_excluded_until = ${priorLegacyExclusion} WHERE id = ${userId}`);
    if (prior) {
      await db.execute(sql`UPDATE responsible_gaming_controls SET
        daily_loss_limit = ${prior.daily_loss_limit}, weekly_loss_limit = ${prior.weekly_loss_limit},
        monthly_loss_limit = ${prior.monthly_loss_limit}, daily_deposit_limit = ${prior.daily_deposit_limit},
        weekly_deposit_limit = ${prior.weekly_deposit_limit}, monthly_deposit_limit = ${prior.monthly_deposit_limit},
        cool_off_until = ${prior.cool_off_until}, self_excluded_until = ${prior.self_excluded_until},
        self_exclusion_permanent = ${prior.self_exclusion_permanent}, updated_at = now()
        WHERE user_id = ${userId}`);
    } else {
      await db.execute(sql`DELETE FROM responsible_gaming_controls WHERE user_id = ${userId}`);
    }
  }
}
main().catch(error => {
  failures++;
  console.error(error);
}).finally(async () => {
  await pool.end();
  process.exit(failures === 0 ? 0 : 1);
});
