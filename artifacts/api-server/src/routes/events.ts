import { Router } from "express";
import { db, eventsTable, sportsTable, leaguesTable, teamsTable, marketsTable, oddsTable, betsTable, betSelectionsTable, usersTable, transactionsTable } from "@workspace/db";
import { eq, and, desc, sql, inArray } from "drizzle-orm";
import { requirePermission } from "../middlewares/auth.middleware";
import { writeAudit } from "../lib/audit";
import { createNotification } from "../lib/notifications";
import { settleBetFunding } from "../lib/funds";
import { type Resolution } from "../lib/settlement";
import { resolveSelectionWithStatistics, type SettlementStatistics } from "../lib/settlement-context";
import { applyOddsBoost, combineOdds, payoutFor } from "../lib/money";
import { validateIdParam, parseId } from "../lib/input";
import { describeDbError } from "../lib/db-errors";
import { recordBetSettlementAudit } from "../lib/bet-settlement-audit";
import { refreshSelectedLiveEvents, importSelectedSportScoreEvents } from "../lib/sportscore-live-sync";
import { isMarketAllowedForSport } from "../lib/market-compatibility";
import type { Response } from "express";

const router = Router();

function readSettlementStatistics(value: unknown): SettlementStatistics | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const source = value as Record<string, unknown>;
  const numericFields = ["firstHalfHomeScore", "firstHalfAwayScore", "secondHalfHomeScore", "secondHalfAwayScore",
    "homeCorners", "awayCorners", "homeCards", "awayCards", "homeYellowCards", "awayYellowCards", "homeRedCards", "awayRedCards"] as const;
  const result: Record<string, unknown> = {};
  for (const field of numericFields) {
    if (source[field] === undefined) continue;
    if (typeof source[field] !== "number" || !Number.isFinite(source[field]) || source[field] < 0) return null;
    result[field] = source[field];
  }
  if (source.playerStats !== undefined) {
    if (!Array.isArray(source.playerStats) || source.playerStats.length > 200) return null;
    const players = [];
    for (const row of source.playerStats) {
      if (!row || typeof row !== "object") return null;
      const item = row as Record<string, unknown>;
      if (typeof item.player !== "string" || !item.player.trim() || item.player.length > 120 ||
          typeof item.stat !== "string" || !/^[a-z_]{2,40}$/i.test(item.stat) ||
          typeof item.value !== "number" || !Number.isFinite(item.value) || item.value < 0) return null;
      players.push({ player: item.player.trim(), stat: item.stat.toLowerCase(), value: item.value });
    }
    result.playerStats = players;
  }
  if (Object.keys(result).length === 0) return null;
  return result as SettlementStatistics;
}

function storedSettlementStatistics(value: string | null): SettlementStatistics | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as Record<string, unknown>;
    return readSettlementStatistics(parsed?.settlement);
  } catch {
    return null;
  }
}

router.param("id", validateIdParam);
router.param("selectionId", validateIdParam);

function handleDbError(err: unknown, res: Response, operation: "write" | "delete" = "write"): boolean {
  const described = describeDbError(err, operation);
  if (!described) return false;
  res.status(described.status).json({ error: described.error });
  return true;
}

