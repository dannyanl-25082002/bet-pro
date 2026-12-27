import { Router } from "express";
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
    return res.json({ data: rows.map(formatBet), total: count, page: pageNum, limit: limitNum });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// GET /api/bets/stats
router.get("/stats", requireAuth, async (req, res) => {
  try {
    const bets = await db.select().from(betsTable).where(eq(betsTable.userId, req.userId!));
    const totalBets = bets.length;
    const totalWon = bets.filter(b => b.status === "won").length;
    const totalLost = bets.filter(b => b.status === "lost").length;
    const totalPending = bets.filter(b => b.status === "pending").length;
    const totalAmountBet = bets.reduce((acc, b) => acc + parseFloat(b.amount), 0);
    const totalAmountWon = bets.filter(b => b.status === "won").reduce((acc, b) => acc + (b.actualWin ? parseFloat(b.actualWin) : 0), 0);
    const winRate = totalBets > 0 ? (totalWon / totalBets) * 100 : 0;
    return res.json({ totalBets, totalWon, totalLost, totalPending, totalAmountBet, totalAmountWon, winRate });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// POST /api/bets
router.post("/", requireAuth, async (req, res) => {
  try {
    const { type, amount, selections } = req.body;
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
      amount: stakeAmount.toFixed(2),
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
      if (seenEvents.has(event.id)) return res.status(400).json({ error: "No puedes combinar dos selecciones del mismo evento" });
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
      });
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
    const potentialWin = payoutFor(stakeAmount, totalOdds);
    if (potentialWin > Number(limits.maxPayout)) return res.status(400).json({ error: `La ganancia máxima permitida es $${Number(limits.maxPayout).toFixed(2)}` });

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
      await recordFinancialOperation(tx, { idempotencyKey: `bet-reserve:${createdBet.id}`, operationType: "bet_reserve", userId: req.userId!, referenceType: "bet", referenceId: createdBet.id, amount: stakeAmount.toFixed(2), metadata: { methods: allocations.map(a => a.method) } });
      await tx.execute(sql`INSERT INTO financial_request_idempotency (idempotency_key, user_id, request_type, fingerprint, resource_id)
        VALUES (${requestKey}, ${req.userId}, 'bet', ${requestFingerprint}, ${createdBet.id})`);
      return { bet: createdBet, replayed: false };
    });

    const { bet, replayed } = betResult;
    if (!replayed) await createNotification({ userId: req.userId!, type: "bet", title: "Apuesta realizada", message: `Tu apuesta de ${stakeAmount} fue registrada. Ganancia potencial: ${potentialWin.toFixed(2)}` });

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

export default router;
