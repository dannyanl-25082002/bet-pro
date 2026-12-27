import { Router } from "express";
import { db, betsTable, betSelectionsTable, betFundingAllocationsTable, userPaymentBalancesTable, usersTable, oddsTable, marketsTable, eventsTable, transactionsTable } from "@workspace/db";
import { and, eq, sql } from "drizzle-orm";
import { requireAuth } from "../middlewares/auth.middleware";
import { recordFinancialOperation } from "../lib/financial-operations";
import { createNotification } from "../lib/notifications";
import { calculateCashoutOffer } from "../lib/cashout-math";
import { fingerprintFinancialRequest, parseIdempotencyKey, IDEMPOTENCY_KEY_REQUIRED } from "../lib/financial-request-idempotency";
import { createRateLimiter } from "../lib/rate-limit";

const router = Router();
const roundMoney = (value: number) => Math.max(0, Math.round((value + Number.EPSILON) * 100) / 100);
const configuredMargin = Number.parseInt(process.env.CASHOUT_MARGIN_BPS ?? "800", 10);
const CASHOUT_MARGIN_BPS = Number.isFinite(configuredMargin) ? Math.min(3000, Math.max(0, configuredMargin)) : 800;
const QUOTE_TTL_SECONDS = 15;
const quoteRateLimiter = createRateLimiter();



async function eligibleBet(userId: number, betId: number) {
  const [bet] = await db.select().from(betsTable)
    .where(and(eq(betsTable.id, betId), eq(betsTable.userId, userId), eq(betsTable.status, "pending"))).limit(1);
  if (!bet) return null;
  const allSelections = await db.select().from(betSelectionsTable)
    .where(eq(betSelectionsTable.betId, bet.id));
  const selections = allSelections.filter(selection => selection.status === "pending");
  if (selections.length === 0 || allSelections.some(selection => selection.status === "lost")) return null;
  const originalOdds = allSelections.map(selection => Number(selection.oddsValue));
  const settledWinningOdds = allSelections.filter(selection => selection.status === "won").map(selection => Number(selection.oddsValue));
  const odds: number[] = [];
  for (const selection of selections) {
    const [odd] = await db.select().from(oddsTable).where(and(eq(oddsTable.id, selection.oddsId), eq(oddsTable.isActive, true))).limit(1);
    const [market] = await db.select().from(marketsTable).where(and(eq(marketsTable.id, selection.marketId), eq(marketsTable.isActive, true), eq(marketsTable.isLocked, false))).limit(1);
    const [event] = await db.select().from(eventsTable).where(eq(eventsTable.id, selection.eventId)).limit(1);
    if (!odd || !market || !event || !["upcoming", "live"].includes(event.status)) return null;
    if (event.status === "upcoming" && event.startTime.getTime() <= Date.now()) return null;
    odds.push(Number(odd.value));
  }
  const offer = calculateCashoutOffer(Number(bet.potentialWin), originalOdds, settledWinningOdds, odds, CASHOUT_MARGIN_BPS);
  return offer > 0 ? { bet, offer, odds } : null;
}

// POST /api/bets/:id/cashout/quote — cotización de corta duración, sin mover fondos.
router.post("/:id/cashout/quote", requireAuth, async (req, res) => {
  const betId = Number(req.params.id);
  if (!Number.isSafeInteger(betId) || betId <= 0) return res.status(400).json({ error: "Apuesta no válida" });
  try {
    const rate = await quoteRateLimiter.hit(`cashout-quote:${req.userId}`, 20, 60_000);
    if (rate.limited) {
      res.setHeader("Retry-After", String(rate.retryAfterSec));
      return res.status(429).json({ error: "Demasiadas cotizaciones de Cash Out. Inténtalo más tarde.", code: "CASHOUT_RATE_LIMITED", retryAfterSeconds: rate.retryAfterSec });
    }
    const eligible = await eligibleBet(req.userId!, betId);
    if (!eligible) return res.status(409).json({ error: "Esta apuesta no admite Cash Out en este momento", code: "CASHOUT_UNAVAILABLE" });
    const result = await db.execute(sql`INSERT INTO cashout_quotes (bet_id, user_id, offered_amount, expires_at)
      VALUES (${betId}, ${req.userId}, ${eligible.offer.toFixed(2)}, NOW() + make_interval(secs => ${QUOTE_TTL_SECONDS}))
      RETURNING id, offered_amount, expires_at`);
    const quote = result.rows[0] as { id: number; offered_amount: string; expires_at: Date };
    return res.status(201).json({ quoteId: quote.id, amount: Number(quote.offered_amount), expiresAt: quote.expires_at, expiresInSeconds: QUOTE_TTL_SECONDS });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "No se pudo calcular el Cash Out" });
  }
});

