import {
  db, settingsTable, sportsTable, leaguesTable, teamsTable, eventsTable, marketsTable, oddsTable,
} from "@workspace/db";
import { and, eq, sql } from "drizzle-orm";

const BASE_URL = "https://v3.football.api-sports.io";
const STATE_KEY = "api_football_quota_state";
const DAILY_BUDGET = 90;
const ODDS_FIXTURES_PER_SYNC = Math.min(8, Math.max(0, Number(process.env.API_FOOTBALL_ODDS_FIXTURES_PER_SYNC) || 5));
// API-Football actualiza las cuotas prepartido cada 3 horas; no consultarlas con mayor frecuencia.
const SYNC_INTERVAL_MS = Math.max(3 * 60 * 60 * 1000, Number(process.env.API_FOOTBALL_SYNC_INTERVAL_MS) || 3 * 60 * 60 * 1000);
const MAX_FIXTURES_PER_SYNC = 300;

type ProviderResponse<T> = { response?: T[]; errors?: Record<string, unknown> | unknown[]; results?: number };
type Fixture = {
  fixture: { id: number; date: string; status: { short: string } };
  league: { id: number; name: string; country?: string | null; logo?: string | null };
  teams: {
    home: { id: number; name: string; logo?: string | null };
    away: { id: number; name: string; logo?: string | null };
  };
  goals?: { home: number | null; away: number | null };
};
type ProviderOdd = { bookmakers?: Array<{ bets?: Array<{ name: string; values?: Array<{ value: string; odd: string }> }> }> };

type QuotaState = { date: string; used: number; lastSyncAt: string | null; lastError: string | null; importedFixtures: number };

function todayUtc() { return new Date().toISOString().slice(0, 10); }
function emptyState(): QuotaState { return { date: todayUtc(), used: 0, lastSyncAt: null, lastError: null, importedFixtures: 0 }; }

async function readState(): Promise<QuotaState> {
  const [row] = await db.select().from(settingsTable).where(eq(settingsTable.key, STATE_KEY)).limit(1);
  if (!row) return emptyState();
  try {
    const parsed = JSON.parse(row.value) as Partial<QuotaState>;
    return parsed.date === todayUtc()
      ? { ...emptyState(), ...parsed, used: Number(parsed.used) || 0 }
      : emptyState();
  } catch { return emptyState(); }
}

async function reserveCall(): Promise<void> {
  await db.transaction(async tx => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(731942, 12017)`);
    const [row] = await tx.select().from(settingsTable).where(eq(settingsTable.key, STATE_KEY)).limit(1);
    let state = emptyState();
    if (row) {
      try {
        const saved = JSON.parse(row.value) as Partial<QuotaState>;
        if (saved.date === todayUtc()) state = { ...state, ...saved, used: Number(saved.used) || 0 };
      } catch { /* malformed state is reset safely */ }
    }
    if (state.used >= DAILY_BUDGET) throw new Error("API_FOOTBALL_DAILY_BUDGET_REACHED");
    state.used += 1;
    const value = JSON.stringify(state);
    if (row) await tx.update(settingsTable).set({ value, updatedAt: new Date() }).where(eq(settingsTable.key, STATE_KEY));
    else await tx.insert(settingsTable).values({ key: STATE_KEY, value });
  });
}

async function updateState(patch: Partial<QuotaState>) {
  await db.transaction(async tx => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(731942, 12017)`);
    const [row] = await tx.select().from(settingsTable).where(eq(settingsTable.key, STATE_KEY)).limit(1);
    let state = emptyState();
    if (row) {
      try {
        const saved = JSON.parse(row.value) as Partial<QuotaState>;
        if (saved.date === todayUtc()) state = { ...state, ...saved, used: Number(saved.used) || 0 };
      } catch { /* reset malformed state */ }
    }
    const value = JSON.stringify({ ...state, ...patch, date: todayUtc() });
    if (row) await tx.update(settingsTable).set({ value, updatedAt: new Date() }).where(eq(settingsTable.key, STATE_KEY));
    else await tx.insert(settingsTable).values({ key: STATE_KEY, value });
  });
}