async function resolveBetIfComplete(betId: number) {
  const [bet] = await db.select().from(betsTable).where(eq(betsTable.id, betId)).limit(1);
  if (!bet || bet.status !== "pending") return;
  const selections = await db.select().from(betSelectionsTable).where(eq(betSelectionsTable.betId, betId));
  if (selections.some(selection => selection.status === "pending")) return;

  const amount = parseFloat(bet.amount);
  if (selections.some(selection => selection.status === "lost")) {
    const settlement = await settleBetFunding(betId, bet.userId, amount, "lost");
    if (settlement === "already") return;
    await createNotification({ userId: bet.userId, type: "bet", title: "Apuesta perdida", message: `Tu apuesta #${betId} no fue acertada.` });
    return;
  }

  const wonSelections = selections.filter(selection => selection.status === "won");
  if (wonSelections.length === 0) {
    const settlement = await settleBetFunding(betId, bet.userId, amount, "cancelled", 0, "Mercado cancelado o no liquidable");
    if (settlement === "already") return;
    await createNotification({ userId: bet.userId, type: "bet", title: "Apuesta reembolsada", message: `Tu apuesta #${betId} fue cancelada y el monto fue reembolsado.` });
    return;
  }

  // La mejora queda ligada a la apuesta en promotion_redemptions y se aplica al liquidar,
  // no solo al mostrar la ganancia potencial. La instantánea evita depender de cambios posteriores
  // en la campaña y mantiene el mismo importe en cartera, historial y registro financiero.
  const effectiveOdds = combineOdds(wonSelections.map(selection => selection.oddsValue));
  const basePayout = payoutFor(amount, effectiveOdds);
  const redemption = await db.execute(sql`SELECT odds_boost_percent
    FROM promotion_redemptions
    WHERE bet_id = ${betId}
    ORDER BY redeemed_at ASC, id ASC
    LIMIT 1`);
  const oddsBoostPercent = redemption.rows.length
    ? Number((redemption.rows[0] as { odds_boost_percent: string }).odds_boost_percent)
    : 0;
  const actualWin = applyOddsBoost(basePayout, oddsBoostPercent);
  const settlement = await settleBetFunding(betId, bet.userId, amount, "won", actualWin);
  if (settlement === "already") return;
  await createNotification({ userId: bet.userId, type: "bet", title: "Apuesta ganada", message: `Ganaste $${actualWin.toFixed(2)} en tu apuesta #${betId}.` });
}

/** Añade deporte, liga y equipos a una lista de eventos leyendo solo los registros necesarios. */
async function withRelations(events: Array<typeof eventsTable.$inferSelect>) {
  if (events.length === 0) return [];
  const unique = (values: number[]) => [...new Set(values)];
  const [sports, leagues, teams] = await Promise.all([
    db.select().from(sportsTable).where(inArray(sportsTable.id, unique(events.map(e => e.sportId)))),
    db.select().from(leaguesTable).where(inArray(leaguesTable.id, unique(events.map(e => e.leagueId)))),
    db.select().from(teamsTable).where(inArray(teamsTable.id, unique(events.flatMap(e => [e.homeTeamId, e.awayTeamId])))),
  ]);
  const sportMap = new Map(sports.map(x => [x.id, x]));
  const leagueMap = new Map(leagues.map(x => [x.id, x]));
  const teamMap = new Map(teams.map(x => [x.id, x]));
  return events.map(e => ({ ...e, sport: sportMap.get(e.sportId), league: leagueMap.get(e.leagueId), homeTeam: teamMap.get(e.homeTeamId), awayTeam: teamMap.get(e.awayTeamId) }));
}

async function enrichEvent(event: typeof eventsTable.$inferSelect) {
  const [sport] = await db.select().from(sportsTable).where(eq(sportsTable.id, event.sportId)).limit(1);
  const [league] = await db.select().from(leaguesTable).where(eq(leaguesTable.id, event.leagueId)).limit(1);
  const [homeTeam] = await db.select().from(teamsTable).where(eq(teamsTable.id, event.homeTeamId)).limit(1);
  const [awayTeam] = await db.select().from(teamsTable).where(eq(teamsTable.id, event.awayTeamId)).limit(1);
  return { ...event, sport, league, homeTeam, awayTeam };
}

