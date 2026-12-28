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
  if (/live|in.?play|half|\bht\b|quarter|set [1-5]|period|en juego|en directo|en vivo|primer tiempo|segundo tiempo/.test(value)) return "live";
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
      : envelope && Array.isArray(envelope.partidos)
        ? envelope.partidos
        : [];
  const result: SportScoreMatch[] = [];

  for (const item of rows) {
    const match = record(item);
    if (!match) continue;

    const slug = firstString(match, ["slug", "match_slug"]);
    const sourceUrl = firstString(match, ["url", "match_url", "link"]);
    const externalId = firstString(match, ["id", "match_id", "event_id"]) ?? slug ?? idFromUrl(sourceUrl);
    const home = nestedName(match, ["home", "home_team", "homeTeam", "local", "equipo_local"]);
    const away = nestedName(match, ["away", "away_team", "awayTeam", "visitante", "equipo_visitante"]);
    if (!externalId || !home || !away) continue;

    const statusText = firstString(match, [
      "status_text", "statusText", "status", "state", "estado", "texto de estado", "texto_estado",
    ]) ?? "Programado";
    const startsAt = firstString(match, [
      "kickoff", "starts_at", "start_time", "datetime", "date", "time", "tiempo", "hora",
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

export async function getSportScoreMatches(
  sport: SportScoreSport,
  limit = 30,
  now = Date.now(),
): Promise<{ matches: SportScoreMatch[]; cachedAt: string; cacheHit: boolean }> {
  const safeLimit = Math.min(50, Math.max(1, Math.trunc(limit)));
  const existing = cache.get(sport);
  if (existing && existing.expiresAt > now) {
    return { matches: existing.matches.slice(0, safeLimit), cachedAt: existing.cachedAt, cacheHit: true };
  }

  const pending = inFlight.get(sport);
  if (pending) {
    const entry = await pending;
    return { matches: entry.matches.slice(0, safeLimit), cachedAt: entry.cachedAt, cacheHit: true };
  }

  const request = (async (): Promise<CacheEntry> => {
    const url = new URL("/api/widget/matches/", API_BASE);
    url.searchParams.set("sport", sport);
    // Cache the full page so a small first request cannot truncate later callers.
    url.searchParams.set("limit", "50");
    const response = await fetch(url, {
      method: "GET",
      headers: { accept: "application/json", "user-agent": "BetPro/1.0 (+https://sportscore.com/developers/)" },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`SPORTSCORE_HTTP_${response.status}`);

    const payload: unknown = await response.json();
    const entry: CacheEntry = {
      expiresAt: now + CACHE_TTL_MS,
      cachedAt: new Date(now).toISOString(),
      matches: normalizeSportScoreMatches(payload, sport),
    };
    cache.set(sport, entry);
    return entry;
  })();

  inFlight.set(sport, request);
  try {
    const entry = await request;
    return { matches: entry.matches.slice(0, safeLimit), cachedAt: entry.cachedAt, cacheHit: false };
  } finally {
    if (inFlight.get(sport) === request) inFlight.delete(sport);
  }
}

/** Test helper: clears only this process-local cache. */
export function clearSportScoreCache(): void {
  cache.clear();
  inFlight.clear();
}
