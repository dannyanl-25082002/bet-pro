import type { SportCode } from "./sports-provider";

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
  homeLogo: string | null;
  awayLogo: string | null;
}

interface CacheEntry {
  expiresAt: number;
  cachedAt: string;
  matches: SportScoreMatch[];
}

const API_BASE = "https://sportscore.com";
const CACHE_TTL_MS = 60_000;
const REQUEST_TIMEOUT_MS = 10_000;
const cache = new Map<SportScoreSport, CacheEntry>();
const inFlight = new Map<SportScoreSport, Promise<CacheEntry>>();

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

/** Accepts both the documented English envelope and the Spanish widget envelope.
 * Only fixture, participant, score and status fields are normalized; odds and settlement data are ignored.
 */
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
      homeScore: firstNumber(match, [
        "home_score", "homeScore", "score_home", "local_score", "marcador local", "marcador_local",
      ]),
      awayScore: firstNumber(match, [
        "away_score", "awayScore", "score_away", "visitante_score", "marcador visitante", "marcador_visitante",
      ]),
      status: statusCode(statusText),
      statusText,
      startsAt: normalizedStart,
      competition: nestedName(match, [
        "competition", "league", "tournament", "competicion", "competición", "liga",
      ]),
      homeLogo: firstString(match, [
        "home_logo", "homeLogo", "local_logo", "logo_local", "logotipo local", "logotipo_local",
      ]),
      awayLogo: firstString(match, [
        "away_logo", "awayLogo", "visitante_logo", "logo_visitante", "logotipo visitante", "logotipo_visitante",
      ]),
    });
  }

  return result;
}

function filterFixtures(matches: SportScoreMatch[], now: number, includeFinished: boolean): SportScoreMatch[] {
  return matches.filter(match => {
    if (!match.startsAt) return false;
    if (match.status === "live") return true;
    if (match.status === "upcoming") return Date.parse(match.startsAt) >= now;
    return includeFinished && ["finished", "cancelled", "suspended"].includes(match.status);
  }).sort((a, b) => {
    const priority = (status: string) => status === "live" ? 0 : status === "upcoming" ? 1 : 2;
    const order = priority(a.status) - priority(b.status);
    if (order !== 0) return order;
    const timeOrder = Date.parse(a.startsAt!) - Date.parse(b.startsAt!);
    return priority(a.status) === 2 ? -timeOrder : timeOrder;
  });
}

export async function getSportScoreMatches(
  sport: SportScoreSport,
  limit = 30,
  now = Date.now(),
  includeFinished = false,
): Promise<{ matches: SportScoreMatch[]; cachedAt: string; cacheHit: boolean }> {
  const safeLimit = Math.min(50, Math.max(1, Math.trunc(limit)));
  const existing = cache.get(sport);
  if (existing && existing.expiresAt > now) {
    return { matches: filterFixtures(existing.matches, now, includeFinished).slice(0, safeLimit), cachedAt: existing.cachedAt, cacheHit: true };
  }

  const pending = inFlight.get(sport);
  if (pending) {
    const entry = await pending;
    return { matches: filterFixtures(entry.matches, now, includeFinished).slice(0, safeLimit), cachedAt: entry.cachedAt, cacheHit: true };
  }

  const request = (async (): Promise<CacheEntry> => {
    // The widget endpoint returns live + recent matches only. The dated fixtures
    // endpoint includes played, live and upcoming matches for a selected day.
    const dates = [new Date(now), new Date(now + 24 * 60 * 60 * 1000)];
    const payloads = await Promise.all(dates.map(async date => {
      const url = new URL("/api/v1/fixtures/", API_BASE);
      url.searchParams.set("sport", sport);
      url.searchParams.set("date", date.toISOString().slice(0, 10));
      const response = await fetch(url, {
        method: "GET",
        headers: { accept: "application/json", "user-agent": "BetPro/1.0 (+https://sportscore.com/developers/)" },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`SPORTSCORE_HTTP_${response.status}`);
      return response.json() as Promise<unknown>;
    }));
    const byId = new Map<string, SportScoreMatch>();
    for (const payload of payloads) {
      for (const match of normalizeSportScoreMatches(payload, sport)) byId.set(match.externalId, match);
    }
    const matches = filterFixtures([...byId.values()], now, true);
    const entry: CacheEntry = {
      expiresAt: now + CACHE_TTL_MS,
      cachedAt: new Date(now).toISOString(),
      matches,
    };
    cache.set(sport, entry);
    return entry;
  })();

  inFlight.set(sport, request);
  try {
    const entry = await request;
    return { matches: filterFixtures(entry.matches, now, includeFinished).slice(0, safeLimit), cachedAt: entry.cachedAt, cacheHit: false };
  } finally {
    if (inFlight.get(sport) === request) inFlight.delete(sport);
  }
}

/** Test helper: clears only this process-local cache. */
export function clearSportScoreCache(): void {
  cache.clear();
  inFlight.clear();
}