// GET /api/events
router.get("/", async (req, res) => {
  try {
    const { sportId, leagueId, status } = req.query;
    const page = Math.max(1, parseInt(req.query.page as string) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string) || 20));
    const conditions = [inArray(eventsTable.status, ["upcoming", "live"]), sql`EXISTS (SELECT 1 FROM markets m JOIN odds o ON o.market_id = m.id WHERE m.event_id = ${eventsTable.id} AND m.is_active = true AND m.is_locked = false AND o.is_active = true AND o.value::numeric >= 1.01)`];
    if (sportId) {
      const id = parseId(sportId);
      if (id === null) return res.status(400).json({ error: "sportId no válido" });
      conditions.push(eq(eventsTable.sportId, id));
    }
    if (leagueId) {
      const id = parseId(leagueId);
      if (id === null) return res.status(400).json({ error: "leagueId no válido" });
      conditions.push(eq(eventsTable.leagueId, id));
    }
    if (status) {
      if (typeof status !== "string" || !["upcoming", "live", "finished", "cancelled", "suspended"].includes(status)) return res.status(400).json({ error: "Estado no válido" });
      conditions.push(eq(eventsTable.status, status as typeof eventsTable.$inferSelect.status));
    }
    const where = conditions.length > 0 ? and(...conditions) : undefined;
    const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(eventsTable).where(where);
    const rows = await db.select().from(eventsTable).where(where).orderBy(desc(eventsTable.startTime)).limit(limit).offset((page - 1) * limit);
    return res.json({ data: await withRelations(rows), total: count, page, limit });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// GET /api/events/featured
router.get("/featured", async (req, res) => {
  try {
    const events = await db.select().from(eventsTable).where(and(eq(eventsTable.isFeatured, true), inArray(eventsTable.status, ["upcoming", "live"]), sql`EXISTS (SELECT 1 FROM markets m JOIN odds o ON o.market_id = m.id WHERE m.event_id = ${eventsTable.id} AND m.is_active = true AND m.is_locked = false AND o.is_active = true AND o.value::numeric >= 1.01)`)).orderBy(eventsTable.startTime).limit(10);
    return res.json(await withRelations(events));
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// GET /api/events/live
router.get("/live", async (req, res) => {
  try {
    // Refresh selected, already-imported fixtures before returning the live catalogue.
    await refreshSelectedLiveEvents();
    const events = await db.select().from(eventsTable).where(and(eq(eventsTable.status, "live"), sql`EXISTS (SELECT 1 FROM markets m JOIN odds o ON o.market_id = m.id WHERE m.event_id = ${eventsTable.id} AND m.is_active = true AND m.is_locked = false AND o.is_active = true AND o.value::numeric >= 1.01)`)).orderBy(eventsTable.startTime);
    return res.json(await withRelations(events));
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// POST /api/events
router.post("/", requirePermission("events.manage"), async (req, res) => {
  try {
    const sportId = parseId(req.body?.sportId);
    const leagueId = parseId(req.body?.leagueId);    const homeTeamId = parseId(req.body?.homeTeamId);
    const awayTeamId = parseId(req.body?.awayTeamId);
    const startTime = new Date(req.body?.startTime);
    const isFeatured = req.body?.isFeatured === undefined ? false : req.body.isFeatured;
    if (!sportId || !leagueId || !homeTeamId || !awayTeamId || !req.body?.startTime) {
      return res.status(400).json({ error: "Todos los campos son requeridos" });
    }
    if (Number.isNaN(startTime.getTime())) return res.status(400).json({ error: "La fecha de inicio no es válida" });
    if (homeTeamId === awayTeamId) return res.status(400).json({ error: "El equipo local y el visitante deben ser distintos" });
    if (typeof isFeatured !== "boolean") return res.status(400).json({ error: "isFeatured debe ser verdadero o falso" });
    const event = await db.transaction(async (tx) => {
      const [created] = await tx.insert(eventsTable).values({ sportId, leagueId, homeTeamId, awayTeamId, startTime, isFeatured }).returning();
      await writeAudit(tx, { action: "create_event", entityType: "event", entityId: created.id, performedBy: req.userId!, details: `Evento creado: ${created.id}` });
      return created;
    });
    return res.status(201).json(await enrichEvent(event));
  } catch (err) {
    if (handleDbError(err, res)) return;
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});


// POST /api/events/admin/sportscore/sync
// Imports only upcoming/live fixtures from active leagues explicitly selected by an admin.
router.post("/admin/sportscore/sync", requirePermission("events.manage"), async (req, res) => {
  try {
    const result = await importSelectedSportScoreEvents(req.userId!);
    return res.json({
      message: "Sincronización de partidos seleccionados completada",
      ...result,
      published: 0,
      note: "Los eventos importados quedan privados hasta configurar mercados y cuotas válidas y habilitarlos.",
    });
  } catch (err) {
    req.log.error(err);
    return res.status(502).json({ error: "No se pudo completar la importación de SportScore. Inténtalo de nuevo cuando el proveedor esté disponible." });
  }
});

// Administrative event listing includes drafts without odds; public catalogue does not.
router.get("/admin", requirePermission("events.manage"), async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page as string) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string) || 20));
    const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(eventsTable);
    const rows = await db.select().from(eventsTable).orderBy(desc(eventsTable.startTime)).limit(limit).offset((page - 1) * limit);
    return res.json({ data: await withRelations(rows), total: count, page, limit });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});
router.get("/admin/:id", requirePermission("events.manage"), async (req, res) => {
  try {
    const eventId = parseId(req.params.id);
    if (eventId === null) return res.status(400).json({ error: "ID no válido" });
    const [event] = await db.select().from(eventsTable).where(eq(eventsTable.id, eventId)).limit(1);
    if (!event) return res.status(404).json({ error: "Evento no encontrado" });
    const enriched = await enrichEvent(event);
    const markets = await db.select().from(marketsTable).where(eq(marketsTable.eventId, event.id));
    const oddsRows = markets.length ? await db.select().from(oddsTable).where(inArray(oddsTable.marketId, markets.map(m => m.id))) : [];
    return res.json({ ...enriched, markets: markets.map(m => ({ ...m, odds: oddsRows.filter(o => o.marketId === m.id).map(o => ({ ...o, value: Number(o.value) })) })) });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// GET /api/events/:id
router.get("/:id", async (req, res) => {
  try {
    const [event] = await db.select().from(eventsTable).where(eq(eventsTable.id, parseInt(req.params.id as string))).limit(1);
    if (!event) return res.status(404).json({ error: "Evento no encontrado" });
    if (event.status !== "upcoming" && event.status !== "live") return res.status(404).json({ error: "Evento no disponible" });
    const enriched = await enrichEvent(event);
    const sportName = `${enriched.sport?.slug ?? ""} ${enriched.sport?.name ?? ""}`;
    const allMarkets = await db.select().from(marketsTable).where(eq(marketsTable.eventId, event.id));
    // Legacy cross-sport markets stay stored for audit/history but are never exposed in the public event.
    const markets = allMarkets.filter(market => isMarketAllowedForSport(market.type, sportName));
    const oddsRows = markets.length > 0
      ? await db.select().from(oddsTable).where(inArray(oddsTable.marketId, markets.map(m => m.id)))
      : [];
    const marketsWithOdds = markets.map(m => ({ ...m, odds: oddsRows.filter(o => o.marketId === m.id).map(o => ({ ...o, value: parseFloat(o.value) })) }));
    const hasPublishedOdds = marketsWithOdds.some(market =>
      market.isActive && !market.isLocked && market.odds.some(odd => odd.isActive && Number(odd.value) >= 1.01));
    if (!hasPublishedOdds) return res.status(404).json({ error: "Evento no disponible" });
    return res.json({ ...enriched, markets: marketsWithOdds });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// PATCH /api/events/:id
// El cierre ("finished") y la cancelación pasan por /settle y /cancel para que las apuestas se liquiden.
const EDITABLE_STATUSES = ["upcoming", "live", "suspended"];

router.patch("/:id", requirePermission("events.manage"), async (req, res) => {
  try {
    const eventId = parseInt(req.params.id as string);
    if (!Number.isInteger(eventId)) return res.status(400).json({ error: "ID de evento no válido" });
    const { startTime, status, homeScore, awayScore, isFeatured } = req.body;
    const [current] = await db.select().from(eventsTable).where(eq(eventsTable.id, eventId)).limit(1);
    if (!current) return res.status(404).json({ error: "Evento no encontrado" });
    if (["suspended", "finished", "cancelled"].includes(current.status) &&
      (homeScore !== undefined || awayScore !== undefined)) {
      return res.status(409).json({ error: "El marcador de un evento suspendido, liquidado o cancelado no se puede modificar desde edición general." });
    }

    if (status !== undefined) {
      if (status === "finished") return res.status(400).json({ error: "Para cerrar un evento usa la liquidación (POST /events/:id/settle)" });
      if (status === "cancelled") return res.status(400).json({ error: "Para cancelar un evento usa POST /events/:id/cancel, que reembolsa las apuestas" });
      if (!EDITABLE_STATUSES.includes(status)) return res.status(400).json({ error: "Estado de evento no válido" });
      if (current.status === "finished" || current.status === "cancelled") return res.status(400).json({ error: "Un evento cerrado o cancelado no se puede reabrir" });
    }
    for (const [name, value] of [["homeScore", homeScore], ["awayScore", awayScore]] as const) {
      if (value !== undefined && (!Number.isInteger(value) || value < 0)) return res.status(400).json({ error: `${name} debe ser un entero no negativo` });
    }
    const updates: Record<string, unknown> = { updatedAt: new Date() };
    if (startTime !== undefined) {
      const date = new Date(startTime);
      if (Number.isNaN(date.getTime())) return res.status(400).json({ error: "Fecha de inicio no válida" });
      updates.startTime = date;
    }
    if (status !== undefined) updates.status = status;
    if (homeScore !== undefined) updates.homeScore = homeScore;
    if (awayScore !== undefined) updates.awayScore = awayScore;
    if (isFeatured !== undefined) updates.isFeatured = Boolean(isFeatured);
    // Compare-and-set evita que una edición le gane a una liquidación que acaba de suspender el evento.
    const event = await db.transaction(async (tx) => {
      const [updated] = await tx.update(eventsTable).set(updates)
        .where(and(eq(eventsTable.id, eventId), eq(eventsTable.status, current.status))).returning();
      if (!updated) return null;
      await writeAudit(tx, { action: "update_event", entityType: "event", entityId: updated.id, performedBy: req.userId!, details: JSON.stringify(updates) });
      return updated;
    });
    if (!event) return res.status(409).json({ error: "El evento cambió durante la edición. Recarga y vuelve a intentarlo." });
    return res.json(await enrichEvent(event));
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// DELETE /api/events/:id
router.delete("/:id", requirePermission("events.manage"), async (req, res) => {
  try {
    const eventId = parseId(req.params.id)!;
    // Un evento con apuestas no se elimina (se perdería el rastro): se cancela, y eso reembolsa.
    const [{ count: betCount }] = await db.select({ count: sql<number>`count(*)::int` }).from(betSelectionsTable).where(eq(betSelectionsTable.eventId, eventId));
    if (betCount > 0) return res.status(409).json({ error: "El evento tiene apuestas y no se puede eliminar. Cancélalo para reembolsarlas." });
    await db.transaction(async (tx) => {
      await tx.execute(sql`DELETE FROM odds WHERE market_id IN (SELECT id FROM markets WHERE event_id = ${eventId})`);
      await tx.execute(sql`DELETE FROM markets WHERE event_id = ${eventId}`);
      await tx.execute(sql`DELETE FROM favorites WHERE event_id = ${eventId}`);
      await tx.delete(eventsTable).where(eq(eventsTable.id, eventId));
      await writeAudit(tx, { action: "delete_event", entityType: "event", entityId: eventId, performedBy: req.userId!, details: `Evento eliminado: ${eventId}` });
    });
    return res.json({ message: "Evento eliminado" });
  } catch (err) {
    if (handleDbError(err, res, "delete")) return;
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// POST /api/events/:id/settle
// Orden pensado para poder reintentar si algo falla a mitad:
//   1) el evento pasa a "suspended" (ya no admite apuestas) y guarda el marcador,
//   2) se resuelven las selecciones pendientes y se liquidan las apuestas (cada paso es idempotente),//   3) solo al final el evento pasa a "finished".
// Si el proceso se interrumpe, el evento queda "suspended" y se puede volver a llamar a /settle.
// Las selecciones que el sistema no puede decidir quedan pendientes y se devuelven en pendingManualSelections.
router.post("/:id/settle", requirePermission("bets.settle"), async (req, res) => {
  try {
    const eventId = parseInt(req.params.id as string);
    if (!Number.isInteger(eventId)) return res.status(400).json({ error: "ID de evento no válido" });
    const { homeScore, awayScore, notes } = req.body;
    if (!Number.isInteger(homeScore) || !Number.isInteger(awayScore) || homeScore < 0 || awayScore < 0) {
      return res.status(400).json({ error: "El marcador debe contener enteros no negativos" });
    }
    const suppliedStatistics = req.body?.statistics === undefined ? null : readSettlementStatistics(req.body.statistics);
    if (req.body?.statistics !== undefined && !suppliedStatistics) {
      return res.status(400).json({ error: "Las estadísticas deben contener únicamente valores numéricos no negativos y jugadores válidos." });
    }
    let settlementStatistics: SettlementStatistics | null = null;
    const gate = await db.transaction(async (tx) => {
      const [event] = await tx.select().from(eventsTable).where(eq(eventsTable.id, eventId)).for("update").limit(1);
      if (!event) return "NOT_FOUND" as const;
      if (event.status === "finished") return "FINISHED" as const;
      if (event.status === "cancelled") return "CANCELLED" as const;
      if (event.status === "suspended" && (event.homeScore !== homeScore || event.awayScore !== awayScore)) return "SCORE_CONFLICT" as const;
      const previousStatistics = storedSettlementStatistics(event.sportDetails);
      if (previousStatistics && suppliedStatistics && JSON.stringify(previousStatistics) !== JSON.stringify(suppliedStatistics)) return "STATISTICS_CONFLICT" as const;
      settlementStatistics = previousStatistics ?? suppliedStatistics;
      let sportDetails = event.sportDetails;
      if (suppliedStatistics && !previousStatistics) {
        let metadata: Record<string, unknown> = {};
        try {
          const parsed = JSON.parse(event.sportDetails ?? "{}");
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) metadata = parsed;
          else metadata = { sourceDetails: event.sportDetails };
        } catch { metadata = { sourceDetails: event.sportDetails }; }
        sportDetails = JSON.stringify({ ...metadata, settlement: suppliedStatistics });
      }
      await tx.update(eventsTable).set({ status: "suspended", homeScore, awayScore, sportDetails, updatedAt: new Date() }).where(eq(eventsTable.id, eventId));
      return "OK" as const;
    });
    if (gate === "NOT_FOUND") return res.status(404).json({ error: "Evento no encontrado" });
    if (gate === "FINISHED") return res.status(409).json({ error: "El evento ya fue liquidado" });
    if (gate === "CANCELLED") return res.status(409).json({ error: "El evento está cancelado; usa POST /events/:id/cancel para reintentar los reembolsos" });
    if (gate === "SCORE_CONFLICT") return res.status(409).json({ error: "El evento ya tiene una liquidación iniciada con otro marcador. No se puede sustituir automáticamente." });
    if (gate === "STATISTICS_CONFLICT") return res.status(409).json({ error: "La liquidación ya comenzó con otro conjunto de estadísticas. No se puede sustituir automáticamente." });

    const markets = await db.select().from(marketsTable).where(eq(marketsTable.eventId, eventId));
    const selections = await db.select().from(betSelectionsTable).where(eq(betSelectionsTable.eventId, eventId));
    const marketById = new Map(markets.map(market => [market.id, market]));
    const pendingManualSelections: Array<{ selectionId: number; betId: number; marketName: string; label: string }> = [];

    for (const selection of selections) {
      if (selection.status !== "pending") continue;
      const market = marketById.get(selection.marketId);
      const outcome = market ? resolveSelectionWithStatistics(market.type, selection.oddsLabel, homeScore, awayScore, settlementStatistics) : "manual";
      if (outcome === "manual") {
        pendingManualSelections.push({ selectionId: selection.id, betId: selection.betId, marketName: selection.marketName, label: selection.oddsLabel });
        continue;
      }
      await db.update(betSelectionsTable).set({ status: outcome }).where(and(eq(betSelectionsTable.id, selection.id), eq(betSelectionsTable.status, "pending")));
    }
    for (const betId of new Set(selections.map(s => s.betId))) await resolveBetIfComplete(betId);

    await db.transaction(async (tx) => {
      await tx.update(eventsTable).set({ status: "finished", updatedAt: new Date() })
        .where(and(eq(eventsTable.id, eventId), eq(eventsTable.status, "suspended"),
          eq(eventsTable.homeScore, homeScore), eq(eventsTable.awayScore, awayScore)));
      await recordBetSettlementAudit(tx, {
        idempotencyKey: `event-settle:${eventId}:${homeScore}:${awayScore}`,
        action: "event_settled", entityType: "event", entityId: eventId, eventId,
        performedBy: req.userId!, outcome: "finished", homeScore, awayScore,
        notes: typeof notes === "string" ? notes : "",
        metadata: { pendingManualSelections: pendingManualSelections.length, statisticsProvided: Boolean(settlementStatistics) },
      });
      await writeAudit(tx, {
        action: "settle_event", entityType: "event", entityId: eventId, performedBy: req.userId!,
        details: `Score: ${homeScore}-${awayScore}. Pendientes manuales: ${pendingManualSelections.length}. ${notes || ""}`,
      });
    });
    return res.json({
      message: pendingManualSelections.length > 0
        ? "Evento liquidado. Hay selecciones que requieren resolución manual."
        : "Evento liquidado correctamente",
      pendingManualSelections,
    });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno. Si el evento quedó suspendido, puedes volver a liquidarlo." });
  }
});

// POST /api/events/:id/cancel
// Cancela el evento y reembolsa las apuestas pendientes (en combinadas, la selección se anula y el resto sigue).
// Es reintentable: si queda a medias, el evento ya está "cancelled" y se puede volver a llamar.
router.post("/:id/cancel", requirePermission("bets.settle"), async (req, res) => {
  try {
    const eventId = parseInt(req.params.id as string);
    if (!Number.isInteger(eventId)) return res.status(400).json({ error: "ID de evento no válido" });
    const gate = await db.transaction(async (tx) => {
      const [event] = await tx.select().from(eventsTable).where(eq(eventsTable.id, eventId)).for("update").limit(1);
      if (!event) return "NOT_FOUND" as const;
      if (event.status === "finished") return "FINISHED" as const;
      if (event.status === "suspended") return "SETTLING" as const;
      if (event.status !== "cancelled") {
        await tx.update(eventsTable).set({ status: "cancelled", updatedAt: new Date() }).where(eq(eventsTable.id, eventId));
        await writeAudit(tx, { action: "cancel_event", entityType: "event", entityId: eventId, performedBy: req.userId!, details: "Evento cancelado; reembolsos en proceso" });
      }
      return "OK" as const;
    });
    if (gate === "NOT_FOUND") return res.status(404).json({ error: "Evento no encontrado" });
    if (gate === "FINISHED") return res.status(409).json({ error: "Un evento liquidado no se puede cancelar" });
    if (gate === "SETTLING") return res.status(409).json({ error: "El evento está en proceso de liquidación; completa o reintenta esa operación antes de cancelarlo." });
    const selections = await db.select().from(betSelectionsTable).where(eq(betSelectionsTable.eventId, eventId));
    await db.update(betSelectionsTable).set({ status: "cancelled" }).where(and(eq(betSelectionsTable.eventId, eventId), eq(betSelectionsTable.status, "pending")));
    for (const betId of new Set(selections.map(s => s.betId))) await resolveBetIfComplete(betId);

    await db.transaction(async (tx) => {
      await recordBetSettlementAudit(tx, {
        idempotencyKey: `event-cancel:${eventId}`, action: "event_cancelled",
        entityType: "event", entityId: eventId, eventId, performedBy: req.userId!,
        outcome: "cancelled", metadata: { affectedBets: new Set(selections.map(s => s.betId)).size },
        notes: typeof req.body?.notes === "string" ? req.body.notes : "",
      });
    });
    return res.json({ message: "Evento cancelado y apuestas reembolsadas" });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno. Puedes volver a cancelar el evento para completar los reembolsos." });
  }
});

// POST /api/events/selections/:selectionId/resolve
// Resolución manual de una selección que el sistema no pudo decidir.
router.post("/selections/:selectionId/resolve", requirePermission("bets.settle"), async (req, res) => {
  try {
    const selectionId = parseInt(req.params.selectionId as string);
    const { status, notes } = req.body;
    if (!Number.isInteger(selectionId)) return res.status(400).json({ error: "ID de selección no válido" });
    if (!["won", "lost", "cancelled"].includes(status)) return res.status(400).json({ error: "Estado inválido" });
    if (typeof notes !== "string" || notes.trim().length < 3 || notes.length > 2000) {
      return res.status(400).json({ error: "Debes indicar un motivo de resolución de entre 3 y 2000 caracteres" });
    }
    const resolution = await db.transaction(async (tx) => {
      const [selection] = await tx.select({
        id: betSelectionsTable.id, betId: betSelectionsTable.betId,
        eventId: betSelectionsTable.eventId, userId: betsTable.userId,
        eventStatus: eventsTable.status,
      }).from(betSelectionsTable)
        .innerJoin(eventsTable, eq(betSelectionsTable.eventId, eventsTable.id))
        .innerJoin(betsTable, eq(betSelectionsTable.betId, betsTable.id))
        .where(eq(betSelectionsTable.id, selectionId)).for("update").limit(1);
      if (!selection) return { error: "NOT_FOUND" as const };
      if (selection.eventStatus !== "finished") return { error: "EVENT_NOT_FINISHED" as const };
      const [updated] = await tx.update(betSelectionsTable).set({ status: status as Resolution })
        .where(and(eq(betSelectionsTable.id, selectionId), eq(betSelectionsTable.status, "pending"))).returning();
      if (!updated) return { error: "ALREADY_RESOLVED" as const, betId: selection.betId };
      await recordBetSettlementAudit(tx, {
        idempotencyKey: `selection-resolve:${selectionId}`, action: "selection_resolved",
        entityType: "selection", entityId: selectionId, eventId: selection.eventId,
        betId: selection.betId, selectionId, userId: selection.userId, performedBy: req.userId!,
        outcome: status, notes,
      });
      await writeAudit(tx, { action: `resolve_selection_${status}`, entityType: "bet_selection", entityId: selectionId, performedBy: req.userId!, details: `Apuesta #${selection.betId}. ${notes}` });
      return { updated };
    });
    if ("error" in resolution) {
      if (resolution.error === "NOT_FOUND") return res.status(404).json({ error: "Selección no encontrada" });
      if (resolution.error === "EVENT_NOT_FINISHED") return res.status(409).json({ error: "La resolución manual solo está permitida después de finalizar el evento." });
      if (resolution.error === "ALREADY_RESOLVED") {
        // Reintentar también puede completar una liquidación de apuesta interrumpida tras guardar la selección.
        await resolveBetIfComplete(resolution.betId);        return res.status(409).json({ error: "La selección ya fue resuelta; se comprobó la liquidación de la apuesta." });
      }
    }
    const updated = resolution.updated;
    await resolveBetIfComplete(updated.betId);
    return res.json({ message: "Selección resuelta", betId: updated.betId });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

export default router;