// POST /api/bets/:id/cashout — consume una cotización una sola vez y liquida la apuesta atómicamente.
router.post("/:id/cashout", requireAuth, async (req, res) => {
  const betId = Number(req.params.id);
  const quoteId = Number(req.body?.quoteId);
  const clientKey = parseIdempotencyKey(req.get("Idempotency-Key"));
  if (!Number.isSafeInteger(betId) || betId <= 0 || !Number.isSafeInteger(quoteId) || quoteId <= 0) {
    return res.status(400).json({ error: "Apuesta o cotización no válida" });
  }
  if (!clientKey) return res.status(400).json({ error: IDEMPOTENCY_KEY_REQUIRED });
  const idempotencyKey = `cashout:${req.userId}:${clientKey}`;
  const requestFingerprint = fingerprintFinancialRequest({ betId, quoteId });
  try {
    const result = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM users WHERE id = ${req.userId} FOR UPDATE`);
      const replay = await tx.execute(sql`SELECT request_type, fingerprint, resource_id FROM financial_request_idempotency
        WHERE idempotency_key = ${idempotencyKey} AND user_id = ${req.userId}`);
      if (replay.rows.length) {
        const replayRow = replay.rows[0] as { request_type: string; fingerprint: string; resource_id: number | string };
        if (replayRow.request_type !== "cashout" || replayRow.fingerprint !== requestFingerprint) throw new Error("CASHOUT_IDEMPOTENCY_REUSED");
        const existingId = Number(replayRow.resource_id);
        const [existing] = await tx.select().from(betsTable).where(and(eq(betsTable.id, existingId), eq(betsTable.userId, req.userId!))).limit(1);
        if (existing) return { bet: existing, replayed: true };
        throw new Error("CASHOUT_IDEMPOTENCY_RESOURCE_MISSING");
      }
      const quoteRows = await tx.execute(sql`SELECT id, bet_id, user_id, offered_amount, expires_at, consumed_at
        FROM cashout_quotes WHERE id = ${quoteId} AND bet_id = ${betId} AND user_id = ${req.userId} FOR UPDATE`);
      const quote = quoteRows.rows[0] as { id: number; bet_id: number; offered_amount: string; expires_at: Date; consumed_at: Date | null } | undefined;
      if (!quote || quote.consumed_at || new Date(quote.expires_at).getTime() <= Date.now()) throw new Error("CASHOUT_QUOTE_EXPIRED");
      const [bet] = await tx.select().from(betsTable)
        .where(and(eq(betsTable.id, betId), eq(betsTable.userId, req.userId!), eq(betsTable.status, "pending"))).limit(1);
      if (!bet) throw new Error("CASHOUT_BET_NOT_PENDING");
      const allSelections = await tx.select().from(betSelectionsTable)
        .where(eq(betSelectionsTable.betId, betId));
      const selections = allSelections.filter(selection => selection.status === "pending");
      if (!selections.length || allSelections.some(selection => selection.status === "lost")) throw new Error("CASHOUT_BET_NOT_PENDING");
      const originalOdds = allSelections.map(selection => Number(selection.oddsValue));
      const settledWinningOdds = allSelections.filter(selection => selection.status === "won").map(selection => Number(selection.oddsValue));
      const currentOdds: number[] = [];
      for (const selection of selections) {
        const [odd] = await tx.select().from(oddsTable).where(and(eq(oddsTable.id, selection.oddsId), eq(oddsTable.isActive, true))).limit(1);
        const [market] = await tx.select().from(marketsTable).where(and(eq(marketsTable.id, selection.marketId), eq(marketsTable.isActive, true), eq(marketsTable.isLocked, false))).limit(1);
        const [event] = await tx.select().from(eventsTable).where(eq(eventsTable.id, selection.eventId)).limit(1);
        if (!odd || !market || !event || !["upcoming", "live"].includes(event.status)
          || (event.status === "upcoming" && event.startTime.getTime() <= Date.now())) throw new Error("CASHOUT_MARKET_CLOSED");
        currentOdds.push(Number(odd.value));
      }
      const recalculated = calculateCashoutOffer(Number(bet.potentialWin), originalOdds, settledWinningOdds, currentOdds, CASHOUT_MARGIN_BPS);
      const quoted = Number(quote.offered_amount);
      if (Math.abs(recalculated - quoted) > 0.01) throw new Error("CASHOUT_QUOTE_CHANGED");
      const [claimed] = await tx.update(betsTable).set({
        status: "cashed_out", actualWin: quoted.toFixed(2), settledAt: new Date(),
        adminNotes: "Cash Out aceptado por el usuario",
      }).where(and(eq(betsTable.id, betId), eq(betsTable.userId, req.userId!), eq(betsTable.status, "pending"))).returning();
      if (!claimed) throw new Error("CASHOUT_BET_NOT_PENDING");
      await tx.update(betSelectionsTable).set({ status: "cancelled" })
        .where(and(eq(betSelectionsTable.betId, betId), eq(betSelectionsTable.status, "pending")));
      const allocations = await tx.select().from(betFundingAllocationsTable)
        .where(and(eq(betFundingAllocationsTable.betId, betId), eq(betFundingAllocationsTable.userId, req.userId!)));
      if (!allocations.length) throw new Error("CASHOUT_FUNDING_MISSING");
      let distributed = 0;
      for (let index = 0; index < allocations.length; index++) {
        const allocation = allocations[index];
        const amount = index === allocations.length - 1
          ? roundMoney(quoted - distributed)
          : roundMoney(quoted * Number(allocation.amount) / Number(bet.amount));
        distributed = roundMoney(distributed + amount);
        const update = await tx.execute(sql`UPDATE user_payment_balances
          SET available_balance = available_balance + ${amount.toFixed(2)},
              retained_balance = retained_balance - ${allocation.amount}, updated_at = NOW()
          WHERE user_id = ${req.userId} AND method = ${allocation.method}
            AND retained_balance >= ${allocation.amount}
          RETURNING id`);
        if (!update.rows.length) throw new Error("CASHOUT_BALANCE_INCONSISTENT");
      }
      const userUpdate = await tx.execute(sql`UPDATE users SET balance = balance + ${quoted.toFixed(2)},
        retained_balance = retained_balance - ${bet.amount}
        WHERE id = ${req.userId} AND retained_balance >= ${bet.amount} RETURNING id`);
      if (!userUpdate.rows.length) throw new Error("CASHOUT_USER_BALANCE_INCONSISTENT");
      await tx.insert(transactionsTable).values({
        userId: req.userId!, type: "adjustment", amount: quoted.toFixed(2),
        description: `Cash Out apuesta #${betId}`,
      });
      await recordFinancialOperation(tx, {
        idempotencyKey: `bet-cashout:${betId}`, operationType: "bet_cashout",
        userId: req.userId!, referenceType: "bet", referenceId: betId,
        amount: quoted.toFixed(2), metadata: { quoteId, marginBps: CASHOUT_MARGIN_BPS },
      });
      await tx.execute(sql`UPDATE cashout_quotes SET consumed_at = NOW() WHERE id = ${quoteId} AND consumed_at IS NULL`);
      await tx.execute(sql`INSERT INTO financial_request_idempotency
        (idempotency_key, user_id, request_type, fingerprint, resource_id)
        VALUES (${idempotencyKey}, ${req.userId}, 'cashout', ${requestFingerprint}, ${betId})`);
      return { bet: claimed, replayed: false };
    });
    if (!result.replayed) await createNotification({ userId: req.userId!, type: "bet", title: "Cash Out realizado", message: `Has cerrado la apuesta #${betId} por $${Number(result.bet.actualWin).toFixed(2)}.` });
    return res.json({ ...result.bet, amount: Number(result.bet.amount), potentialWin: Number(result.bet.potentialWin), actualWin: Number(result.bet.actualWin), replayed: result.replayed });
  } catch (err) {
    req.log.error(err);
    const message = err instanceof Error ? err.message : "";
    const conflictMessages: Record<string, string> = {
      CASHOUT_QUOTE_EXPIRED: "La cotización expiró. Solicita una nueva.",
      CASHOUT_BET_NOT_PENDING: "La apuesta ya no está pendiente.",
      CASHOUT_MARKET_CLOSED: "El mercado dejó de admitir Cash Out.",
      CASHOUT_QUOTE_CHANGED: "El importe cambió. Solicita una nueva cotización.",
      CASHOUT_IDEMPOTENCY_RESOURCE_MISSING: "No se encontró la operación asociada a la clave de idempotencia.",
    };
    if (conflictMessages[message]) return res.status(409).json({ error: conflictMessages[message], code: message });
    if (message === "CASHOUT_IDEMPOTENCY_REUSED") return res.status(409).json({ error: "La clave de idempotencia ya se usó para otra solicitud", code: message });
    if (message.startsWith("CASHOUT_")) return res.status(409).json({ error: "No se pudo completar el Cash Out por una inconsistencia de saldo.", code: message });
    return res.status(500).json({ error: "No se pudo completar el Cash Out" });
  }
});

export default router;
