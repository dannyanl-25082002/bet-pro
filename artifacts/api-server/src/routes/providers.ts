import { Router } from "express";
import { db, sportsProvidersTable, providerSyncRunsTable, sportsTable, leaguesTable, teamsTable, eventsTable } from "@workspace/db";
import { and, desc, eq } from "drizzle-orm";
import { requirePermission } from "../middlewares/auth.middleware";
import { SPORTS_CATALOG } from "../lib/sports-provider";
import { SPORTS_PROVIDER_CANDIDATES } from "../lib/provider-registry";
import { getSportScoreMatches, type SportScoreSport } from "../lib/sportscore-adapter";
import { writeAudit } from "../lib/audit";

const router = Router();
const SPORT_SCORE_SPORTS = new Set<SportScoreSport>(["football", "basketball", "tennis"]);

// The catalog is public metadata; provider configuration and operational status are staff-only.
router.get("/catalog", (_req, res) => res.json(SPORTS_CATALOG));

// Candidate sources are informational only. They are not registered, enabled, or polled by this endpoint.
router.get("/candidates", requirePermission("events.manage"), (_req, res) => {
  return res.json({
    data: SPORTS_PROVIDER_CANDIDATES.map(candidate => ({
      ...candidate,
      supportedSports: candidate.supportedSports,
      activationAllowed: false,
    })),
    message: "Los candidatos no están habilitados. La activación requiere revisión comercial, autorización de apuestas y jurisdicción.",
  });
});

// Read-only public score feed. No events, odds, bets, wallets or settlement records are written.
router.get("/sportscore/matches", async (req, res) => {
  const sport = typeof req.query.sport === "string" ? req.query.sport : "";
  if (!SPORT_SCORE_SPORTS.has(sport as SportScoreSport)) {
    return res.status(400).json({
      error: "SPORTSCORE_UNSUPPORTED_SPORT",
      message: "SportScore solo ofrece fútbol, baloncesto y tenis para este proyecto.",
    });
  }
  const rawLimit = req.query.limit === undefined ? 30 : Number(req.query.limit);
  if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 50) {
    return res.status(400).json({ error: "SPORTSCORE_INVALID_LIMIT", message: "limit debe estar entre 1 y 50." });
  }

  try {
    const result = await getSportScoreMatches(sport as SportScoreSport, rawLimit);
    return res.json({
      provider: "SportScore",
      sport,
      data: result.matches,
      cachedAt: result.cachedAt,
      cacheHit: result.cacheHit,
      cacheSeconds: 60,
      usage: "display_only",
      attribution: { text: "Powered by SportScore", url: "https://sportscore.com/" },
      warning: "Datos informativos. No utilizar para crear cuotas, aceptar apuestas ni liquidar resultados.",
    });
  } catch (error) {
    req.log.warn({ err: error, sport }, "SportScore feed request failed");
    return res.status(502).json({
      error: "SPORTSCORE_UPSTREAM_UNAVAILABLE",
      message: "SportScore no está disponible temporalmente. Los eventos y las cuotas existentes no se han modificado.",
    });
  }
});


const SPORT_SCORE_SLUGS: Record<SportScoreSport, string[]> = {
  football: ["futbol", "football", "soccer"],
  basketball: ["baloncesto", "basketball"],
  tennis: ["tenis", "tennis"],
};
function externalEventKey(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) { hash ^= value.charCodeAt(i); hash = Math.imul(hash, 16777619); }
  return (hash >>> 1) || 1;
}
function normalizedName(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLocaleLowerCase();
}
async function sportForCode(code: SportScoreSport) {
  const candidates = SPORT_SCORE_SLUGS[code];
  const rows = await db.select().from(sportsTable);
  return rows.find(row => candidates.includes(row.slug.toLowerCase())) ?? null;
}