function safeProviderError(value: unknown): string {
  const entries = Array.isArray(value)
    ? value.map((item, index) => [String(index), item] as const)
    : value && typeof value === "object"
      ? Object.entries(value as Record<string, unknown>)
      : [["provider", value] as const];
  const summary = entries.slice(0, 4).map(([key, detail]) => {
    const safeKey = String(key).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32) || "provider";
    const safeValue = String(detail ?? "unknown")
      .replace(/(?:api[-_ ]?key|authorization|token|secret)\s*[:=]\s*[^,;\s]+/gi, "[redacted]")
      .replace(/[\r\n\t]+/g, " ")
      .slice(0, 140);
    return `${safeKey}:${safeValue}`;
  });
  return summary.join("; ").slice(0, 500) || "unspecified provider error";
}

async function apiGet<T>(path: string, params: Record<string, string> = {}): Promise<T[]> {
  const key = process.env.API_FOOTBALL_KEY?.trim();
  if (!key) throw new Error("API_FOOTBALL_KEY_MISSING");

  // Construir la query con URLSearchParams evita que los filtros se pierdan
  // por concatenación manual o por caracteres especiales.
  const url = new URL(path.startsWith("/") ? path.slice(1) : path, BASE_URL + "/");
  for (const [name, rawValue] of Object.entries(params)) {
    const value = String(rawValue ?? "").trim();
    if (!value) throw new Error(`API_FOOTBALL_INVALID_PARAMETER: ${name}`);
    url.searchParams.set(name, value);
  }
  await reserveCall();
  const response = await fetch(url, {
    headers: { "x-apisports-key": key, accept: "application/json" },
    signal: AbortSignal.timeout(20_000),
  });
  let body: ProviderResponse<T> | null = null;
  try { body = await response.json() as ProviderResponse<T>; } catch { /* provider may return non-JSON */ }
  if (!response.ok) {
    const detail = body?.errors ? safeProviderError(body.errors) : response.statusText || "no response details";
    throw new Error(`API_FOOTBALL_HTTP_${response.status}: ${detail}`);
  }
  if (body?.errors && (Array.isArray(body.errors) ? body.errors.length : Object.keys(body.errors).length)) {
    throw new Error(`API_FOOTBALL_PROVIDER_ERROR: ${safeProviderError(body.errors)}`);
  }
  return Array.isArray(body?.response) ? body.response : [];
}

function fixtureStatus(short: string): "upcoming" | "live" | "suspended" {
  if (["1H", "HT", "2H", "ET", "BT", "P", "LIVE"].includes(short)) return "live";
  if (["FT", "AET", "PEN", "CANC", "ABD", "AWD", "WO", "PST"].includes(short)) return "suspended";
  return "upcoming";
}

async function upsertFootballSport() {
  const [byExternal] = await db.select().from(sportsTable).where(eq(sportsTable.externalId, 1)).limit(1);
  if (byExternal) return byExternal;
  const [bySlug] = await db.select().from(sportsTable).where(eq(sportsTable.slug, "futbol")).limit(1);
  if (bySlug) {
    const [updated] = await db.update(sportsTable).set({ externalId: 1, name: "Fútbol", icon: "⚽", isActive: true })
      .where(eq(sportsTable.id, bySlug.id)).returning();
    return updated;
  }
  const [created] = await db.insert(sportsTable).values({
    name: "Fútbol", slug: "futbol", icon: "⚽", externalId: 1, isActive: true,
  }).returning();
  return created;
}

async function upsertLeague(sportId: number, fixture: Fixture) {
  const league = fixture.league;
  const [row] = await db.insert(leaguesTable).values({
    externalId: league.id, name: league.name, sportId,
    country: league.country || "Internacional", logoUrl: league.logo || null, isActive: true,
  }).onConflictDoUpdate({
    target: leaguesTable.externalId,
    set: { name: league.name, sportId, country: league.country || "Internacional", logoUrl: league.logo || null, isActive: true },
  }).returning();
  return row;
}

