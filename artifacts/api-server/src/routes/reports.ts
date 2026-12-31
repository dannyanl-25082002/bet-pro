import { Router } from "express";
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { requirePermission } from "../middlewares/auth.middleware";
import { financeBuckets, isPeriod, periodRange } from "../lib/report-periods";

const router = Router();

const num = (value: unknown) => Number(value ?? 0);
const money = (value: unknown) => Math.round(num(value) * 100) / 100;
// Las fechas se pasan como texto ISO y se convierten a timestamp: la columna es "timestamp" sin zona (UTC).
const ts = (date: Date) => sql`${date.toISOString()}::timestamp`;

// GET /api/reports/summary
router.get("/summary", requirePermission("reports.view"), async (req, res) => {
  try {
    const { period = "daily", date } = req.query;
    if (!isPeriod(period)) return res.status(400).json({ error: "period debe ser daily, monthly o yearly" });
    const targetDate = date ? new Date(date as string) : new Date();
    if (Number.isNaN(targetDate.getTime())) return res.status(400).json({ error: "La fecha no es válida" });
    const { start, end, label } = periodRange(period, targetDate);

    const result = await db.execute(sql`SELECT
      (SELECT COALESCE(SUM(amount), 0) FROM deposits WHERE status = 'approved' AND created_at >= ${ts(start)} AND created_at < ${ts(end)}) AS total_deposits,
      (SELECT COALESCE(SUM(amount), 0) FROM withdrawals WHERE status = 'completed' AND created_at >= ${ts(start)} AND created_at < ${ts(end)}) AS total_withdrawals,
      (SELECT count(*)::int FROM bets WHERE created_at >= ${ts(start)} AND created_at < ${ts(end)}) AS total_bets,
      (SELECT COALESCE(SUM(amount), 0) FROM bets WHERE status <> 'cancelled' AND created_at >= ${ts(start)} AND created_at < ${ts(end)}) AS total_bet_amount,
      (SELECT COALESCE(SUM(amount), 0) FROM bets WHERE status IN ('won', 'lost', 'cashed_out') AND settled_at >= ${ts(start)} AND settled_at < ${ts(end)}) AS total_settled_stake,
      (SELECT COALESCE(SUM(actual_win), 0) FROM bets WHERE status = 'won' AND settled_at >= ${ts(start)} AND settled_at < ${ts(end)}) AS total_won_paid,
      (SELECT COALESCE(SUM(actual_win), 0) FROM bets WHERE status = 'cashed_out' AND settled_at >= ${ts(start)} AND settled_at < ${ts(end)}) AS total_cashout_amount,
      (SELECT count(*)::int FROM users WHERE created_at >= ${ts(start)} AND created_at < ${ts(end)}) AS new_users`);
    const row = result.rows[0] as Record<string, unknown>;
    const totalBetAmount = money(row.total_bet_amount);
    const totalSettledStake = money(row.total_settled_stake);
    const totalWonPaid = money(row.total_won_paid);
    const totalCashoutAmount = money(row.total_cashout_amount);
    const totalWinPaid = money(totalWonPaid + totalCashoutAmount);

    return res.json({
      period, date: label,
      totalDeposits: money(row.total_deposits), totalWithdrawals: money(row.total_withdrawals),
      totalBets: num(row.total_bets), totalBetAmount,
      totalSettledStake, totalWonPaid, totalCashoutAmount, totalWinPaid,
      // El resultado se calcula con apuestas resueltas dentro del periodo, no con apuestas creadas en él.
      platformProfit: money(totalSettledStake - totalWinPaid),
      newUsers: num(row.new_users),
    });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// GET /api/reports/users
// "Activos" = usuarios que apostaron en el periodo (antes se contaban los registrados en el periodo).
router.get("/users", requirePermission("reports.view"), async (req, res) => {
  try {
    const now = new Date();
    const today = periodRange("daily", now).start;
    const week = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const month = periodRange("monthly", now).start;

    const result = await db.execute(sql`SELECT
      (SELECT count(*)::int FROM users) AS total_registered,
      (SELECT count(*)::int FROM users WHERE status = 'blocked') AS blocked,
      (SELECT count(DISTINCT user_id)::int FROM bets WHERE created_at >= ${ts(today)}) AS active_today,
      (SELECT count(DISTINCT user_id)::int FROM bets WHERE created_at >= ${ts(week)}) AS active_week,
      (SELECT count(DISTINCT user_id)::int FROM bets WHERE created_at >= ${ts(month)}) AS active_month`);
    const row = result.rows[0] as Record<string, unknown>;

    return res.json({
      totalRegistered: num(row.total_registered),
      activeToday: num(row.active_today),
      activeThisWeek: num(row.active_week),
      activeThisMonth: num(row.active_month),
      blocked: num(row.blocked),
    });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// GET /api/reports/finances: el volumen se agrupa por creación y el resultado por liquidación.
router.get("/finances", requirePermission("reports.view"), async (req, res) => {
  try {
    const { period = "monthly" } = req.query;
    const effective = period === "daily" || period === "yearly" ? period : "monthly";
    const { unit, format, from, labels } = financeBuckets(effective, new Date());
    const bucket = (column: string) => sql`to_char(date_trunc(${sql.raw(`'${unit}'`)}, ${sql.raw(column)}), ${format})`;

    const [deposits, withdrawals, bets, payouts] = await Promise.all([
      db.execute(sql`SELECT ${bucket("created_at")} AS label, COALESCE(SUM(amount), 0) AS total FROM deposits
        WHERE status = 'approved' AND created_at >= ${ts(from)} GROUP BY 1`),
      db.execute(sql`SELECT ${bucket("created_at")} AS label, COALESCE(SUM(amount), 0) AS total FROM withdrawals
        WHERE status = 'completed' AND created_at >= ${ts(from)} GROUP BY 1`),
      db.execute(sql`SELECT ${bucket("created_at")} AS label,
          COALESCE(SUM(amount) FILTER (WHERE status <> 'cancelled'), 0) AS bet_total
        FROM bets WHERE created_at >= ${ts(from)} GROUP BY 1`),
      db.execute(sql`SELECT ${bucket("settled_at")} AS label,
          COALESCE(SUM(amount) FILTER (WHERE status IN ('won', 'lost', 'cashed_out')), 0) AS settled_stake,
          COALESCE(SUM(actual_win) FILTER (WHERE status = 'won'), 0) AS won_total,
          COALESCE(SUM(actual_win) FILTER (WHERE status = 'cashed_out'), 0) AS cashout_total
        FROM bets WHERE settled_at IS NOT NULL AND settled_at >= ${ts(from)} GROUP BY 1`),
    ]);
    const index = (rows: unknown[]) => new Map((rows as Array<Record<string, unknown>>).map(row => [String(row.label), row]));
    const depositsByLabel = index(deposits.rows);
    const withdrawalsByLabel = index(withdrawals.rows);
    const betsByLabel = index(bets.rows);
    const payoutsByLabel = index(payouts.rows);

    return res.json(labels.map(label => {
      const betTotal = num(betsByLabel.get(label)?.bet_total);
      const settledStake = num(payoutsByLabel.get(label)?.settled_stake);
      const wonTotal = num(payoutsByLabel.get(label)?.won_total);
      const cashoutTotal = num(payoutsByLabel.get(label)?.cashout_total);
      return {
        label,
        deposits: money(depositsByLabel.get(label)?.total),
        withdrawals: money(withdrawalsByLabel.get(label)?.total),
        bets: money(betTotal),
        settledBets: money(settledStake),
        wonPayouts: money(wonTotal),
        cashouts: money(cashoutTotal),
        profit: money(settledStake - wonTotal - cashoutTotal),
      };
    }));
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

export default router;
