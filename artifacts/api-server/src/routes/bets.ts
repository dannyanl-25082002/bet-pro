import { Router } from "express";
import { randomBytes } from "node:crypto";
import { db, betsTable, betSelectionsTable, betFundingAllocationsTable, userPaymentBalancesTable, usersTable, oddsTable, marketsTable, eventsTable, teamsTable, transactionsTable, settingsTable } from "@workspace/db";
import { eq, and, desc, sql, inArray, gte } from "drizzle-orm";
import { requireAuth, requireAdmin } from "../middlewares/auth.middleware";
import { createNotification } from "../lib/notifications";
import { getPaymentBalances, PAYMENT_METHODS, type PaymentMethod } from "../lib/funds";
import { isEventBettable } from "../lib/settlement";
import { combineOdds, payoutFor } from "../lib/money";
import { parseBettingSettings, parseStake, detectOddsChanges, exceedsExposure } from "../lib/bet-rules";
import { validateIdParam } from "../lib/input";
import { recordFinancialOperation } from "../lib/financial-operations";
import { fingerprintFinancialRequest, parseIdempotencyKey, IDEMPOTENCY_KEY_REQUIRED } from "../lib/financial-request-idempotency";
import { calculateWinRate } from "../lib/bet-statistics";
import { getSameEventConflict } from "../lib/bet-combination";

const router = Router();
router.param("id", validateIdParam);
const MAX_SELECTIONS = 20;

/** Total apostado por el usuario desde una fecha (en SQL, no cargando todas sus apuestas). */
async function stakedSince(userId: number, since: Date): Promise<number> {
  const [row] = await db.select({ total: sql<string>`COALESCE(SUM(${betsTable.amount}), 0)` }).from(betsTable)
    .where(and(eq(betsTable.userId, userId), gte(betsTable.createdAt, since)));
  return Number(row?.total ?? 0);
}

function formatBet(bet: typeof betsTable.$inferSelect) {
  return {
    ...bet,
    amount: parseFloat(bet.amount),
    potentialWin: parseFloat(bet.potentialWin),
    totalOdds: parseFloat(bet.totalOdds),
    actualWin: bet.actualWin ? parseFloat(bet.actualWin) : null,
  };
}