async function upsertTeam(sportId: number, leagueId: number, team: Fixture["teams"]["home"], country: string) {
  const [row] = await db.insert(teamsTable).values({
    externalId: team.id, name: team.name, sportId, leagueId,
    country: country || "Internacional", logoUrl: team.logo || null, isActive: true,
  }).onConflictDoUpdate({
    target: teamsTable.externalId,
    set: { name: team.name, sportId, leagueId, country: country || "Internacional", logoUrl: team.logo || null, isActive: true },
  }).returning();
  return row;
}

async function upsertFixture(sportId: number, fixture: Fixture) {
  const date = new Date(fixture.fixture.date);
  if (!Number.isFinite(date.getTime())) return null;
  const league = await upsertLeague(sportId, fixture);
  const country = fixture.league.country || "Internacional";
  const [home, away] = await Promise.all([
    upsertTeam(sportId, league.id, fixture.teams.home, country),
    upsertTeam(sportId, league.id, fixture.teams.away, country),
  ]);
  const status = fixtureStatus(fixture.fixture.status.short);
  const [event] = await db.insert(eventsTable).values({
    externalId: fixture.fixture.id, sportId, leagueId: league.id,
    homeTeamId: home.id, awayTeamId: away.id, startTime: date,
    status, homeScore: fixture.goals?.home ?? null, awayScore: fixture.goals?.away ?? null,
    isFeatured: false,
  }).onConflictDoUpdate({
    target: eventsTable.externalId,
    set: {
      sportId, leagueId: league.id, homeTeamId: home.id, awayTeamId: away.id,
      startTime: date,
      status: sql`CASE WHEN events.status IN ('finished', 'cancelled', 'suspended') THEN events.status ELSE EXCLUDED.status END`,
      homeScore: fixture.goals?.home ?? null, awayScore: fixture.goals?.away ?? null,
      updatedAt: new Date(),
    },
  }).returning();
  return { event, status };
}

function winnerPrices(payload: ProviderOdd[]): Array<{ label: string; value: string }> {
  const bookmaker = payload[0]?.bookmakers?.[0];
  const bets = bookmaker?.bets ?? [];
  const winner = bets.find(b => /match winner|1x2|full.?time result/i.test(b.name));
  if (!winner?.values) return [];
  const mapped = winner.values.map(item => {
    const raw = item.value.toLowerCase();
    const label = raw === "home" ? "Local" : raw === "draw" ? "Empate" : raw === "away" ? "Visitante" : "";
    const value = Number(item.odd);
    return label && Number.isFinite(value) && value >= 1.01 && value <= 1000
      ? { label, value: value.toFixed(2) }
      : null;
  }).filter((item): item is { label: string; value: string } => item !== null);
  return ["Local", "Empate", "Visitante"].map(label => mapped.find(item => item.label === label)).filter((item): item is { label: string; value: string } => Boolean(item));
}

async function syncOdds(fixtureId: number, eventId: number) {
  const payload = await apiGet<ProviderOdd>("/odds", { fixture: String(fixtureId) });
  const prices = winnerPrices(payload);
  if (prices.length === 0) return;
  let [market] = await db.select().from(marketsTable)
    .where(and(eq(marketsTable.eventId, eventId), eq(marketsTable.type, "winner"), eq(marketsTable.name, "Resultado del partido (API-Football)"))).limit(1);
  if (!market) {
    [market] = await db.insert(marketsTable).values({
      eventId, type: "winner", name: "Resultado del partido (API-Football)", isActive: true, isLocked: false,
    }).returning();
  } else {
    await db.update(marketsTable).set({ isActive: true, isLocked: false, name: "Resultado del partido (API-Football)" })
      .where(eq(marketsTable.id, market.id));
  }
  const existing = await db.select().from(oddsTable).where(eq(oddsTable.marketId, market.id));
  const labels = new Set(prices.map(price => price.label));
  for (const odd of existing) {
    if (!labels.has(odd.label)) await db.update(oddsTable).set({ isActive: false, updatedAt: new Date() }).where(eq(oddsTable.id, odd.id));
  }
  for (const price of prices) {
    const found = existing.find(odd => odd.label === price.label);
    if (found) {
      await db.update(oddsTable).set({ value: price.value, isActive: true, updatedAt: new Date() }).where(eq(oddsTable.id, found.id));
    } else {
      await db.insert(oddsTable).values({ marketId: market.id, label: price.label, value: price.value, isActive: true });
    }
  }
}