// El panel descubre competiciones, pero solo las ligas activadas en BetPro pueden importar partidos.
router.get("/sportscore/admin/matches", requirePermission("events.manage"), async (req, res) => {
  const sport = typeof req.query.sport === "string" ? req.query.sport : "";
  if (!SPORT_SCORE_SPORTS.has(sport as SportScoreSport)) return res.status(400).json({ error: "SPORTSCORE_UNSUPPORTED_SPORT" });
  try {
    const sportRow = await sportForCode(sport as SportScoreSport);
    if (!sportRow) return res.status(409).json({ error: "BETPRO_SPORT_NOT_CONFIGURED", message: "Registra primero el deporte correspondiente en BetPro." });
    const result = await getSportScoreMatches(sport as SportScoreSport, 50);
    const leagues = await db.select().from(leaguesTable).where(eq(leaguesTable.sportId, sportRow.id)).orderBy(leaguesTable.name);
    const selectedNames = new Set(leagues.filter(row => row.sportScoreSelected).map(row => normalizedName(row.name)));
    const competitions = [...new Set(result.matches.map(match => match.competition).filter((name): name is string => Boolean(name)))]
      .sort((a, b) => a.localeCompare(b))
      .map(name => ({ name, selected: selectedNames.has(normalizedName(name)), league: leagues.find(row => normalizedName(row.name) === normalizedName(name)) ?? null }));
    return res.json({ provider: "SportScore", sport, matches: result.matches, competitions, selectedLeagues: leagues.filter(row => row.sportScoreSelected), cachedAt: result.cachedAt, attribution: { text: "Powered by SportScore", url: "https://sportscore.com/" } });
  } catch (error) {
    req.log.warn({ err: error, sport }, "SportScore admin discovery failed");
    return res.status(502).json({ error: "SPORTSCORE_UPSTREAM_UNAVAILABLE", message: "No se pudieron consultar los partidos." });
  }
});


router.post("/sportscore/admin/sync", requirePermission("events.manage"), async (req, res) => {
  const sport = req.body?.sport;
  if (!SPORT_SCORE_SPORTS.has(sport)) return res.status(400).json({ error: "SPORTSCORE_UNSUPPORTED_SPORT" });
  try {
    const sportRow = await sportForCode(sport as SportScoreSport);
    if (!sportRow) return res.status(409).json({ error: "BETPRO_SPORT_NOT_CONFIGURED" });
    const selectedLeagues = await db.select().from(leaguesTable)
      .where(and(eq(leaguesTable.sportId, sportRow.id), eq(leaguesTable.sportScoreSelected, true)));
    const selectedLeagueIds = new Set(selectedLeagues.map(league => league.id));
    if (selectedLeagueIds.size === 0) return res.status(409).json({ error: "NO_SELECTED_LEAGUES", message: "Selecciona al menos una liga antes de actualizar sus partidos." });
    // Include completed fixtures here so imported events can be suspended for manual review.
    const feed = await getSportScoreMatches(sport as SportScoreSport, 50, Date.now(), true);
    const importedEvents = await db.select().from(eventsTable).where(eq(eventsTable.sportId, sportRow.id));
    const eventByExternalKey = new Map<number, typeof eventsTable.$inferSelect>(importedEvents.filter(event => event.externalId !== null).map(event => [event.externalId!, event] as const));
    let updated = 0;
    let scoreUpdates = 0;
    let awaitingManualSettlement = 0;
    for (const match of feed.matches) {
      if (!match.competition || !match.startsAt) continue;
      const league = selectedLeagues.find(item => normalizedName(item.name) === normalizedName(match.competition!));
      if (!league) continue;
      const event = eventByExternalKey.get(externalEventKey(sport + ":" + match.externalId));
      if (!event || !selectedLeagueIds.has(event.leagueId) || event.status === "finished" || event.status === "cancelled") continue;
      const updates: Record<string, unknown> = { updatedAt: new Date() };
      if (match.homeScore !== null && event.homeScore !== match.homeScore) updates.homeScore = match.homeScore;
      if (match.awayScore !== null && event.awayScore !== match.awayScore) updates.awayScore = match.awayScore;
      if (["finished", "cancelled", "suspended"].includes(match.status)) {
        if (event.status === "upcoming" || event.status === "live") {
          updates.status = "suspended";
          awaitingManualSettlement++;
        }
      } else if (match.status === "live" && event.status === "upcoming") {
        updates.status = "live";
      }
      const changed = Object.keys(updates).length > 1;
      if (!changed) continue;
      await db.update(eventsTable).set(updates).where(eq(eventsTable.id, event.id));
      updated++;
      if (updates.homeScore !== undefined || updates.awayScore !== undefined) scoreUpdates++;
    }
    if (updated > 0) await writeAudit(db, {
      action: "sync_sportscore_events", entityType: "sport", entityId: sportRow.id, performedBy: req.userId!,
      details: JSON.stringify({ sport, updated, scoreUpdates, awaitingManualSettlement }),
    });
    return res.json({
      sport, updated, scoreUpdates, awaitingManualSettlement,
      message: "Marcadores y estados actualizados. Los partidos finalizados o cancelados quedan suspendidos para revisión; no se liquida ninguna apuesta automáticamente.",
    });
  } catch (error) {
    req.log.error({ err: error, sport }, "SportScore event refresh failed");
    return res.status(502).json({ error: "SPORTSCORE_SYNC_FAILED", message: "No se pudieron actualizar los partidos importados." });
  }
});