// GET /api/bets
router.get("/", requireAuth, async (req, res) => {
  try {
    const { status } = req.query;
    const pageNum = Math.max(1, parseInt(req.query.page as string) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(req.query.limit as string) || 20));
    const filters = [eq(betsTable.userId, req.userId!)];
    if (typeof status === "string" && status) {
      if (!["pending", "won", "lost", "cancelled", "cashed_out"].includes(status)) return res.status(400).json({ error: "Estado no válido" });
      filters.push(eq(betsTable.status, status as typeof betsTable.$inferSelect.status));
    }
    const where = and(...filters);
    const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(betsTable).where(where);
    const rows = await db.select().from(betsTable).where(where)
      .orderBy(desc(betsTable.createdAt)).limit(limitNum).offset((pageNum - 1) * limitNum);
    const selections = rows.length
      ? await db.select().from(betSelectionsTable).where(inArray(betSelectionsTable.betId, rows.map((bet) => bet.id)))
      : [];
    const selectionsByBet = new Map<number, typeof selections>();
    for (const selection of selections) {
      const current = selectionsByBet.get(selection.betId) ?? [];
      current.push(selection);
      selectionsByBet.set(selection.betId, current);
    }
    const data = rows.map((bet) => ({
      ...formatBet(bet),
      selections: selectionsByBet.get(bet.id) ?? [],
    }));
    return res.json({ data, total: count, page: pageNum, limit: limitNum });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// GET /api/bets/stats — agregación en PostgreSQL, acotable por fechas.
router.get("/stats", requireAuth, async (req, res) => {
  try {
    const from = typeof req.query.from === "string" ? new Date(req.query.from) : null;
    const to = typeof req.query.to === "string" ? new Date(req.query.to) : null;
    if ((from && Number.isNaN(from.getTime())) || (to && Number.isNaN(to.getTime())) || (from && to && from >= to)) return res.status(400).json({ error: "Rango de fechas no válido" });
    const fromValue = from?.toISOString() ?? null;
    const toValue = to?.toISOString() ?? null;
    const result = await db.execute(sql`SELECT count(*)::int AS total_bets,
      count(*) FILTER (WHERE status = 'won')::int AS total_won,
      count(*) FILTER (WHERE status = 'lost')::int AS total_lost,
      count(*) FILTER (WHERE status = 'pending')::int AS total_pending,
      count(*) FILTER (WHERE status = 'cashed_out')::int AS total_cashed_out,
      count(*) FILTER (WHERE status IN ('won', 'lost'))::int AS total_decided,
      COALESCE(SUM(amount) FILTER (WHERE status <> 'cancelled'), 0) AS total_amount_bet,
      COALESCE(SUM(actual_win) FILTER (WHERE status = 'won'), 0) AS total_amount_won,
      COALESCE(SUM(actual_win) FILTER (WHERE status = 'cashed_out'), 0) AS total_cashout_amount
      FROM bets WHERE user_id = ${req.userId}
      AND (${fromValue}::timestamp IS NULL OR created_at >= ${fromValue}::timestamp)
      AND (${toValue}::timestamp IS NULL OR created_at < ${toValue}::timestamp)`);
    const row = result.rows[0] as Record<string, unknown>;
    const totalBets = Number(row.total_bets ?? 0), totalWon = Number(row.total_won ?? 0);
    const totalLost = Number(row.total_lost ?? 0), totalDecided = Number(row.total_decided ?? 0);
    const money = (value: unknown) => Math.round(Number(value ?? 0) * 100) / 100;
    return res.json({ totalBets, totalWon, totalLost, totalPending: Number(row.total_pending ?? 0),
      totalCashedOut: Number(row.total_cashed_out ?? 0), totalDecided, totalAmountBet: money(row.total_amount_bet),
      totalAmountWon: money(row.total_amount_won), totalCashoutAmount: money(row.total_cashout_amount),
      winRate: calculateWinRate(totalWon, totalLost), from: fromValue, to: toValue });
  } catch (err) { req.log.error(err); return res.status(500).json({ error: "Error interno" }); }
});

// POST /api/bets
router.post("/", requireAuth, async (req, res) => {
  try {
    const { type, amount, selections } = req.body;
    const combinationMode = req.body?.combinationMode === "same_event" ? "same_event" : "standard";
    const promotionCode = typeof req.body?.promotionCode === "string" ? req.body.promotionCode.trim().toUpperCase() : "";
    if (promotionCode && !/^[A-Z0-9_-]{3,32}$/.test(promotionCode)) return res.status(400).json({ error: "Código promocional no válido" });
    if (!type || !amount || !selections?.length) {
      return res.status(400).json({ error: "Tipo, monto y selecciones son requeridos" });
    }

    const [user] = await db.select().from(usersTable).where(eq(usersTable.id, req.userId!)).limit(1);
    if (!user) return res.status(404).json({ error: "Usuario no encontrado" });
    const ageVerificationRequired = process.env.REQUIRE_AGE_VERIFICATION === "true"
      || (process.env.NODE_ENV === "production" && process.env.REQUIRE_AGE_VERIFICATION !== "false");
    if (ageVerificationRequired) {
      const ageCheck = await db.execute(sql`SELECT age_verified_at FROM users WHERE id = ${req.userId} LIMIT 1`);
      if (!(ageCheck.rows[0] as { age_verified_at?: Date | null } | undefined)?.age_verified_at) {
        return res.status(403).json({ error: "Tu edad aún no ha sido verificada. Contacta con soporte.", code: "AGE_VERIFICATION_REQUIRED" });
      }
    }
    const stakeAmount = parseStake(amount);
    if (stakeAmount === null) return res.status(400).json({ error: "El monto de la apuesta no es válido (máximo 2 decimales)" });
    const [settings] = await db.select().from(settingsTable).where(eq(settingsTable.key, "betting_settings")).limit(1);
    const limits = parseBettingSettings(settings?.value);

    // Validación de selecciones: el servidor decide el evento a partir de la cuota, nunca el cliente.
    if (type !== "single" && type !== "combined") return res.status(400).json({ error: "Tipo de apuesta no válido" });
    if (!Array.isArray(selections) || selections.length > MAX_SELECTIONS) return res.status(400).json({ error: `Máximo ${MAX_SELECTIONS} selecciones por apuesta` });
    if (type === "single" && selections.length !== 1) return res.status(400).json({ error: "Una apuesta simple lleva exactamente una selección" });
    if (type === "combined" && selections.length < 2) return res.status(400).json({ error: "Una apuesta combinada necesita al menos dos selecciones" });
    const oddsIds = selections.map((sel: { oddsId?: unknown }) => Number(sel?.oddsId));
    if (oddsIds.some(id => !Number.isInteger(id) || id <= 0)) return res.status(400).json({ error: "Selección no válida" });
    if (new Set(oddsIds).size !== oddsIds.length) return res.status(400).json({ error: "Hay selecciones repetidas" });

    const clientKey = parseIdempotencyKey(req.get("Idempotency-Key"));
    if (!clientKey) return res.status(400).json({ error: IDEMPOTENCY_KEY_REQUIRED });
    const requestFingerprint = fingerprintFinancialRequest({
      type,
      combinationMode,
      amount: stakeAmount.toFixed(2),
      promotionCode: promotionCode || null,
      selections: selections.map((sel: { oddsId?: unknown; oddsValue?: unknown }) => ({
        oddsId: Number(sel.oddsId),
        oddsValue: sel.oddsValue === undefined || sel.oddsValue === null ? null : Number(sel.oddsValue),
      })),
    });
    const requestKey = ["bet", req.userId, clientKey].join(":");

    // Check the key before mutable odds/event validation so a retry returns the original result.
    const previousBet = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM users WHERE id = ${req.userId} FOR UPDATE`);
      const prior = await tx.execute(sql`SELECT request_type, fingerprint, resource_id
        FROM financial_request_idempotency WHERE idempotency_key = ${requestKey} LIMIT 1`);
      if (prior.rows.length === 0) return null;
      const row = prior.rows[0] as { request_type: string; fingerprint: string; resource_id: number | string };
      if (row.request_type !== "bet" || row.fingerprint !== requestFingerprint) throw new Error("IDEMPOTENCY_KEY_REUSED");
      const [existing] = await tx.select().from(betsTable).where(and(eq(betsTable.id, Number(row.resource_id)), eq(betsTable.userId, req.userId!))).limit(1);
      if (!existing) throw new Error("IDEMPOTENCY_RESOURCE_MISSING");
      return existing;
    });
    if (previousBet) return res.status(200).json(formatBet(previousBet));
    if (user.selfExcludedUntil && user.selfExcludedUntil > new Date()) return res.status(403).json({ error: `Tu cuenta está autoexcluida hasta ${user.selfExcludedUntil.toLocaleDateString("es-CU")}` });
    if (stakeAmount < Number(limits.minStake)) return res.status(400).json({ error: `La apuesta mínima es ${Number(limits.minStake).toFixed(2)}` });
    if (stakeAmount > Number(limits.maxStake)) return res.status(400).json({ error: `La apuesta máxima es ${Number(limits.maxStake).toFixed(2)}` });

    const startOfDay = new Date(); startOfDay.setHours(0, 0, 0, 0);
    const startOfWeek = new Date(startOfDay); startOfWeek.setDate(startOfDay.getDate() - startOfDay.getDay());
    const startOfMonth = new Date(startOfDay.getFullYear(), startOfDay.getMonth(), 1);
    const totalSince = async (date: Date) => stakedSince(req.userId!, date);
    if (user.dailyBetLimit && await totalSince(startOfDay) + stakeAmount > Number(user.dailyBetLimit)) return res.status(400).json({ error: `Has alcanzado tu límite diario de apuestas (${Number(user.dailyBetLimit).toFixed(2)})` });
    if (user.weeklyBetLimit && await totalSince(startOfWeek) + stakeAmount > Number(user.weeklyBetLimit)) return res.status(400).json({ error: `Has alcanzado tu límite semanal de apuestas (${Number(user.weeklyBetLimit).toFixed(2)})` });
    if (user.monthlyBetLimit && await totalSince(startOfMonth) + stakeAmount > Number(user.monthlyBetLimit)) return res.status(400).json({ error: `Has alcanzado tu límite mensual de apuestas (${Number(user.monthlyBetLimit).toFixed(2)})` });
    if (parseFloat(user.balance) < stakeAmount) return res.status(400).json({ error: "Saldo insuficiente" });

    // Calculate total odds
    const legOdds: number[] = [];
    const enrichedSelections: Array<{
      eventId: number;
      marketId: number;
      oddsId: number;
      oddsValue: number;
      oddsLabel: string;
      marketName: string;
      eventName: string;
      marketType: string;
    }> = [];
    const seenEvents = new Set<number>();
    const currentOdds = new Map<number, number>();
    const now = new Date();
    for (const oddsId of oddsIds) {
      const [odd] = await db.select().from(oddsTable).where(eq(oddsTable.id, oddsId)).limit(1);
      if (!odd || !odd.isActive) return res.status(400).json({ error: `Cuota ${oddsId} no disponible` });
      const [market] = await db.select().from(marketsTable).where(eq(marketsTable.id, odd.marketId)).limit(1);
      if (!market || !market.isActive || market.isLocked) return res.status(400).json({ error: "Mercado bloqueado" });
      const [event] = await db.select().from(eventsTable).where(eq(eventsTable.id, market.eventId)).limit(1);
      if (!event) return res.status(400).json({ error: "Evento no disponible" });
      if (!isEventBettable(event.status, event.startTime, now)) return res.status(400).json({ error: "Uno de los eventos ya no admite apuestas" });
      if (seenEvents.has(event.id) && combinationMode !== "same_event") return res.status(400).json({ error: "No puedes combinar dos selecciones del mismo evento fuera de Crear combinada del partido" });
      seenEvents.add(event.id);
      const [homeTeam] = await db.select().from(teamsTable).where(eq(teamsTable.id, event.homeTeamId)).limit(1);
      const [awayTeam] = await db.select().from(teamsTable).where(eq(teamsTable.id, event.awayTeamId)).limit(1);
      legOdds.push(parseFloat(odd.value));
      currentOdds.set(odd.id, parseFloat(odd.value));
      enrichedSelections.push({
        eventId: event.id,
        marketId: market.id,
        oddsId: odd.id,
        oddsValue: parseFloat(odd.value),
        oddsLabel: odd.label,
        marketName: market.name,
        eventName: `${homeTeam?.name} vs ${awayTeam?.name}`,
        marketType: market.type,
      });
    }

    if (combinationMode === "same_event") {
      if (type !== "combined" || enrichedSelections.length < 2) return res.status(400).json({ error: "Crear combinada del partido necesita al menos dos selecciones" });
      const conflict = getSameEventConflict(enrichedSelections.map(selection => ({
        eventId: selection.eventId,
        marketType: selection.marketType,
        marketName: selection.marketName,
        label: selection.oddsLabel,
      })));
      if (conflict) return res.status(400).json({ error: conflict, code: "SAME_EVENT_CONFLICT" });
    }

    // Confirmación de cuotas: el cliente envía la cuota que vio; si cambió y el operador no acepta cambios, se rechaza.
    const oddsChanges = detectOddsChanges(
      selections.map((sel: { oddsId?: unknown; oddsValue?: unknown }) => ({ oddsId: Number(sel.oddsId), expected: sel.oddsValue })),
      currentOdds,
    );
    if (oddsChanges.length > 0 && !limits.acceptOddsChanges) {
      return res.status(409).json({ error: "Las cuotas cambiaron. Revisa tu cupón y confirma de nuevo.", code: "ODDS_CHANGED", changes: oddsChanges });
    }

    // Cuota total y ganancia con aritmética exacta en centavos: lo mostrado, lo guardado y lo pagado coinciden.
    const totalOdds = combineOdds(legOdds);
    const basePotentialWin = payoutFor(stakeAmount, totalOdds);
    let finalPotentialWin = basePotentialWin;
    if (basePotentialWin > Number(limits.maxPayout)) return res.status(400).json({ error: `La ganancia máxima permitida es ${Number(limits.maxPayout).toFixed(2)}` });

    await getPaymentBalances(req.userId!);
    const betResult = await db.transaction(async (tx) => {
      // Serializa las apuestas de una misma cuenta para que los límites diarios/semanales/mensuales no se puedan superar por concurrencia.
      await tx.execute(sql`SELECT id FROM users WHERE id = ${req.userId} FOR UPDATE`);
      const prior = await tx.execute(sql`SELECT request_type, fingerprint, resource_id
        FROM financial_request_idempotency WHERE idempotency_key = ${requestKey} LIMIT 1`);
      if (prior.rows.length > 0) {
        const row = prior.rows[0] as { request_type: string; fingerprint: string; resource_id: number | string };
        if (row.request_type !== "bet" || row.fingerprint !== requestFingerprint) throw new Error("IDEMPOTENCY_KEY_REUSED");
        const [existing] = await tx.select().from(betsTable).where(and(eq(betsTable.id, Number(row.resource_id)), eq(betsTable.userId, req.userId!))).limit(1);
        if (!existing) throw new Error("IDEMPOTENCY_RESOURCE_MISSING");
        return { bet: existing, replayed: true };
      }
      let potentialWin = basePotentialWin;
      let promotion: { id: number; boost: number; pendingRedemptionId: number | null } | null = null;
      if (promotionCode) {
        const promoRows = await tx.execute(sql`SELECT id, odds_boost_percent, starts_at, ends_at, max_redemptions, max_per_user FROM promotions WHERE code = ${promotionCode} AND is_active = true FOR UPDATE`);
        const promo = promoRows.rows[0] as { id: number; odds_boost_percent: string; starts_at: Date; ends_at: Date; max_redemptions: number | null; max_per_user: number } | undefined;
        if (!promo || new Date(promo.starts_at).getTime() > Date.now() || new Date(promo.ends_at).getTime() <= Date.now()) throw new Error("PROMO_UNAVAILABLE");
        const usage = await tx.execute(sql`SELECT count(*)::int AS total, count(*) FILTER (WHERE user_id = ${req.userId})::int AS mine FROM promotion_redemptions WHERE promotion_id = ${promo.id}`);
        const usageRow = usage.rows[0] as { total: number; mine: number };
        const pendingClaim = await tx.execute(sql`SELECT id FROM promotion_redemptions WHERE promotion_id = ${promo.id} AND user_id = ${req.userId} AND bet_id IS NULL ORDER BY redeemed_at ASC LIMIT 1 FOR UPDATE`);
        if ((promo.max_redemptions !== null && usageRow.total >= promo.max_redemptions && !pendingClaim.rows.length) || (usageRow.mine >= promo.max_per_user && !pendingClaim.rows.length)) throw new Error("PROMO_LIMIT");
        promotion = { id: promo.id, boost: Number(promo.odds_boost_percent), pendingRedemptionId: pendingClaim.rows.length ? Number((pendingClaim.rows[0] as { id: number }).id) : null };
        potentialWin = Math.round(basePotentialWin * (1 + promotion.boost / 100) * 100) / 100;
        finalPotentialWin = potentialWin;
        if (potentialWin > Number(limits.maxPayout)) throw new Error("PROMO_MAX_PAYOUT");
      }
      const lockedUserBets = await tx.execute(sql`SELECT COALESCE(SUM(amount), 0) AS total FROM bets WHERE user_id = ${req.userId} AND created_at >= ${startOfDay}`);
      const lockedDayTotal = Number((lockedUserBets.rows[0] as { total: string }).total);
      if (user.dailyBetLimit && lockedDayTotal + stakeAmount > Number(user.dailyBetLimit)) throw new Error("DAILY_LIMIT");
      const lockedWeekBets = await tx.execute(sql`SELECT COALESCE(SUM(amount), 0) AS total FROM bets WHERE user_id = ${req.userId} AND created_at >= ${startOfWeek}`);
      if (user.weeklyBetLimit && Number((lockedWeekBets.rows[0] as { total: string }).total) + stakeAmount > Number(user.weeklyBetLimit)) throw new Error("WEEKLY_LIMIT");
      const lockedMonthBets = await tx.execute(sql`SELECT COALESCE(SUM(amount), 0) AS total FROM bets WHERE user_id = ${req.userId} AND created_at >= ${startOfMonth}`);
      if (user.monthlyBetLimit && Number((lockedMonthBets.rows[0] as { total: string }).total) + stakeAmount > Number(user.monthlyBetLimit)) throw new Error("MONTHLY_LIMIT");
      // Bloqueo compartido de los eventos: una liquidación concurrente espera a que termine esta apuesta
      // y, una vez suspendido el evento, las apuestas nuevas ya no pasan.
      const lockedEvents = await tx.select().from(eventsTable)
        .where(inArray(eventsTable.id, enrichedSelections.map(sel => sel.eventId)))
        .for("share");
      const checkTime = new Date();
      if (lockedEvents.length !== enrichedSelections.length || lockedEvents.some(event => !isEventBettable(event.status, event.startTime, checkTime))) {
        throw new Error("EVENT_CLOSED");
      }
      // Exposición por evento: se serializa por evento con un bloqueo y se suma la ganancia potencial pendiente.
      if (limits.maxEventExposure > 0) {
        for (const eventId of [...new Set(enrichedSelections.map(sel => sel.eventId))].sort((a, b) => a - b)) {
          await tx.execute(sql`SELECT pg_advisory_xact_lock(727274002, ${eventId})`);
          const exposure = await tx.execute(sql`SELECT COALESCE(SUM(b.potential_win), 0) AS total
            FROM bets b
            WHERE b.status = 'pending'
              AND EXISTS (SELECT 1 FROM bet_selections s WHERE s.bet_id = b.id AND s.event_id = ${eventId} AND s.status = 'pending')`);
          const current = Number((exposure.rows[0] as { total: string }).total);
          if (exceedsExposure(current, potentialWin, limits.maxEventExposure)) throw new Error("EXPOSURE_LIMIT");
        }
      }
      let remaining = Number(stakeAmount.toFixed(2));
      const allocations: Array<{ method: PaymentMethod; amount: number }> = [];
      const balances = (await tx.select().from(userPaymentBalancesTable)
        .where(eq(userPaymentBalancesTable.userId, req.userId!)))
        .sort((a, b) => PAYMENT_METHODS.indexOf(a.method) - PAYMENT_METHODS.indexOf(b.method));

      for (const balance of balances) {
        if (remaining <= 0) break;
        const portion = Math.min(Number(balance.availableBalance), remaining);
        if (portion <= 0) continue;
        const reserved = await tx.execute(sql`UPDATE user_payment_balances
          SET available_balance = available_balance - ${portion.toFixed(2)},
              retained_balance = retained_balance + ${portion.toFixed(2)},
              updated_at = NOW()
          WHERE id = ${balance.id} AND available_balance >= ${portion.toFixed(2)}
          RETURNING id`);
        if (reserved.rows.length === 0) throw new Error("Saldo disponible insuficiente para realizar la apuesta");
        allocations.push({ method: balance.method, amount: Number(portion.toFixed(2)) });
        remaining = Number((remaining - portion).toFixed(2));
      }
      if (remaining > 0.001) throw new Error("Saldo disponible no asignado a un método de pago");

      const globalBalance = await tx.execute(sql`UPDATE users
        SET balance = balance - ${stakeAmount.toFixed(2)},
            retained_balance = retained_balance + ${stakeAmount.toFixed(2)}
        WHERE id = ${req.userId} AND balance >= ${stakeAmount.toFixed(2)}
        RETURNING id`);
      if (globalBalance.rows.length === 0) throw new Error("Saldo total insuficiente para realizar la apuesta");

      const [createdBet] = await tx.insert(betsTable).values({
        userId: req.userId!,
        type,
        amount: stakeAmount.toFixed(2),
        totalOdds: totalOdds.toFixed(2),
        potentialWin: potentialWin.toFixed(2),
      }).returning();
      await tx.insert(betFundingAllocationsTable).values(allocations.map(allocation => ({
        betId: createdBet.id,
        userId: req.userId!,
        method: allocation.method,
        amount: allocation.amount.toFixed(2),
      })));
      for (const sel of enrichedSelections) {
        await tx.insert(betSelectionsTable).values({
          betId: createdBet.id,
          eventId: sel.eventId,
          marketId: sel.marketId,
          oddsId: sel.oddsId,
          oddsValue: String(sel.oddsValue),
          oddsLabel: sel.oddsLabel,
          marketName: sel.marketName,
          eventName: sel.eventName,
        });
      }
      await tx.insert(transactionsTable).values({
        userId: req.userId!,
        type: "bet",
        amount: String(stakeAmount),
        description: `Apuesta #${createdBet.id}`,
      });
      if (promotion) {
        if (promotion.pendingRedemptionId) await tx.execute(sql`UPDATE promotion_redemptions SET bet_id = ${createdBet.id} WHERE id = ${promotion.pendingRedemptionId} AND bet_id IS NULL`);
        else await tx.execute(sql`INSERT INTO promotion_redemptions (promotion_id, user_id, bet_id, odds_boost_percent) VALUES (${promotion.id}, ${req.userId}, ${createdBet.id}, ${promotion.boost.toFixed(2)})`);
      }
      await recordFinancialOperation(tx, { idempotencyKey: `bet-reserve:${createdBet.id}`, operationType: "bet_reserve", userId: req.userId!, referenceType: "bet", referenceId: createdBet.id, amount: stakeAmount.toFixed(2), metadata: { methods: allocations.map(a => a.method), promotionId: promotion?.id ?? null, oddsBoostPercent: promotion?.boost ?? 0 } });
      await tx.execute(sql`INSERT INTO financial_request_idempotency (idempotency_key, user_id, request_type, fingerprint, resource_id)
        VALUES (${requestKey}, ${req.userId}, 'bet', ${requestFingerprint}, ${createdBet.id})`);
      return { bet: createdBet, replayed: false };
    });

    const { bet, replayed } = betResult;
    if (!replayed) await createNotification({ userId: req.userId!, type: "bet", title: "Apuesta realizada", message: `Tu apuesta de ${stakeAmount} fue registrada. Ganancia potencial: ${finalPotentialWin.toFixed(2)}` });

    return res.status(replayed ? 200 : 201).json(formatBet(bet));
  } catch (err) {
    req.log.error(err);
    const dbErrorMessage = (err as { message?: string; cause?: { message?: string } } | null)?.cause?.message
      ?? (err as { message?: string } | null)?.message ?? "";
    if (dbErrorMessage.startsWith("RESPONSIBLE_GAMING_")) {
      const blocked = dbErrorMessage.includes("SELF_EXCLUDED") || dbErrorMessage.includes("COOL_OFF");
      return res.status(blocked ? 403 : 400).json({ error: blocked
        ? "Tu cuenta tiene una restricción activa de juego responsable."
        : "Esta operación superaría uno de tus límites de juego responsable." });
    }
    if (err instanceof Error && err.message === "IDEMPOTENCY_KEY_REUSED") return res.status(409).json({ error: "La clave de idempotencia ya fue utilizada para otra apuesta", code: "IDEMPOTENCY_KEY_REUSED" });
    if (err instanceof Error && err.message === "IDEMPOTENCY_RESOURCE_MISSING") return res.status(500).json({ error: "No se encontró la apuesta asociada a la clave de idempotencia" });
    if (err instanceof Error && err.message === "EXPOSURE_LIMIT") return res.status(400).json({ error: "Este evento alcanzó el límite de apuestas aceptadas. Prueba con un monto menor o más tarde." });
    if (err instanceof Error && err.message === "EVENT_CLOSED") return res.status(400).json({ error: "Uno de los eventos ya no admite apuestas" });
    if (err instanceof Error && err.message === "PROMO_UNAVAILABLE") return res.status(400).json({ error: "El código promocional no está activo o ha vencido", code: "PROMO_UNAVAILABLE" });
    if (err instanceof Error && err.message === "PROMO_LIMIT") return res.status(409).json({ error: "El código promocional alcanzó su límite de uso", code: "PROMO_LIMIT" });
    if (err instanceof Error && err.message === "PROMO_MAX_PAYOUT") return res.status(400).json({ error: "La promoción supera el límite máximo de ganancia configurado", code: "PROMO_MAX_PAYOUT" });
    if (err instanceof Error && ["DAILY_LIMIT", "WEEKLY_LIMIT", "MONTHLY_LIMIT"].includes(err.message)) return res.status(400).json({ error: "La operación concurrente alcanzó tu límite de apuestas configurado." });
    if (err instanceof Error && err.message.toLowerCase().includes("saldo")) return res.status(400).json({ error: err.message });
    return res.status(500).json({ error: "Error interno" });
  }
});