export async function getFootballProviderStatus() {
  const state = await readState();
  return {
    configured: Boolean(process.env.API_FOOTBALL_KEY?.trim()),
    provider: "API-Football",
    sport: "Fútbol",
    dailyBudget: DAILY_BUDGET,
    requestsUsedToday: state.used,
    requestsRemaining: Math.max(0, DAILY_BUDGET - state.used),
    lastSyncAt: state.lastSyncAt,
    lastError: state.lastError,
    importedFixtures: state.importedFixtures,
    oddsFixturesPerSync: ODDS_FIXTURES_PER_SYNC,
    intervalMinutes: Math.round(SYNC_INTERVAL_MS / 60_000),
  };
}

export async function syncFootballProvider() {
  if (!process.env.API_FOOTBALL_KEY?.trim()) throw new Error("API_FOOTBALL_KEY_MISSING");
  const now = new Date();
  const from = now.toISOString().slice(0, 10);
  const to = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  try {
    const sport = await upsertFootballSport();
    // API-Football validates from/to as dependent filters (league + season).
    // date is supported across all competitions, so query the 8-day window
    // one UTC day at a time and stay within the persisted daily request budget.
    const fixtureDays = Array.from({ length: 8 }, (_, index) =>
      new Date(now.getTime() + index * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
    );
    const fixtures: Fixture[] = [];
    for (const date of fixtureDays) {
      const dailyFixtures = await apiGet<Fixture>("/fixtures", { date, timezone: "UTC" });
      fixtures.push(...dailyFixtures);
      if (fixtures.length >= MAX_FIXTURES_PER_SYNC) break;
    }
    const imported: Array<{ fixtureId: number; eventId: number; status: "upcoming" | "live" | "suspended" }> = [];
    for (const fixture of fixtures.slice(0, MAX_FIXTURES_PER_SYNC)) {
      if (!fixture?.fixture?.id || !fixture?.league?.id || !fixture?.teams?.home?.id || !fixture?.teams?.away?.id) continue;
      const result = await upsertFixture(sport.id, fixture);
      if (result) imported.push({ fixtureId: fixture.fixture.id, eventId: result.event.id, status: result.status });
    }
    // No se reutilizan cuotas prepartido durante eventos en vivo: se bloquean sus mercados.
    for (const item of imported.filter(item => item.status === "live")) {
      await db.update(marketsTable).set({ isLocked: true })
        .where(and(eq(marketsTable.eventId, item.eventId), eq(marketsTable.type, "winner")));
    }
    const oddsTargets = imported.filter(item => item.status === "upcoming").slice(0, ODDS_FIXTURES_PER_SYNC);
    let oddsFailures = 0;
    for (const item of oddsTargets) {
      try { await syncOdds(item.fixtureId, item.eventId); }
      catch (error) {
        if (error instanceof Error && error.message === "API_FOOTBALL_DAILY_BUDGET_REACHED") throw error;
        oddsFailures += 1;
        // Un fallo de cuotas no invalida los partidos importados ni borra las cuotas anteriores.
      }
    }
    await updateState({ lastSyncAt: new Date().toISOString(), lastError: oddsFailures ? "API_FOOTBALL_ODDS_UNAVAILABLE_OR_LIMITED" : null, importedFixtures: imported.length });
    return { importedFixtures: imported.length, oddsRequested: oddsTargets.length, oddsFailures, from, to };
  } catch (error) {
    const message = error instanceof Error ? error.message : "API_FOOTBALL_SYNC_FAILED";
    await updateState({ lastError: message, lastSyncAt: new Date().toISOString() });
    throw error;
  }
}

export function scheduleFootballProviderSync() {
  if (!process.env.API_FOOTBALL_KEY?.trim()) return;
  const run = () => syncFootballProvider().catch(error => {
    // Never log credentials or provider response bodies.
    console.error("[sports-provider] sync failed:", error instanceof Error ? error.message : "unknown error");
  });
  void run();
  const timer = setInterval(run, SYNC_INTERVAL_MS);
  timer.unref?.();
}
