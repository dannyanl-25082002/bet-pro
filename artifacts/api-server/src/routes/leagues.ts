import { Router } from "express";
import { db, leaguesTable, sportsTable } from "@workspace/db";
import { eq, and, ilike, sql } from "drizzle-orm";
import { requirePermission } from "../middlewares/auth.middleware";
import { validateIdParam, parseId, cleanString, parseOptionalUrl } from "../lib/input";
import { describeDbError } from "../lib/db-errors";
import type { Response } from "express";
import { writeAudit } from "../lib/audit";

const router = Router();
router.param("id", validateIdParam);

function handleDbError(err: unknown, res: Response, operation: "write" | "delete" = "write"): boolean {
  const described = describeDbError(err, operation);
  if (!described) return false;
  res.status(described.status).json({ error: described.error });
  return true;
}

// GET /api/leagues — mantiene compatibilidad legacy y ofrece paginación/búsqueda cuando se solicita.
router.get("/", async (req, res) => {
  try {
    const sportId = req.query.sportId ? Number.parseInt(String(req.query.sportId), 10) : undefined;
    if (sportId !== undefined && (!Number.isInteger(sportId) || sportId <= 0)) return res.status(400).json({ error: "sportId no válido" });
    const search = typeof req.query.search === "string" ? req.query.search.trim().slice(0, 80) : "";
    const paginated = req.query.page !== undefined || req.query.limit !== undefined || Boolean(search);
    const page = Math.max(1, Number.parseInt(String(req.query.page ?? "1"), 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit ?? "20"), 10) || 20));
    const filters = [];
    if (sportId) filters.push(eq(leaguesTable.sportId, sportId));
    if (search) filters.push(ilike(leaguesTable.name, `%${search}%`));
    const where = filters.length ? and(...filters) : undefined;
    const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(leaguesTable).where(where);
    let query = db.select({
      id: leaguesTable.id, name: leaguesTable.name, externalId: leaguesTable.externalId,
      sportScoreSlug: leaguesTable.sportScoreSlug, sportId: leaguesTable.sportId, country: leaguesTable.country, logoUrl: leaguesTable.logoUrl,
      isActive: leaguesTable.isActive, sportScoreSelected: leaguesTable.sportScoreSelected,
      createdAt: leaguesTable.createdAt,
      eventCount: sql<number>`(SELECT count(*)::int FROM events e WHERE e.league_id = ${leaguesTable.id} AND e.status IN ('upcoming','live') AND EXISTS (SELECT 1 FROM markets m JOIN odds o ON o.market_id = m.id WHERE m.event_id = e.id AND m.is_active = true AND m.is_locked = false AND o.is_active = true AND o.value::numeric >= 1.01))`,
    }).from(leaguesTable).$dynamic();
    if (where) query = query.where(where);
    query = query.orderBy(leaguesTable.name);
    if (paginated) query = query.limit(limit).offset((page - 1) * limit);
    const leagues = await query;
    const sports = await db.select().from(sportsTable);
    const sportMap = Object.fromEntries(sports.map(s => [s.id, s]));
    const data = leagues.map(l => ({ ...l, sport: sportMap[l.sportId] }));
    return paginated ? res.json({ data, total, page, limit, pages: Math.ceil(total / limit) }) : res.json(data);
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// POST /api/leagues
router.post("/", requirePermission("events.manage"), async (req, res) => {
  try {
    const name = cleanString(req.body?.name, 1, 100);
    const sportId = parseId(req.body?.sportId);
    const country = cleanString(req.body?.country, 1, 60);
    const logoUrl = parseOptionalUrl(req.body?.logoUrl);
    const sportScoreSlug = req.body?.sportScoreSlug === undefined || req.body?.sportScoreSlug === null || req.body?.sportScoreSlug === ""
      ? null : cleanString(req.body.sportScoreSlug, 1, 120);
    if (req.body?.sportScoreSlug && (!sportScoreSlug || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(sportScoreSlug))) return res.status(400).json({ error: "sportScoreSlug no válido" });
    if (!name || !sportId || !country) return res.status(400).json({ error: "name, sportId y country son requeridos" });
    if (logoUrl === null) return res.status(400).json({ error: "La URL del logo no es válida (debe empezar por http:// o https://)" });
    const league = await db.transaction(async (tx) => {
      const [created] = await tx.insert(leaguesTable).values({ name, sportId, country, logoUrl, sportScoreSlug }).returning();
      await writeAudit(tx, { action: "create_league", entityType: "league", entityId: created.id, performedBy: req.userId!, details: created.name });
      return created;
    });
    const [sport] = await db.select().from(sportsTable).where(eq(sportsTable.id, sportId)).limit(1);
    return res.status(201).json({ ...league, sport });
  } catch (err) {
    if (handleDbError(err, res)) return;
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// PATCH /api/leagues/:id
router.patch("/:id", requirePermission("events.manage"), async (req, res) => {
  try {
    const updates: Record<string, unknown> = {};
    const { name, country, logoUrl, isActive, sportScoreSlug } = req.body ?? {};
    if (name !== undefined) {
      const clean = cleanString(name, 1, 100);
      if (!clean) return res.status(400).json({ error: "Nombre no válido" });
      updates.name = clean;
    }
    if (country !== undefined) {
      const clean = cleanString(country, 1, 60);
      if (!clean) return res.status(400).json({ error: "País no válido" });
      updates.country = clean;
    }
    if (logoUrl !== undefined) {
      const clean = logoUrl === null || logoUrl === "" ? null : parseOptionalUrl(logoUrl);
      if (clean === null && logoUrl !== null && logoUrl !== "") return res.status(400).json({ error: "La URL del logo no es válida" });
      updates.logoUrl = clean ?? null;
    }
    if (sportScoreSlug !== undefined) {
      const clean = sportScoreSlug === null || sportScoreSlug === "" ? null : cleanString(sportScoreSlug, 1, 120);
      if (sportScoreSlug !== null && sportScoreSlug !== "" && (!clean || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(clean))) return res.status(400).json({ error: "sportScoreSlug no válido" });
      updates.sportScoreSlug = clean;
    }
    if (isActive !== undefined) {
      if (typeof isActive !== "boolean") return res.status(400).json({ error: "isActive debe ser verdadero o falso" });
      updates.isActive = isActive;
    }
    if (Object.keys(updates).length === 0) return res.status(400).json({ error: "No hay cambios que aplicar" });
    const league = await db.transaction(async (tx) => {
      const [updated] = await tx.update(leaguesTable).set(updates).where(eq(leaguesTable.id, parseId(req.params.id)!)).returning();
      if (updated) await writeAudit(tx, { action: "update_league", entityType: "league", entityId: updated.id, performedBy: req.userId!, details: JSON.stringify(updates) });
      return updated;
    });
    if (!league) return res.status(404).json({ error: "Liga no encontrada" });
    const [sport] = await db.select().from(sportsTable).where(eq(sportsTable.id, league.sportId)).limit(1);
    return res.json({ ...league, sport });
  } catch (err) {
    if (handleDbError(err, res)) return;
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// DELETE /api/leagues/:id
router.delete("/:id", requirePermission("events.manage"), async (req, res) => {
  try {
    const leagueId = parseId(req.params.id)!;
    await db.transaction(async (tx) => {
      await tx.delete(leaguesTable).where(eq(leaguesTable.id, leagueId));
      await writeAudit(tx, { action: "delete_league", entityType: "league", entityId: leagueId, performedBy: req.userId!, details: "Liga eliminada" });
    });
    return res.json({ message: "Liga eliminada" });
  } catch (err) {
    if (handleDbError(err, res, "delete")) return;
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

export default router;