// GET /api/bets/:id
router.get("/:id", requireAuth, async (req, res) => {
  try {
    const [bet] = await db.select().from(betsTable).where(and(eq(betsTable.id, parseInt(req.params.id as string)), eq(betsTable.userId, req.userId!))).limit(1);
    if (!bet) return res.status(404).json({ error: "Apuesta no encontrada" });
    const selections = await db.select().from(betSelectionsTable).where(eq(betSelectionsTable.betId, bet.id));
    return res.json({ ...formatBet(bet), selections });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});


router.post("/:id/share", requireAuth, async (req, res) => {
  try {
    const betId = Number(req.params.id);
    const [bet] = await db.select().from(betsTable)
      .where(and(eq(betsTable.id, betId), eq(betsTable.userId, req.userId!))).limit(1);
    if (!bet) return res.status(404).json({ error: "Apuesta no encontrada" });
    const selections = await db.select().from(betSelectionsTable).where(eq(betSelectionsTable.betId, betId));
    if (!selections.length) return res.status(409).json({ error: "El ticket no contiene selecciones para compartir" });
    const code = randomBytes(8).toString("hex").toUpperCase().slice(0, 10);
    const inserted = await db.execute(sql`INSERT INTO shared_bet_tickets (share_code, bet_id, owner_user_id, expires_at)
      VALUES (${code}, ${betId}, ${req.userId}, NOW() + INTERVAL '30 days')
      RETURNING share_code, expires_at`);
    const row = inserted.rows[0] as { share_code: string; expires_at: Date };
    return res.status(201).json({ code: row.share_code, expiresAt: row.expires_at, path: `/shared-bets/${row.share_code}` });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "No se pudo crear el enlace para compartir" });
  }
});

