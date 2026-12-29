import { Router } from "express";
import { db, marketsTable, oddsTable, eventsTable, sportsTable } from "@workspace/db";
import { eq, inArray } from "drizzle-orm";
import { requirePermission } from "../middlewares/auth.middleware";
import { validateIdParam, parseId, cleanString, parseOdds } from "../lib/input";
import { describeDbError } from "../lib/db-errors";
import type { Response } from "express";
import { writeAudit } from "../lib/audit";

const router = Router();
router.param("id", validateIdParam);

const MARKET_TYPES = [
  "winner", "double_chance", "over_under", "handicap", "both_score", "exact_score",
  "team_total_home", "team_total_away", "total_odd_even", "clean_sheet_home", "clean_sheet_away",
  "first_goal", "last_goal", "cards", "corners", "first_half", "second_half", "custom",
  "result_btts", "double_chance_btts", "winner_total", "draw_total", "btts_total",
  "half_time_result", "half_result", "half_totals", "goals_both_halves",
  "first_half_corners", "second_half_corners", "player_stats", "player_goals", "player_cards", "player_shots",
];

const COMMON_SPORT_MARKETS = ["winner", "over_under", "handicap", "team_total_home", "team_total_away", "custom"];
function sportMarketKey(value: string): string {
  const normalized = value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (normalized.includes("basket") || normalized.includes("balonc")) return "basketball";
  if (normalized.includes("tenis") || normalized.includes("tennis")) return "tennis";
  if (normalized.includes("beisbol") || normalized.includes("baseball")) return "baseball";
  if (normalized.includes("volley") || normalized.includes("voleib")) return "volleyball";
  if (normalized.includes("mma") || normalized.includes("artes marciales")) return "mma";
  if (normalized.includes("box")) return "boxing";
  if (normalized.includes("futbol") || normalized.includes("football") || normalized.includes("soccer")) return "football";
  return "unknown";
}
function allowedMarketsForSport(sport: string): string[] {
  switch (sportMarketKey(sport)) {
    case "basketball": case "baseball": return COMMON_SPORT_MARKETS;
    case "tennis": case "volleyball": case "mma": case "boxing": return ["winner", "custom"];
    case "football": return MARKET_TYPES;
    default: return ["winner", "custom"];
  }
}

function handleDbError(err: unknown, res: Response, operation: "write" | "delete" = "write"): boolean {
  const described = describeDbError(err, operation);
  if (!described) return false;
  res.status(described.status).json({ error: described.error });
  return true;
}

function formatMarket(market: typeof marketsTable.$inferSelect, odds: typeof oddsTable.$inferSelect[]) {
  return { ...market, odds: odds.filter(o => o.marketId === market.id).map(o => ({ ...o, value: parseFloat(o.value) })) };
}

