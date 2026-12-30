import { Router } from "express";
import { db, sportsProvidersTable, providerSyncRunsTable, sportsTable, leaguesTable, teamsTable, eventsTable } from "@workspace/db";
import { and, desc, eq } from "drizzle-orm";
import { requirePermission } from "../middlewares/auth.middleware";
import { SPORTS_CATALOG } from "../lib/sports-provider";
import { SPORTS_PROVIDER_CANDIDATES } from "../lib/provider-registry";
import { getSportScoreMatches, SPORT_SCORE_DAILY_REQUEST_BUDGET, type SportScoreSport } from "../lib/sportscore-adapter";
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
      upcomingCacheSeconds: 1_800,
      dailyRequestBudget: SPORT_SCORE_DAILY_REQUEST_BUDGET,
      usage: "display_only",
      attribution: { text: "Powered by SportScore", url: "https://sportscore.com/" },
      warning: "Este endpoint es solo de visualización. El proceso interno aplica validación, correspondencia del evento y una espera de cinco minutos antes de liquidar resultados.",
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
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase().replace(/[^a-z0-9]+/g, "");
}
async function sportForCode(code: SportScoreSport) {
  const candidates = SPORT_SCORE_SLUGS[code];
  const rows = await db.select().from(sportsTable);
  return rows.find(row => candidates.includes(row.slug.toLowerCase())) ?? null;
}


type LeagueRecommendation = { name: string; country: string; reason: string };
const LEAGUE_RECOMMENDATIONS: Record<SportScoreSport, LeagueRecommendation[]> = {
  football: [
    { name: "Premier League", country: "Inglaterra", reason: "Competición internacional de máxima audiencia" },
    { name: "LaLiga", country: "España", reason: "Competición europea de gran seguimiento" },
    { name: "UEFA Champions League", country: "Europa", reason: "Torneo continental de clubes" },
    { name: "UEFA Europa League", country: "Europa", reason: "Torneo continental de clubes" },
    { name: "Serie A", country: "Italia", reason: "Primera división nacional" },
    { name: "Bundesliga", country: "Alemania", reason: "Primera división nacional" },
    { name: "Ligue 1", country: "Francia", reason: "Primera división nacional" },
    { name: "Primeira Liga", country: "Portugal", reason: "Primera división nacional" },
    { name: "Eredivisie", country: "Países Bajos", reason: "Primera división nacional" },
    { name: "Major League Soccer", country: "Estados Unidos", reason: "Liga con creciente seguimiento internacional" },
    { name: "Liga MX", country: "México", reason: "Competición destacada de Norteamérica" },
    { name: "Brasileirão Série A", country: "Brasil", reason: "Primera división sudamericana" },
    { name: "Copa Libertadores", country: "Sudamérica", reason: "Torneo continental de clubes" },
    { name: "Copa Sudamericana", country: "Sudamérica", reason: "Torneo continental de clubes" },
    { name: "Saudi Pro League", country: "Arabia Saudita", reason: "Liga con creciente exposición internacional" },
    { name: "Liga Profesional", country: "Argentina", reason: "Primera división nacional" },
    { name: "FA Cup", country: "Inglaterra", reason: "Copa nacional histórica" },
    { name: "Copa del Rey", country: "España", reason: "Copa nacional histórica" },
  ],
  basketball: [
    { name: "NBA", country: "Estados Unidos", reason: "Principal liga profesional de baloncesto" },
    { name: "WNBA", country: "Estados Unidos", reason: "Principal liga profesional femenina" },
    { name: "EuroLeague", country: "Europa", reason: "Principal competición europea de clubes" },
    { name: "EuroCup", country: "Europa", reason: "Competición europea de clubes" },
    { name: "NCAA", country: "Estados Unidos", reason: "Baloncesto universitario de gran seguimiento" },
    { name: "Liga ACB", country: "España", reason: "Primera división española" },
    { name: "Basketball Champions League", country: "Europa", reason: "Competición continental de clubes" },
  ],
  tennis: [
    { name: "ATP Tour", country: "Internacional", reason: "Circuito profesional masculino" },
    { name: "WTA Tour", country: "Internacional", reason: "Circuito profesional femenino" },
    { name: "Australian Open", country: "Australia", reason: "Torneo Grand Slam" },
    { name: "Roland-Garros", country: "Francia", reason: "Torneo Grand Slam" },
    { name: "Wimbledon", country: "Reino Unido", reason: "Torneo Grand Slam" },
    { name: "US Open", country: "Estados Unidos", reason: "Torneo Grand Slam" },
    { name: "Davis Cup", country: "Internacional", reason: "Competición internacional por equipos" },
    { name: "Billie Jean King Cup", country: "Internacional", reason: "Competición internacional por equipos" },
  ],
};