router.get("/shared/:code", async (req, res) => {
  try {
    const code = String(req.params.code ?? "").trim().toUpperCase();
    if (!/^[A-F0-9]{10}$/.test(code)) return res.status(404).json({ error: "Código no válido o expirado" });
    const shared = await db.execute(sql`SELECT b.type, b.total_odds, b.status, b.created_at, s.expires_at
      FROM shared_bet_tickets s JOIN bets b ON b.id = s.bet_id
      WHERE s.share_code = ${code} AND s.revoked_at IS NULL AND s.expires_at > NOW() LIMIT 1`);
    if (!shared.rows.length) return res.status(404).json({ error: "Código no válido o expirado" });
    const selections = await db.execute(sql`SELECT bs.event_name, bs.market_name, bs.odds_label, bs.odds_value, bs.status
      FROM shared_bet_tickets s JOIN bet_selections bs ON bs.bet_id = s.bet_id
      WHERE s.share_code = ${code} AND s.revoked_at IS NULL AND s.expires_at > NOW() ORDER BY bs.id`);
    const bet = shared.rows[0] as { type: string; total_odds: string; status: string; created_at: Date; expires_at: Date };
    return res.json({ type: bet.type, totalOdds: Number(bet.total_odds), status: bet.status,
      createdAt: bet.created_at, expiresAt: bet.expires_at, selections: selections.rows });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "No se pudo recuperar el ticket compartido" });
  }
});

export default router;
