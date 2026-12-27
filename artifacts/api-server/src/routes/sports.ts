import { Router } from "express";
import { db, sportsTable, leaguesTable, teamsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { requirePermission } from "../middlewares/auth.middleware";
import { validateIdParam, parseId, cleanString } from "../lib/input";
import { describeDbError } from "../lib/db-errors";
import type { Response } from "express";
import { writeAudit } from "../lib/audit";


const router = Router();
router.param("id", validateIdParam);

// API-Football queda retirado del flujo operativo. Se conserva el endpoint de estado
// para clientes antiguos, pero no se realizan llamadas ni se modifican cuotas.
router.get("/provider/status", requirePermission("events.manage"), async (_req, res) => {
  return res.json({
    provider: "API-Football",
    configured: false,
    enabled: false,
    status: "retired",
    message: "Proveedor retirado. La sincronización multideporte se gestionará desde /api/providers.",
  });
});

router.post("/provider/sync", requirePermission("events.manage"), async (_req, res) => {
  return res.status(410).json({
    error: "API_FOOTBALL_PROVIDER_RETIRED",
    message: "API-Football ya no está habilitado. No se han enviado solicitudes al proveedor.",
  });
});

function handleDbError(err: unknown, res: Response, operation: "write" | "delete" = "write"): boolean {
  const described = describeDbError(err, operation);
  if (!described) return false;
  res.status(described.status).json({ error: described.error });
  return true;
}

// GET /api/sports
router.get("/", async (req, res) => {
  try {
    const sports = await db.select().from(sportsTable).orderBy(sportsTable.name);
    return res.json(sports);
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// POST /api/sports
router.post("/", requirePermission("events.manage"), async (req, res) => {
  try {
    const name = cleanString(req.body?.name, 1, 60);
    const slug = cleanString(req.body?.slug, 1, 60);
    const icon = cleanString(req.body?.icon, 1, 30);
    const isActive = req.body?.isActive === undefined ? true : req.body.isActive;
    if (!name || !slug || !icon) return res.status(400).json({ error: "name, slug e icon son requeridos" });
    if (!/^[a-z0-9-]+$/.test(slug)) return res.status(400).json({ error: "El slug solo admite minúsculas, números y guiones" });
    if (typeof isActive !== "boolean") return res.status(400).json({ error: "isActive debe ser verdadero o falso" });
    const sport = await db.transaction(async (tx) => {
      const [created] = await tx.insert(sportsTable).values({ name, slug, icon, isActive }).returning();
      await writeAudit(tx, { action: "create_sport", entityType: "sport", entityId: created.id, performedBy: req.userId!, details: created.name });
      return created;
    });
    return res.status(201).json(sport);
  } catch (err) {
    if (handleDbError(err, res)) return;
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// GET /api/sports/:id
router.get("/:id", async (req, res) => {
  try {
    const [sport] = await db.select().from(sportsTable).where(eq(sportsTable.id, parseInt(req.params.id as string))).limit(1);
    if (!sport) return res.status(404).json({ error: "Deporte no encontrado" });
    return res.json(sport);
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// PATCH /api/sports/:id
router.patch("/:id", requirePermission("events.manage"), async (req, res) => {
  try {
    const { name, icon, isActive } = req.body ?? {};
    const updates: Record<string, unknown> = {};
    if (name !== undefined) {
      const clean = cleanString(name, 1, 60);
      if (!clean) return res.status(400).json({ error: "Nombre no válido" });
      updates.name = clean;
    }
    if (icon !== undefined) {
      const clean = cleanString(icon, 1, 30);
      if (!clean) return res.status(400).json({ error: "Ícono no válido" });
      updates.icon = clean;
    }
    if (isActive !== undefined) {
      if (typeof isActive !== "boolean") return res.status(400).json({ error: "isActive debe ser verdadero o falso" });
      updates.isActive = isActive;
    }
    if (Object.keys(updates).length === 0) return res.status(400).json({ error: "No hay cambios que aplicar" });
    const sport = await db.transaction(async (tx) => {
      const [updated] = await tx.update(sportsTable).set(updates).where(eq(sportsTable.id, parseId(req.params.id)!)).returning();
      if (updated) await writeAudit(tx, { action: "update_sport", entityType: "sport", entityId: updated.id, performedBy: req.userId!, details: JSON.stringify(updates) });
      return updated;
    });
    if (!sport) return res.status(404).json({ error: "Deporte no encontrado" });
    return res.json(sport);
  } catch (err) {
    if (handleDbError(err, res)) return;
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// DELETE /api/sports/:id
router.delete("/:id", requirePermission("events.manage"), async (req, res) => {
  try {
    const sportId = parseId(req.params.id)!;
    await db.transaction(async (tx) => {
      await tx.delete(sportsTable).where(eq(sportsTable.id, sportId));
      await writeAudit(tx, { action: "delete_sport", entityType: "sport", entityId: sportId, performedBy: req.userId!, details: "Deporte eliminado" });
    });
    return res.json({ message: "Deporte eliminado" });
  } catch (err) {
    if (handleDbError(err, res, "delete")) return;
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

// GET /api/leagues
router.get("/leagues/all", async (req, res) => {
  try {
    const sportId = req.query.sportId ? parseInt(req.query.sportId as string) : undefined;
    let query = db.select().from(leaguesTable).$dynamic();
    if (sportId) query = query.where(eq(leaguesTable.sportId, sportId));
    const leagues = await query.orderBy(leaguesTable.name);
    // Attach sport
    const sports = await db.select().from(sportsTable);
    const sportMap = Object.fromEntries(sports.map(s => [s.id, s]));
    return res.json(leagues.map(l => ({ ...l, sport: sportMap[l.sportId] })));
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

export default router;