router.post("/sportscore/admin/leagues", requirePermission("events.manage"), async (req, res) => {
  const sport = req.body?.sport;
  const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
  const selected = req.body?.selected;
  if (!SPORT_SCORE_SPORTS.has(sport) || !name || name.length > 120 || typeof selected !== "boolean") return res.status(400).json({ error: "Datos de liga no válidos." });
  try {
    const sportRow = await sportForCode(sport as SportScoreSport);
    if (!sportRow) return res.status(409).json({ error: "BETPRO_SPORT_NOT_CONFIGURED" });
    const existing = await db.select().from(leaguesTable).where(eq(leaguesTable.sportId, sportRow.id));
    const league = existing.find(row => normalizedName(row.name) === normalizedName(name));
    if (league) {
      const [updated] = await db.update(leaguesTable).set({ sportScoreSelected: selected }).where(eq(leaguesTable.id, league.id)).returning();
      await writeAudit(db, { action: selected ? "select_sportscore_league" : "deselect_sportscore_league", entityType: "league", entityId: league.id, performedBy: req.userId!, details: name + " (" + sport + ")" });
      return res.json(updated);
    }
    if (!selected) return res.status(404).json({ error: "La liga todavía no está registrada en BetPro." });
    const [created] = await db.insert(leaguesTable).values({ name, sportId: sportRow.id, country: "Internacional", isActive: true, sportScoreSelected: true }).returning();
    await writeAudit(db, { action: "select_sportscore_league", entityType: "league", entityId: created.id, performedBy: req.userId!, details: name + " (" + sport + ")" });
    return res.status(201).json(created);
  } catch (error) {
    req.log.error({ err: error }, "Unable to save selected SportScore league");
    return res.status(500).json({ error: "No se pudo guardar la selección de liga." });
  }
});

