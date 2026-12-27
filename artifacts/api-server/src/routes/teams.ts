import { Router } from "express";
import { db, teamsTable, sportsTable, leaguesTable } from "@workspace/db";
import { eq, and } from "drizzle-orm";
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

// GET /api/teams
router.get("/", async (req, res) => {
  try {
    const sportId = req.query.sportId ? parseInt(req.query.sportId as string) : undefined;
    const leagueId = req.query.leagueId ? parseInt(req.query.leagueId as string) : undefined;
    let query = db.select().from(teamsTable).$dynamic();
    if (sportId && leagueId) query = query.where(and(eq(teamsTable.sportId, sportId), eq(teamsTable.leagueId, leagueId)));
    else if (sportId) query = query.where(eq(teamsTable.sportId, sportId));
    else if (leagueId) query = query.where(eq(teamsTable.leagueId, leagueId));
    const teams = await query.orderBy(teamsTable.name);
    return res.json(teams);
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// POST /api/teams
router.post("/", requirePermission("events.manage"), async (req, res) => {
  try {
    const name = cleanString(req.body?.name, 1, 100);
    const sportId = parseId(req.body?.sportId);
    const country = cleanString(req.body?.country, 1, 60);
    const leagueId = req.body?.leagueId === undefined || req.body.leagueId === null ? null : parseId(req.body.leagueId);
    const logoUrl = parseOptionalUrl(req.body?.logoUrl);
    if (!name || !sportId || !country) return res.status(400).json({ error: "name, sportId y country son requeridos" });
    if (req.body?.leagueId !== undefined && req.body.leagueId !== null && leagueId === null) return res.status(400).json({ error: "leagueId no es válido" });
    if (logoUrl === null) return res.status(400).json({ error: "La URL del logo no es válida (debe empezar por http:// o https://)" });
    const team = await db.transaction(async (tx) => {
      const [created] = await tx.insert(teamsTable).values({ name, sportId, leagueId, country, logoUrl }).returning();
      await writeAudit(tx, { action: "create_team", entityType: "team", entityId: created.id, performedBy: req.userId!, details: created.name });
      return created;
    });
    return res.status(201).json(team);
  } catch (err) {
    if (handleDbError(err, res)) return;
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// PATCH /api/teams/:id
router.patch("/:id", requirePermission("events.manage"), async (req, res) => {
  try {
    const updates: Record<string, unknown> = {};
    const { name, leagueId, logoUrl, isActive } = req.body ?? {};
    if (name !== undefined) {
      const clean = cleanString(name, 1, 100);
      if (!clean) return res.status(400).json({ error: "Nombre no válido" });
      updates.name = clean;
    }
    if (leagueId !== undefined) {
      const clean = leagueId === null ? null : parseId(leagueId);
      if (leagueId !== null && clean === null) return res.status(400).json({ error: "leagueId no es válido" });
      updates.leagueId = clean;
    }
    if (logoUrl !== undefined) {
      const clean = logoUrl === null || logoUrl === "" ? null : parseOptionalUrl(logoUrl);
      if (clean === null && logoUrl !== null && logoUrl !== "") return res.status(400).json({ error: "La URL del logo no es válida" });
      updates.logoUrl = clean ?? null;
    }
    if (isActive !== undefined) {
      if (typeof isActive !== "boolean") return res.status(400).json({ error: "isActive debe ser verdadero o falso" });
      updates.isActive = isActive;
    }
    if (Object.keys(updates).length === 0) return res.status(400).json({ error: "No hay cambios que aplicar" });
    const team = await db.transaction(async (tx) => {
      const [updated] = await tx.update(teamsTable).set(updates).where(eq(teamsTable.id, parseId(req.params.id)!)).returning();
      if (updated) await writeAudit(tx, { action: "update_team", entityType: "team", entityId: updated.id, performedBy: req.userId!, details: JSON.stringify(updates) });
      return updated;
    });
    if (!team) return res.status(404).json({ error: "Equipo no encontrado" });
    return res.json(team);
  } catch (err) {
    if (handleDbError(err, res)) return;
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

export default router;
