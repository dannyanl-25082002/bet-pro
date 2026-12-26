import { Router } from "express";
import { db, favoritesTable, eventsTable, sportsTable, leaguesTable, teamsTable } from "@workspace/db";
import { and, eq, desc } from "drizzle-orm";
import { requireAuth } from "../middlewares/auth.middleware";
import { validateIdParam } from "../lib/input";

const router = Router();
router.param("eventId", validateIdParam);

async function enrich(event: typeof eventsTable.$inferSelect) {
  const [sport] = await db.select().from(sportsTable).where(eq(sportsTable.id, event.sportId)).limit(1);
  const [league] = await db.select().from(leaguesTable).where(eq(leaguesTable.id, event.leagueId)).limit(1);
  const [homeTeam] = await db.select().from(teamsTable).where(eq(teamsTable.id, event.homeTeamId)).limit(1);
  const [awayTeam] = await db.select().from(teamsTable).where(eq(teamsTable.id, event.awayTeamId)).limit(1);
  return { ...event, sport, league, homeTeam, awayTeam };
}

router.get("/", requireAuth, async (req, res) => {
  try {
    const favorites = await db.select().from(favoritesTable)
      .where(eq(favoritesTable.userId, req.userId!))
      .orderBy(desc(favoritesTable.createdAt));
    const events = await Promise.all(favorites.map(async (favorite) => {
      const [event] = await db.select().from(eventsTable).where(eq(eventsTable.id, favorite.eventId)).limit(1);
      return event ? enrich(event) : null;
    }));
    return res.json((await Promise.all(events)).filter(Boolean));
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

router.post("/", requireAuth, async (req, res) => {
  try {
    const eventId = Number(req.body.eventId);
    if (!Number.isInteger(eventId) || eventId <= 0) return res.status(400).json({ error: "Evento inválido" });
    const [event] = await db.select().from(eventsTable).where(eq(eventsTable.id, eventId)).limit(1);
    if (!event) return res.status(404).json({ error: "Evento no encontrado" });
    const [favorite] = await db.insert(favoritesTable)
      .values({ userId: req.userId!, eventId })
      .onConflictDoNothing()
      .returning();
    const existing = favorite ?? (await db.select().from(favoritesTable).where(and(eq(favoritesTable.userId, req.userId!), eq(favoritesTable.eventId, eventId))).limit(1))[0];
    return res.status(201).json(existing);
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

router.delete("/:eventId", requireAuth, async (req, res) => {
  try {
    await db.delete(favoritesTable).where(and(eq(favoritesTable.userId, req.userId!), eq(favoritesTable.eventId, Number(req.params.eventId))));
    return res.json({ message: "Evento eliminado de favoritos" });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "Error interno" });
  }
});

export default router;