router.get("/sportscore/admin/competitions", requirePermission("events.manage"), async (req, res) => {
  const sport = typeof req.query.sport === "string" ? req.query.sport : "";
  const search = typeof req.query.search === "string" ? req.query.search.trim().slice(0, 80) : "";
  if (!SPORT_SCORE_SPORTS.has(sport as SportScoreSport)) {
    return res.status(400).json({ error: "SPORTSCORE_UNSUPPORTED_SPORT", message: "El catálogo de competiciones está disponible para fútbol, baloncesto y tenis en el proveedor actual." });
  }
  try {
    const code = sport as SportScoreSport;
    const sportRow = await sportForCode(code);
    if (!sportRow) return res.status(409).json({ error: "BETPRO_SPORT_NOT_CONFIGURED", message: "Registra primero el deporte correspondiente en BetPro." });
    const [stored, feed] = await Promise.all([
      db.select().from(leaguesTable).where(eq(leaguesTable.sportId, sportRow.id)).orderBy(leaguesTable.name),
      getSportScoreMatches(code, 50),
    ]);
    const normalize = (value: string) => normalizedName(value).replace(/[^a-z0-9]+/g, " ").trim();
    const storedByName = new Map(stored.map(row => [normalize(row.name), row]));
    const recommendationByName = new Map(LEAGUE_RECOMMENDATIONS[code].map(row => [normalize(row.name), row]));
    const matchCounts = new Map<string, number>();
    for (const match of feed.matches) {
      if (match.competition) {
        const key = normalize(match.competition);
        matchCounts.set(key, (matchCounts.get(key) ?? 0) + 1);
      }
    }
    const names = new Set<string>([
      ...LEAGUE_RECOMMENDATIONS[code].map(row => row.name),
      ...stored.map(row => row.name),
      ...feed.matches.map(match => match.competition).filter((name): name is string => Boolean(name)),
    ]);
    const competitions = [...names].map(name => {
      const key = normalize(name);
      const saved = storedByName.get(key);
      const recommendation = recommendationByName.get(key);
      const matchCount = matchCounts.get(key) ?? 0;
      return {
        name,
        country: saved?.country ?? recommendation?.country ?? "Por identificar",
        leagueId: saved?.id ?? null,
        selected: Boolean(saved?.sportScoreSelected),
        recommended: Boolean(recommendation),
        recommendationReason: recommendation?.reason ?? null,
        sourceAvailable: matchCount > 0,
        availableMatches: matchCount,
      };
    }).filter(item => !search || normalize(item.name).includes(normalize(search)) || normalize(item.country).includes(normalize(search)))
      .sort((a, b) => Number(b.selected) - Number(a.selected) || Number(b.recommended) - Number(a.recommended) || a.name.localeCompare(b.name));
    return res.json({
      provider: "SportScore",
      sport: code,
      competitions,
      matches: feed.matches,
      selectedCount: stored.filter(row => row.sportScoreSelected).length,
      sourceWindow: "Partidos disponibles en el feed actual (hoy y mañana)",
      catalogNote: "Las sugerencias son una selección editorial de competiciones reconocidas; no representan estadísticas de búsquedas ni garantizan que SportScore ofrezca sus partidos.",
      attribution: { text: "Powered by SportScore", url: "https://sportscore.com/" },
    });
  } catch (error) {
    req.log.warn({ err: error, sport, search }, "SportScore competition catalogue failed");
    return res.status(502).json({ error: "SPORTSCORE_CATALOG_UNAVAILABLE", message: "No se pudo consultar el catálogo de competiciones." });
  }
});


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
    // Include completed fixtures so the scheduled finality verifier can start or resume its five-minute grace window.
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
      // A provider correction after suspension is an incident for administrator review.
      // Never overwrite the stored score or settled financial records from the provider.
      if (event.status === "suspended" && match.status === "finished"
        && match.homeScore !== null && match.awayScore !== null
        && (event.homeScore !== match.homeScore || event.awayScore !== match.awayScore)) {
        let metadata: Record<string, unknown> = {};
        try {
          const parsed = JSON.parse(event.sportDetails ?? "{}");
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) metadata = parsed;
          else metadata = { sourceDetails: event.sportDetails };
        } catch { metadata = { sourceDetails: event.sportDetails }; }
        const prior = Array.isArray(metadata.providerResultReviews) ? metadata.providerResultReviews : [];
        const review = {
          provider: "SportScore",
          reportedHomeScore: match.homeScore,
          reportedAwayScore: match.awayScore,
          storedHomeScore: event.homeScore,
          storedAwayScore: event.awayScore,
          detectedAt: new Date().toISOString(),
        };
        const next = [...prior.filter((item: any) =>
          item?.reportedHomeScore !== review.reportedHomeScore
          || item?.reportedAwayScore !== review.reportedAwayScore), review].slice(-10);
        const [incident] = await db.update(eventsTable).set({
          sportDetails: JSON.stringify({ ...metadata, providerResultReviews: next }),
          updatedAt: new Date(),
        }).where(and(eq(eventsTable.id, event.id), eq(eventsTable.status, "suspended"))).returning({ id: eventsTable.id });
        if (incident) updated++;
        continue;
      }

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
      const [saved] = await db.update(eventsTable).set(updates)
        .where(and(eq(eventsTable.id, event.id), eq(eventsTable.status, event.status)))
        .returning({ id: eventsTable.id });
      if (!saved) continue;
      updated++;
      if (updates.homeScore !== undefined || updates.awayScore !== undefined) scoreUpdates++;
    }
    if (updated > 0) await writeAudit(db, {
      action: "sync_sportscore_events", entityType: "sport", entityId: sportRow.id, performedBy: req.userId!,
      details: JSON.stringify({ sport, updated, scoreUpdates, awaitingManualSettlement }),
    });
    return res.json({
      sport, updated, scoreUpdates, awaitingManualSettlement,
      message: "Marcadores y estados actualizados. Los resultados finales quedan suspendidos durante cinco minutos de verificación; los mercados resolubles se liquidan automáticamente y los demás pasan a revisión administrativa.",
    });
  } catch (error) {
    req.log.error({ err: error, sport }, "SportScore event refresh failed");
    return res.status(502).json({ error: "SPORTSCORE_SYNC_FAILED", message: "No se pudieron actualizar los partidos importados." });
  }
});

router.post("/sportscore/admin/leagues", requirePermission("events.manage"), async (req, res) => {
  const sport = req.body?.sport;
  const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
  const country = typeof req.body?.country === "string" ? req.body.country.trim() : "Internacional";
  const selected = req.body?.selected;
  if (!SPORT_SCORE_SPORTS.has(sport) || !name || name.length > 120 || !country || country.length > 60 || typeof selected !== "boolean") return res.status(400).json({ error: "Datos de liga no válidos." });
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
    const [created] = await db.insert(leaguesTable).values({ name, sportId: sportRow.id, country, isActive: true, sportScoreSelected: true }).returning();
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
