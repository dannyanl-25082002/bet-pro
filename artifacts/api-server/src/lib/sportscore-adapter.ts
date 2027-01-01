import type { SportCode } from "./sports-provider";
import { sql } from "drizzle-orm";
import { hashRateLimitKey } from "./rate-limit-key";

export type SportScoreSport = Extract<SportCode, "football" | "basketball" | "tennis">;

export interface SportScoreMatch {
  externalId: string;
  slug: string | null;
  sport: SportScoreSport;
  home: string;
  away: string;
  homeScore: number | null;
  awayScore: number | null;
  status: string;
  statusText: string;
  startsAt: string | null;
  competition: string | null;
  competitionSlug: string | null;
  homeLogo: string | null;
  awayLogo: string | null;
}

interface CacheEntry {
  todayKey: string;
  tomorrowKey: string;
  todayExpiresAt: number;
  tomorrowExpiresAt: number;
  cachedAt: string;
  todayMatches: SportScoreMatch[];
  tomorrowMatches: SportScoreMatch[];
}

const API_BASE = "https://sportscore.com";
const LIVE_CACHE_TTL_MS = 60_000;
const UPCOMING_CACHE_TTL_MS = 30 * 60_000;
const REQUEST_TIMEOUT_MS = 10_000;
// Keep a 20% reserve below the provider's reported (not contractually verified here) 10,000 requests/24 h.
// The expected baseline is about 4,608 calls/day for three sports with prior-day finality refresh; the remaining headroom
// covers admin discovery, retries and per-instance cache misses without approaching the reported ceiling.
// PostgreSQL applies this hard ceiling across API instances, although cached payloads remain process-local.
export const SPORT_SCORE_DAILY_REQUEST_BUDGET = 8_000;
const DAILY_WINDOW_MS = 24 * 60 * 60_000;
const cache = new Map<SportScoreSport, CacheEntry>();
const inFlight = new Map<SportScoreSport, Promise<CacheEntry>>();
let dailyRequestLimiter: {
  hit(key: string, max: number, windowMs: number): Promise<{ limited: boolean; retryAfterSec: number }>;
} | null = null;

async function reserveFromSharedBudget(): Promise<boolean> {
  // Load the database-backed limiter lazily so pure adapter tests need no database.
  if (!dailyRequestLimiter) {
    const { createRateLimiter } = await import("./rate-limit");
    dailyRequestLimiter = createRateLimiter();
  }
  const result = await dailyRequestLimiter.hit(
    "provider:sportscore:daily-requests",
    SPORT_SCORE_DAILY_REQUEST_BUDGET,
    DAILY_WINDOW_MS,
  );
  return !result.limited;
}

let reserveRequest: () => Promise<boolean> = reserveFromSharedBudget;

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function firstString(source: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  return null;
}

function firstNumber(source: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return value;
    if (typeof value === "string" && /^\d+$/.test(value.trim())) {
      const parsed = Number(value);
      if (Number.isSafeInteger(parsed)) return parsed;
    }
  }
  return null;
}

function nestedName(source: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    const nested = record(value);
    if (nested) {
      const name = firstString(nested, ["name", "title", "short_name", "nombre", "local", "visitante"]);
      if (name) return name;
    }
  }
  return null;
}

function nestedSlug(source: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = record(source[key]);
    if (!value) continue;
    const slug = firstString(value, ["slug", "short_name", "shortName"]);
    if (slug) return slug;
  }
  return null;
}

function idFromUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const parsed = new URL(value, API_BASE);
    const segments = parsed.pathname.split("/").filter(Boolean);
    return segments.at(-1) ?? null;
  } catch {
    const segments = value.split(/[/?#]/).filter(Boolean);
    return segments.at(-1) ?? null;
  }
}

function statusCode(statusText: string): string {
  const value = statusText.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (/live|in.?play|\b1h\b|\b2h\b|\bht\b|half.?time|quarter|\bq[1-4]\b|set [1-5]|period|en juego|en directo|en vivo|primer tiempo|segundo tiempo|en curso/.test(value)) return "live";
  if (/finished|full.?time|\bft\b|\baet\b|ended|final|terminad|finalizad|completad/.test(value)) return "finished";
  if (/postponed|suspend|aplazad|suspendid/.test(value)) return "suspended";
  if (/cancel|abandon|cancelad|anulad/.test(value)) return "cancelled";
  return "upcoming";
}

/** Normalizes fixture, participant, score and status fields; odds are deliberately ignored. */
export function normalizeSportScoreMatches(payload: unknown, sport: SportScoreSport): SportScoreMatch[] {
  const envelope = record(payload);
  const rows = Array.isArray(payload)
    ? payload
    : envelope && Array.isArray(envelope.matches)
      ? envelope.matches
      : envelope && Array.isArray(envelope.fixtures)
        ? envelope.fixtures
        : envelope && Array.isArray(envelope.partidos)
          ? envelope.partidos
          : envelope && Array.isArray(envelope.data)
            ? envelope.data
            : [];
  const result: SportScoreMatch[] = [];

  for (const item of rows) {
    const match = record(item);
    if (!match) continue;
    const slug = firstString(match, ["slug", "match_slug"]);
    const sourceUrl = firstString(match, ["url", "match_url", "link"]);
    const externalId = firstString(match, ["id", "match_id", "event_id", "fixture_id"]) ?? slug ?? idFromUrl(sourceUrl);
    const home = nestedName(match, ["home", "home_team", "homeTeam", "local", "equipo_local"]);
    const away = nestedName(match, ["away", "away_team", "awayTeam", "visitante", "equipo_visitante"]);
    if (!externalId || !home || !away) continue;

    const statusText = firstString(match, [
      "status_text", "statusText", "status_short", "statusShort", "texto de estado", "texto_estado", "status", "state", "estado",
    ]) ?? "Programado";
    const startsAt = firstString(match, [
      "kickoff", "starts_at", "start_time", "datetime", "date", "time", "tiempo", "hora", "timestamp",
    ]);
    const normalizedStart = startsAt && Number.isFinite(Date.parse(startsAt))
      ? new Date(startsAt).toISOString()
      : null;

    result.push({
      externalId,
      slug,
      sport,
      home,
      away,
      homeScore: firstNumber(match, ["home_score", "homeScore", "score_home", "local_score", "marcador local", "marcador_local"]),
      awayScore: firstNumber(match, ["away_score", "awayScore", "score_away", "visitante_score", "marcador visitante", "marcador_visitante"]),
      status: statusCode(statusText),
      statusText,
      startsAt: normalizedStart,
      competition: nestedName(match, ["competition", "league", "tournament", "competicion", "competición", "liga"]),
      competitionSlug: firstString(match, ["competition_slug", "tournament_slug", "league_slug"]) ?? nestedSlug(match, ["competition", "league", "tournament"]),
      homeLogo: firstString(match, ["home_logo", "homeLogo", "local_logo", "logo_local", "logotipo local", "logotipo_local"]),
      awayLogo: firstString(match, ["away_logo", "awayLogo", "visitante_logo", "logo_visitante", "logotipo visitante", "logotipo_visitante"]),
    });
  }
  return result;
}

function mergeFixtures(...groups: SportScoreMatch[][]): SportScoreMatch[] {
  const byId = new Map<string, SportScoreMatch>();
  for (const group of groups) for (const match of group) byId.set(match.externalId, match);
  return [...byId.values()];
}

function dateKeyAt(timestamp: number): string {
  return new Date(timestamp).toISOString().slice(0, 10);
}

function isRecentPriorFixture(match: SportScoreMatch, todayStart: number, now: number): boolean {
  if (!match.startsAt) return false;
  const startsAt = Date.parse(match.startsAt);
  return startsAt < todayStart && startsAt >= now - 72 * 60 * 60_000;
}

function filterFixtures(matches: SportScoreMatch[], now: number, includeFinished: boolean): SportScoreMatch[] {
  return matches.filter(match => {
    if (!match.startsAt) return false;
    if (match.status === "live") return true;
    if (match.status === "upcoming") return Date.parse(match.startsAt) >= now;
    return includeFinished && ["finished", "cancelled", "suspended"].includes(match.status);
  }).sort((a, b) => {
    const priority = (status: string) => status === "live" ? 0
      : includeFinished && status === "finished" ? 1
        : status === "upcoming" ? 2 : 3;
    const order = priority(a.status) - priority(b.status);
    if (order !== 0) return order;
    const timeOrder = Date.parse(a.startsAt!) - Date.parse(b.startsAt!);
    return priority(a.status) === 2 ? -timeOrder : timeOrder;
  });
}

async function fetchDate(sport: SportScoreSport, dateKey: string, reserve = true): Promise<SportScoreMatch[]> {
  if (reserve && !await reserveRequest()) throw new Error("SPORTSCORE_DAILY_REQUEST_BUDGET_EXHAUSTED");
  const url = new URL("/api/v1/fixtures/", API_BASE);
  url.searchParams.set("sport", sport);
  url.searchParams.set("date", dateKey);
  const response = await fetch(url, {
    method: "GET",
    headers: { accept: "application/json", "user-agent": "BetPro/1.0 (+https://sportscore.com/developers/)" },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`SPORTSCORE_HTTP_${response.status}`);
  return normalizeSportScoreMatches(await response.json() as unknown, sport);
}

function emptyEntry(todayKey: string, tomorrowKey: string, now: number): CacheEntry {
  return {
    todayKey,
    tomorrowKey,
    todayExpiresAt: 0,
    tomorrowExpiresAt: 0,
    cachedAt: new Date(now).toISOString(),
    todayMatches: [],
    tomorrowMatches: [],
  };
}

async function getSportScoreMatchesInMemory(
  sport: SportScoreSport,
  limit = 30,
  now = Date.now(),
  includeFinished = false,
): Promise<{ matches: SportScoreMatch[]; cachedAt: string; cacheHit: boolean }> {
  const safeLimit = Math.min(1_000, Math.max(1, Math.trunc(limit)));
  const today = new Date(now);
  const tomorrow = new Date(now + 24 * 60 * 60_000);
  const todayKey = today.toISOString().slice(0, 10);
  const yesterdayKey = dateKeyAt(now - 24 * 60 * 60_000);
  const twoDaysAgoKey = dateKeyAt(now - 48 * 60 * 60_000);
  const tomorrowKey = tomorrow.toISOString().slice(0, 10);
  const todayStart = Date.parse(`${todayKey}T00:00:00.000Z`);
  const existing = cache.get(sport);
  const cacheHitAtStart = Boolean(
    existing
    && existing.todayKey === todayKey
    && existing.tomorrowKey === tomorrowKey
    && existing.todayExpiresAt > now
    && existing.tomorrowExpiresAt > now
  );
  const pending = inFlight.get(sport);
  if (pending) {
    const entry = await pending;
    return {
      matches: filterFixtures([...entry.todayMatches, ...entry.tomorrowMatches], now, includeFinished).slice(0, safeLimit),
      cachedAt: entry.cachedAt,
      cacheHit: true,
    };
  }

  const request = (async (): Promise<CacheEntry> => {
    const previous = cache.get(sport);
    const sameDates = previous?.todayKey === todayKey && previous.tomorrowKey === tomorrowKey;
    const carried = previous && !sameDates
      ? mergeFixtures(previous.todayMatches, previous.tomorrowMatches)
          .filter(match => match.startsAt && Date.parse(match.startsAt) >= now - 72 * 60 * 60_000)
      : [];
    const entry = sameDates ? previous! : emptyEntry(todayKey, tomorrowKey, now);
    if (!sameDates && carried.length) entry.todayMatches = carried;
    let refreshed = false;

    if (entry.todayExpiresAt <= now) {
      try {
        const priorDay = entry.todayMatches.filter(match => isRecentPriorFixture(match, todayStart, now));
        entry.todayMatches = mergeFixtures(priorDay, await fetchDate(sport, todayKey));
        entry.todayExpiresAt = now + LIVE_CACHE_TTL_MS;
        refreshed = true;
      } catch (error) {
        if (entry.todayMatches.length === 0) throw error;
        // Serve stale data rather than spending extra calls or failing the public feed.
        entry.todayExpiresAt = now + LIVE_CACHE_TTL_MS;
      }
    }

    if (entry.tomorrowExpiresAt <= now) {
      try {
        // Re-fetch yesterday's fixtures every 30 minutes so final statuses survive midnight.
        const [twoDaysAgoMatches, yesterdayMatches] = await Promise.all([
          fetchDate(sport, twoDaysAgoKey),
          fetchDate(sport, yesterdayKey),
        ]);
        const currentDayMatches = entry.todayMatches.filter(match => match.startsAt
          && Date.parse(match.startsAt) >= todayStart);
        entry.todayMatches = mergeFixtures(twoDaysAgoMatches, yesterdayMatches, currentDayMatches);
        entry.tomorrowMatches = await fetchDate(sport, tomorrowKey);
        entry.tomorrowExpiresAt = now + UPCOMING_CACHE_TTL_MS;
        refreshed = true;
      } catch (error) {
        if (entry.tomorrowMatches.length === 0 && entry.todayMatches.length === 0) throw error;
        entry.tomorrowExpiresAt = now + UPCOMING_CACHE_TTL_MS;
      }
    }

    if (refreshed) entry.cachedAt = new Date(now).toISOString();
    cache.set(sport, entry);
    return entry;
  })();

  inFlight.set(sport, request);
  try {
    const entry = await request;
    return {
      matches: filterFixtures([...entry.todayMatches, ...entry.tomorrowMatches], now, includeFinished).slice(0, safeLimit),
      cachedAt: entry.cachedAt,
      cacheHit: cacheHitAtStart,
    };
  } finally {
    if (inFlight.get(sport) === request) inFlight.delete(sport);
  }
}


/**
 * Production cache shared by all API instances. The row lock serializes refreshes:
 * only the instance holding the PostgreSQL lock can spend provider requests, and
 * waiters reuse the committed payload. Tests can inject a budget reserver and use
 * the in-memory implementation without requiring a database.
 */
async function reserveSharedBudgetInTransaction(tx: any): Promise<boolean> {
  const result = await tx.execute(sql`
    INSERT INTO rate_limit_buckets (key_hash, hit_count, reset_at)
    VALUES (${hashRateLimitKey("provider:sportscore:daily-requests")}, 1, now() + interval '24 hours')
    ON CONFLICT (key_hash) DO UPDATE SET
      hit_count = CASE WHEN rate_limit_buckets.reset_at <= now() THEN 1 ELSE rate_limit_buckets.hit_count + 1 END,
      reset_at = CASE WHEN rate_limit_buckets.reset_at <= now() THEN EXCLUDED.reset_at ELSE rate_limit_buckets.reset_at END
    RETURNING hit_count
  `);
  const row = result.rows[0] as { hit_count: number } | undefined;
  if (!row) throw new Error("SPORTSCORE_SHARED_BUDGET_UNAVAILABLE");
  return Number(row.hit_count) <= SPORT_SCORE_DAILY_REQUEST_BUDGET;
}
export async function getSportScoreMatches(
  sport: SportScoreSport,
  limit = 30,
  now = Date.now(),
  includeFinished = false,
): Promise<{ matches: SportScoreMatch[]; cachedAt: string; cacheHit: boolean }> {
  if (reserveRequest !== reserveFromSharedBudget) {
    return getSportScoreMatchesInMemory(sport, limit, now, includeFinished);
  }
  const safeLimit = Math.min(1_000, Math.max(1, Math.trunc(limit)));
  const todayKey = new Date(now).toISOString().slice(0, 10);
  const yesterdayKey = dateKeyAt(now - 24 * 60 * 60_000);
  const twoDaysAgoKey = dateKeyAt(now - 48 * 60 * 60_000);
  const tomorrowKey = new Date(now + 24 * 60 * 60_000).toISOString().slice(0, 10);
  const todayStart = Date.parse(`${todayKey}T00:00:00.000Z`);

  const { db } = await import("@workspace/db");
  let fatalError: unknown = null;
  const cached = await db.transaction(async tx => {
    await tx.execute(sql`
      INSERT INTO sportscore_fixture_cache
        (sport, today_key, tomorrow_key, today_expires_at, tomorrow_expires_at, cached_at)
      VALUES (${sport}, ${todayKey}, ${tomorrowKey}, to_timestamp(0), to_timestamp(0), now())
      ON CONFLICT (sport) DO NOTHING
    `);
    const result = await tx.execute(sql`
      SELECT today_key, tomorrow_key, today_expires_at, tomorrow_expires_at,
             cached_at, today_matches, tomorrow_matches
      FROM sportscore_fixture_cache
      WHERE sport = ${sport}
      FOR UPDATE
    `);
    const row = result.rows[0] as {
      today_key: string;
      tomorrow_key: string;
      today_expires_at: Date | string;
      tomorrow_expires_at: Date | string;
      cached_at: Date | string;
      today_matches: SportScoreMatch[];
      tomorrow_matches: SportScoreMatch[];
    } | undefined;
    if (!row) throw new Error("SPORTSCORE_SHARED_CACHE_UNAVAILABLE");

    const sameDates = row.today_key === todayKey && row.tomorrow_key === tomorrowKey;
    const storedToday = Array.isArray(row.today_matches) ? row.today_matches : [];
    const storedTomorrow = Array.isArray(row.tomorrow_matches) ? row.tomorrow_matches : [];
    const carried = sameDates ? storedToday : mergeFixtures(storedToday, storedTomorrow)
      .filter(match => match.startsAt && Date.parse(match.startsAt) >= now - 72 * 60 * 60_000);
    const todayMatches = carried;
    const tomorrowMatches = sameDates ? storedTomorrow : [];
    let todayExpiry = sameDates ? new Date(row.today_expires_at).getTime() : 0;
    let tomorrowExpiry = sameDates ? new Date(row.tomorrow_expires_at).getTime() : 0;
    let cachedAt = sameDates ? new Date(row.cached_at).toISOString() : new Date(now).toISOString();
    const cacheHit = todayExpiry > now && tomorrowExpiry > now;
    let changed = !sameDates;
    let dataRefreshed = false;
    let today = todayMatches;
    let tomorrow = tomorrowMatches;

    if (todayExpiry <= now) {
      // Persist the retry expiry even when the provider is unavailable. Otherwise
      // every worker/API instance sees the same expired row and immediately
      // retries the failed request instead of respecting the one-minute backoff.
      changed = true;
      try {
        if (!await reserveSharedBudgetInTransaction(tx)) throw new Error("SPORTSCORE_DAILY_REQUEST_BUDGET_EXHAUSTED");
        const priorDay = today.filter(match => isRecentPriorFixture(match, todayStart, now));
        today = mergeFixtures(priorDay, await fetchDate(sport, todayKey, false));
        todayExpiry = now + LIVE_CACHE_TTL_MS;
        dataRefreshed = true;
      } catch (error) {
        if (today.length === 0) fatalError = error;
        todayExpiry = now + LIVE_CACHE_TTL_MS;
      }
    }
    if (tomorrowExpiry <= now) {
      // Same rule for the upcoming-fixture cache (30-minute retry window).
      changed = true;
      try {
        if (!await reserveSharedBudgetInTransaction(tx)) throw new Error("SPORTSCORE_DAILY_REQUEST_BUDGET_EXHAUSTED");
        // Keep a rolling 48-hour result snapshot across UTC midnight and API restarts.
        const twoDaysAgo = await fetchDate(sport, twoDaysAgoKey, false);
        if (!await reserveSharedBudgetInTransaction(tx)) {
          throw new Error("SPORTSCORE_DAILY_REQUEST_BUDGET_EXHAUSTED");
        }
        const yesterday = await fetchDate(sport, yesterdayKey, false);
        const currentDay = today.filter(match => match.startsAt && Date.parse(match.startsAt) >= todayStart);
        today = mergeFixtures(twoDaysAgo, yesterday, currentDay);
        if (!await reserveSharedBudgetInTransaction(tx)) {
          throw new Error("SPORTSCORE_DAILY_REQUEST_BUDGET_EXHAUSTED");
        }
        tomorrow = await fetchDate(sport, tomorrowKey, false);
        tomorrowExpiry = now + UPCOMING_CACHE_TTL_MS;
        dataRefreshed = true;
      } catch (error) {
        if (tomorrow.length === 0 && today.length === 0) fatalError = fatalError ?? error;
        tomorrowExpiry = now + UPCOMING_CACHE_TTL_MS;
      }
    }
    if (changed) {
      if (dataRefreshed) cachedAt = new Date(now).toISOString();
      await tx.execute(sql`
        UPDATE sportscore_fixture_cache
        SET today_key = ${todayKey},
            tomorrow_key = ${tomorrowKey},
            today_expires_at = to_timestamp(${todayExpiry} / 1000.0),
            tomorrow_expires_at = to_timestamp(${tomorrowExpiry} / 1000.0),
            cached_at = ${cachedAt}::timestamptz,
            today_matches = ${JSON.stringify(today)}::jsonb,
            tomorrow_matches = ${JSON.stringify(tomorrow)}::jsonb,
            updated_at = now()
        WHERE sport = ${sport}
      `);
    }
    return {
      matches: filterFixtures([...today, ...tomorrow], now, includeFinished).slice(0, safeLimit),
      cachedAt,
      cacheHit,
    };
  });
  if (fatalError) throw fatalError;
  return cached;
}

/** Test helpers: clear process cache and inject an isolated request-budget reservation. */
export function clearSportScoreCache(): void {
  cache.clear();
  inFlight.clear();
}

export function setSportScoreRequestBudgetForTests(reserver?: () => Promise<boolean>): void {
  reserveRequest = reserver ?? reserveFromSharedBudget;
}