// GET /api/markets
router.get("/", async (req, res) => {
  try {
    let eventIds: number[] | null = null;
    if (req.query.eventId !== undefined) {
      const id = parseId(req.query.eventId);
      if (id === null) return res.status(400).json({ error: "eventId no válido" });
      eventIds = [id];
    } else if (typeof req.query.eventIds === "string" && req.query.eventIds) {
      eventIds = req.query.eventIds.split(",").slice(0, 100).map(parseId).filter((id): id is number => id !== null);
      if (eventIds.length === 0) return res.json([]);
    }
    const openEvents = db.select({ id: eventsTable.id }).from(eventsTable)
      .where(inArray(eventsTable.status, ["upcoming", "live"])).orderBy(eventsTable.startTime).limit(200);
    const markets = await db.select().from(marketsTable)
      .where(eventIds ? inArray(marketsTable.eventId, eventIds) : inArray(marketsTable.eventId, openEvents));
    const odds = markets.length > 0 ? await db.select().from(oddsTable).where(inArray(oddsTable.marketId, markets.map(m => m.id))) : [];
    const oddsByMarket = new Map<number, typeof odds>();
    for (const odd of odds) {
      const list = oddsByMarket.get(odd.marketId);
      if (list) list.push(odd); else oddsByMarket.set(odd.marketId, [odd]);
    }
    return res.json(markets.map(m => formatMarket(m, oddsByMarket.get(m.id) ?? [])));
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// POST /api/markets
router.post("/", requirePermission("events.manage"), async (req, res) => {
  try {
    const eventId = parseId(req.body?.eventId);
    const name = cleanString(req.body?.name, 1, 100);
    const type = req.body?.type;
    if (!eventId || !name || typeof type !== "string" || !MARKET_TYPES.includes(type)) {
      return res.status(400).json({ error: "eventId, type (válido) y name son requeridos" });
    }
    const [eventSport] = await db.select({ name: sportsTable.name, slug: sportsTable.slug })
      .from(eventsTable).innerJoin(sportsTable, eq(eventsTable.sportId, sportsTable.id))
      .where(eq(eventsTable.id, eventId)).limit(1);
    if (!eventSport) return res.status(404).json({ error: "Evento no encontrado" });
    if (!allowedMarketsForSport(`${eventSport.slug} ${eventSport.name}`).includes(type)) {
      return res.status(422).json({ error: "Este mercado no corresponde al deporte del evento" });
    }
    const oddsInput = req.body?.odds;
    const parsedOdds: Array<{ label: string; value: number }> = [];
    if (oddsInput !== undefined) {
      if (!Array.isArray(oddsInput) || oddsInput.length > 50) return res.status(400).json({ error: "Las cuotas deben ser una lista de hasta 50 elementos" });
      for (const item of oddsInput) {
        const label = cleanString(item?.label, 1, 100);
        const value = parseOdds(item?.value);
        if (!label || value === null) return res.status(400).json({ error: "Cada cuota necesita una etiqueta y un valor entre 1.01 y 1000 (máximo 2 decimales)" });
        parsedOdds.push({ label, value });
      }
    }
    const result = await db.transaction(async (tx) => {
      const [market] = await tx.insert(marketsTable).values({ eventId, type: type as typeof marketsTable.$inferInsert.type, name }).returning();
      const oddsRows = [];
      for (const odd of parsedOdds) {
        const [row] = await tx.insert(oddsTable).values({ marketId: market.id, label: odd.label, value: odd.value.toFixed(2) }).returning();
        oddsRows.push({ ...row, value: parseFloat(row.value) });
      }
      await writeAudit(tx, { action: "create_market", entityType: "market", entityId: market.id, performedBy: req.userId!, details: `Evento ${eventId}: ${name} (${oddsRows.length} cuotas)` });
      return { ...market, odds: oddsRows };
    });
    return res.status(201).json(result);
  } catch (err) {
    if (handleDbError(err, res)) return;
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// PATCH /api/markets/:id
router.patch("/:id", requirePermission("events.manage"), async (req, res) => {
  try {
    const marketId = parseId(req.params.id)!;
    const { name, isActive, isLocked } = req.body ?? {};
    const updates: Record<string, unknown> = {};
    if (name !== undefined) {
      const clean = cleanString(name, 1, 100);
      if (!clean) return res.status(400).json({ error: "El nombre debe tener entre 1 y 100 caracteres" });
      updates.name = clean;
    }
    for (const [key, value] of [["isActive", isActive], ["isLocked", isLocked]] as const) {
      if (value === undefined) continue;
      if (typeof value !== "boolean") return res.status(400).json({ error: `${key} debe ser verdadero o falso` });
      updates[key] = value;
    }
    if (Object.keys(updates).length === 0) return res.status(400).json({ error: "No hay cambios que aplicar" });
    const market = await db.transaction(async (tx) => {
      const [updated] = await tx.update(marketsTable).set(updates).where(eq(marketsTable.id, marketId)).returning();
      if (updated) await writeAudit(tx, { action: "update_market", entityType: "market", entityId: updated.id, performedBy: req.userId!, details: JSON.stringify(updates) });
      return updated;
    });
    if (!market) return res.status(404).json({ error: "Mercado no encontrado" });
    const odds = await db.select().from(oddsTable).where(eq(oddsTable.marketId, market.id));
    return res.json(formatMarket(market, odds));
  } catch (err) {
    if (handleDbError(err, res)) return;
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// PATCH /api/odds/:id
router.patch("/odds/:id", requirePermission("events.manage"), async (req, res) => {
  try {
    const oddsId = parseId(req.params.id)!;
    const { value, isActive } = req.body ?? {};
    const updates: Record<string, unknown> = { updatedAt: new Date() };
    if (value !== undefined) {
      const parsed = parseOdds(value);
      if (parsed === null) return res.status(400).json({ error: "La cuota debe estar entre 1.01 y 1000 (máximo 2 decimales)" });
      updates.value = parsed.toFixed(2);
    }
    if (isActive !== undefined) {
      if (typeof isActive !== "boolean") return res.status(400).json({ error: "isActive debe ser verdadero o falso" });
      updates.isActive = isActive;
    }
    if (Object.keys(updates).length === 1) return res.status(400).json({ error: "No hay cambios que aplicar" });
    const result = await db.transaction(async (tx) => {
      const [before] = await tx.select().from(oddsTable).where(eq(oddsTable.id, oddsId)).for("update").limit(1);
      if (!before) return null;
      const [odd] = await tx.update(oddsTable).set(updates).where(eq(oddsTable.id, oddsId)).returning();
      await writeAudit(tx, { action: "update_odds", entityType: "odd", entityId: odd.id, performedBy: req.userId!, details: `${before.label}: ${before.value} → ${odd.value}${isActive !== undefined ? `, activa=${isActive}` : ""}` });
      return odd;
    });
    if (!result) return res.status(404).json({ error: "Cuota no encontrada" });
    const odd = result;
    return res.json({ ...odd, value: parseFloat(odd.value) });
  } catch (err) {
    if (handleDbError(err, res)) return;
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

export default router;