router.post("/sportscore/admin/import", requirePermission("events.manage"), async (req, res) => {
  const sport = req.body?.sport;
  const externalId = typeof req.body?.externalId === "string" ? req.body.externalId.trim() : "";
  const leagueId = Number(req.body?.leagueId);
  if (!SPORT_SCORE_SPORTS.has(sport) || !externalId || externalId.length > 180 || !Number.isSafeInteger(leagueId) || leagueId <= 0) return res.status(400).json({ error: "Datos de importación no válidos." });
  try {
    const sportRow = await sportForCode(sport as SportScoreSport);
    if (!sportRow) return res.status(409).json({ error: "BETPRO_SPORT_NOT_CONFIGURED" });
    const [league] = await db.select().from(leaguesTable).where(and(eq(leaguesTable.id, leagueId), eq(leaguesTable.sportId, sportRow.id), eq(leaguesTable.sportScoreSelected, true))).limit(1);
    if (!league) return res.status(403).json({ error: "La liga no está seleccionada. Actívala antes de importar partidos." });
    const feed = await getSportScoreMatches(sport as SportScoreSport, 50);
    const match = feed.matches.find(row => row.externalId === externalId);
    if (!match) return res.status(404).json({ error: "El partido ya no está disponible. Actualiza la lista." });
    if (!match.competition || normalizedName(match.competition) !== normalizedName(league.name)) return res.status(403).json({ error: "El partido no pertenece a la liga seleccionada." });
    if (!match.startsAt) return res.status(422).json({ error: "El proveedor no ofrece una fecha válida para este partido." });
    if (match.status !== "live" && (match.status !== "upcoming" || Date.parse(match.startsAt) < Date.now())) {
      return res.status(422).json({ error: "Solo se pueden importar partidos próximos o que estén en directo." });
    }

    const [existingHome] = await db.select().from(teamsTable).where(and(eq(teamsTable.sportId, sportRow.id), eq(teamsTable.leagueId, league.id), eq(teamsTable.name, match.home))).limit(1);
    const [existingAway] = await db.select().from(teamsTable).where(and(eq(teamsTable.sportId, sportRow.id), eq(teamsTable.leagueId, league.id), eq(teamsTable.name, match.away))).limit(1);
    const [home] = existingHome ? [existingHome] : await db.insert(teamsTable).values({ name: match.home, sportId: sportRow.id, leagueId: league.id, country: "Internacional", logoUrl: match.homeLogo }).returning();
    const [away] = existingAway ? [existingAway] : await db.insert(teamsTable).values({ name: match.away, sportId: sportRow.id, leagueId: league.id, country: "Internacional", logoUrl: match.awayLogo }).returning();
    const externalKey = externalEventKey(sport + ":" + externalId);
    const [duplicate] = await db.select().from(eventsTable).where(eq(eventsTable.externalId, externalKey)).limit(1);
    if (duplicate) {
      if (duplicate.sportId !== sportRow.id || duplicate.leagueId !== league.id || duplicate.homeTeamId !== home.id || duplicate.awayTeamId !== away.id) return res.status(409).json({ error: "Conflicto de identificador externo; no se creó un duplicado." });
      return res.json({ event: duplicate, alreadyImported: true, message: "Este partido ya fue importado." });
    }
    const status = match.status === "live" ? "live" : ["finished", "cancelled", "suspended"].includes(match.status) ? "suspended" : "upcoming";
    const [event] = await db.insert(eventsTable).values({
      externalId: externalKey, sportId: sportRow.id, leagueId: league.id, homeTeamId: home.id, awayTeamId: away.id,
      startTime: new Date(match.startsAt), status, homeScore: match.homeScore, awayScore: match.awayScore, isFeatured: false,
    }).returning();
    await writeAudit(db, { action: "import_sportscore_event", entityType: "event", entityId: event.id, performedBy: req.userId!, details: match.home + " vs " + match.away + " · " + league.name + " · " + externalId });
    return res.status(201).json({ event, alreadyImported: false, message: "Partido importado como borrador. Configura mercados y cuotas para publicarlo." });
  } catch (error) {
    req.log.error({ err: error, sport, externalId }, "SportScore event import failed");
    return res.status(500).json({ error: "No se pudo importar el partido." });
  }
});

router.get("/", requirePermission("events.manage"), async (req, res) => {
  try {
    const providers = await db.select().from(sportsProvidersTable).orderBy(sportsProvidersTable.name);
    const result = await Promise.all(providers.map(async provider => {
      const [lastRun] = await db.select().from(providerSyncRunsTable)
        .where(eq(providerSyncRunsTable.providerId, provider.id))
        .orderBy(desc(providerSyncRunsTable.startedAt)).limit(1);
      return { ...provider, lastRun: lastRun ?? null };
    }));
    return res.json({ data: result });
  } catch (error) {
    req.log.error({ err: error }, "Unable to read sports provider registry");
    return res.status(500).json({ error: "No se pudo consultar el registro de proveedores" });
  }
});

export default router;
