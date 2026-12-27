import { Router } from "express";
import { db, settingsTable, auditLogTable } from "@workspace/db";
import { sql } from "drizzle-orm";
import { requirePermission, requireSuperAdmin } from "../middlewares/auth.middleware";
import { logAudit } from "../lib/audit";

const router = Router();

/**
 * Read-only reconciliation. A discrepancy is reported, never silently repaired.
 * Retained funds should equal pending bet allocations plus pending withdrawals.
 */
router.get("/reconciliation", requirePermission("finance.withdrawals.review"), async (req, res) => {
  try {
    const result = await db.execute(sql`WITH method_balances AS (
      SELECT user_id, COALESCE(SUM(available_balance), 0) AS available,
             COALESCE(SUM(retained_balance), 0) AS retained
      FROM user_payment_balances GROUP BY user_id
    ), pending_bets AS (
      SELECT a.user_id, COALESCE(SUM(a.amount), 0) AS retained
      FROM bet_funding_allocations a
      JOIN bets b ON b.id = a.bet_id AND b.status = 'pending'
      GROUP BY a.user_id
    ), pending_withdrawals AS (
      SELECT user_id, COALESCE(SUM(amount), 0) AS retained
      FROM withdrawals WHERE status = 'pending' GROUP BY user_id
    ), per_user AS (
      SELECT u.id, u.balance, u.retained_balance,
        COALESCE(m.available, 0) AS method_available,
        COALESCE(m.retained, 0) AS method_retained,
        COALESCE(pb.retained, 0) + COALESCE(pw.retained, 0) AS expected_retained
      FROM users u
      LEFT JOIN method_balances m ON m.user_id = u.id
      LEFT JOIN pending_bets pb ON pb.user_id = u.id
      LEFT JOIN pending_withdrawals pw ON pw.user_id = u.id
    )
    SELECT
      COUNT(*)::int AS users_checked,
      COUNT(*) FILTER (WHERE ABS(balance - method_available) > 0.01)::int AS available_mismatches,
      COUNT(*) FILTER (WHERE ABS(retained_balance - method_retained) > 0.01)::int AS method_retained_mismatches,
      COUNT(*) FILTER (WHERE ABS(retained_balance - expected_retained) > 0.01)::int AS source_retained_mismatches,
      COALESCE(SUM(balance), 0)::numeric(18,2) AS total_available,
      COALESCE(SUM(method_available), 0)::numeric(18,2) AS total_method_available,
      COALESCE(SUM(retained_balance), 0)::numeric(18,2) AS total_retained,
      COALESCE(SUM(method_retained), 0)::numeric(18,2) AS total_method_retained,
      COALESCE(SUM(expected_retained), 0)::numeric(18,2) AS expected_retained
    FROM per_user`);
    const row = result.rows[0] as Record<string, unknown>;
    const counts = {
      usersChecked: Number(row.users_checked),
      availableMismatches: Number(row.available_mismatches),
      methodRetainedMismatches: Number(row.method_retained_mismatches),
      sourceRetainedMismatches: Number(row.source_retained_mismatches),
    };
    const discrepancies = counts.availableMismatches + counts.methodRetainedMismatches + counts.sourceRetainedMismatches;
    const operations = await db.execute(sql`SELECT operation_type, COUNT(*)::int AS count,
      COALESCE(SUM(amount), 0)::numeric(18,2) AS amount
      FROM financial_operations GROUP BY operation_type ORDER BY operation_type`);
    return res.json({
      status: discrepancies === 0 ? "balanced" : "discrepancies_found",
      readOnly: true,
      checkedAt: new Date().toISOString(),
      ...counts,
      totals: {
        available: Number(row.total_available),
        methodAvailable: Number(row.total_method_available),
        retained: Number(row.total_retained),
        methodRetained: Number(row.total_method_retained),
        expectedRetained: Number(row.expected_retained),
      },
      financialOperations: operations.rows,
      note: "Este informe detecta diferencias; no modifica saldos ni sustituye una conciliación con el proveedor de pagos.",
    });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});


/** El umbral es global y solo el superadministrador puede modificarlo. Cero desactiva la segunda aprobación automática. */
router.get("/withdrawal-approval-settings", requireSuperAdmin, async (req, res) => {
  try {
    const [setting] = await db.select({ value: settingsTable.value }).from(settingsTable)
      .where(sql`key = 'withdrawal_second_approval_threshold'`).limit(1);
    const value = setting ? Number(setting.value) : Number(process.env.WITHDRAWAL_SECOND_APPROVAL_THRESHOLD ?? 0);
    return res.json({ secondApprovalThreshold: Number.isFinite(value) && value > 0 ? value : 0, currency: "CUP" });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "No se pudo consultar el umbral de segunda aprobación" });
  }
});

router.put("/withdrawal-approval-settings", requireSuperAdmin, async (req, res) => {
  try {
    const threshold = Number(req.body?.secondApprovalThreshold);
    if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1000000000) {
      return res.status(400).json({ error: "El umbral debe ser un importe CUP válido, igual o mayor que cero" });
    }
    const key = "withdrawal_second_approval_threshold";
    const value = threshold.toFixed(2);
    // Same transaction-scoped lock used by withdrawal reviews.
    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(731942, 12003)`);
      const [existing] = await tx.select({ key: settingsTable.key }).from(settingsTable).where(sql`key = ${key}`).limit(1);
      if (existing) await tx.update(settingsTable).set({ value, updatedAt: new Date() }).where(sql`key = ${key}`);
      else await tx.insert(settingsTable).values({ key, value });
      await tx.insert(auditLogTable).values({
        action: "update_withdrawal_approval_threshold", entityType: "platform_setting",
        performedBy: req.userId!, details: JSON.stringify({ secondApprovalThreshold: value, currency: "CUP" }),
      });
    });
    await logAudit({ action: "update_withdrawal_second_approval_threshold", entityType: "settings", performedBy: req.userId!, details: `Umbral de segunda aprobación actualizado a ${value} CUP` });
    return res.json({ secondApprovalThreshold: threshold, currency: "CUP" });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "No se pudo actualizar el umbral de segunda aprobación" });
  }
});

export default router;
