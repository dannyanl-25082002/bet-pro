import { and, eq } from "drizzle-orm";
import { db, eventsTable, leaguesTable, sportsTable } from "@workspace/db";
import { getSportScoreMatches, type SportScoreSport } from "./sportscore-adapter";

const SPORTS: Array<{ code: SportScoreSport; slugs: string[] }> = [
  { code: "football", slugs: ["futbol", "football", "soccer"] },
  { code: "basketball", slugs: ["baloncesto", "basketball"] },
  { code: "tennis", slugs: ["tenis", "tennis"] },
];
const SYNC_INTERVAL_MS = 60_000;
const lastSync = new Map<SportScoreSport, number>();

function normalize(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLocaleLowerCase();
}

function externalEventKey(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 1) || 1;
}

/**
 * Refreshes already-imported events only. It never imports fixtures, changes odds,
 * or settles bets. The public live feed invokes it on demand with a process-local
 * cooldown, keeping the free provider within its existing cache/rate constraints.
 */
export async function refreshSelectedLiveEvents(): Promise<void> {
  for (const configured of SPORTS) {
    const now = Date.now();
    if (now - (lastSync.get(configured.code) ?? 0) < SYNC_INTERVAL_MS) continue;
    // Reserve the slot before network I/O to coalesce concurrent public requests.
    lastSync.set(configured.code, now);

    try {
      const allSports = await db.select().from(sportsTable);
      const sport = allSports.find(row => configured.slugs.includes(row.slug.toLowerCase()));
      if (!sport) continue;

      const selectedLeagues = await db.select().from(leaguesTable).where(
        and(eq(leaguesTable.sportId, sport.id), eq(leaguesTable.sportScoreSelected, true)),
      );
      if (selectedLeagues.length === 0) continue;

      const feed = await getSportScoreMatches(configured.code, 50, Date.now(), true);
      const leagueByName = new Map(selectedLeagues.map(league => [normalize(league.name), league.id]));
      const eventRows = await db.select().from(eventsTable).where(eq(eventsTable.sportId, sport.id));
      const eventByExternalId = new Map(
        eventRows.filter(event => event.externalId !== null).map(event => [event.externalId!, event]),
      );

      for (const match of feed.matches) {
        if (!match.competition || !match.startsAt) continue;
        const leagueId = leagueByName.get(normalize(match.competition));
        if (!leagueId) continue;
        const event = eventByExternalId.get(externalEventKey(configured.code + ":" + match.externalId));
        if (!event || event.leagueId !== leagueId || ["finished", "cancelled"].includes(event.status)) continue;

        const updates: Record<string, unknown> = {};
        if (match.homeScore !== null && event.homeScore !== match.homeScore) updates.homeScore = match.homeScore;
        if (match.awayScore !== null && event.awayScore !== match.awayScore) updates.awayScore = match.awayScore;

        if (match.status === "finished") {
          // Provider scores are provisional until an administrator confirms them.
          // Once suspended, never overwrite the stored review/settlement score.
          if (event.status === "suspended") {
            const hasCompleteProviderScore = match.homeScore !== null && match.awayScore !== null;
            const differs = hasCompleteProviderScore
              && (event.homeScore !== match.homeScore || event.awayScore !== match.awayScore);
            if (differs) {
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
              await db.update(eventsTable).set({
                sportDetails: JSON.stringify({ ...metadata, providerResultReviews: next }),
                updatedAt: new Date(),
              }).where(and(eq(eventsTable.id, event.id), eq(eventsTable.status, "suspended")));
            }
            continue;
          }
          if (event.status === "upcoming" || event.status === "live") {
            const finalUpdates: Record<string, unknown> = {
              status: "suspended",
              updatedAt: new Date(),
            };
            if (match.homeScore !== null && match.awayScore !== null) {
              finalUpdates.homeScore = match.homeScore;
              finalUpdates.awayScore = match.awayScore;
            }
            await db.update(eventsTable).set(finalUpdates).where(
              and(eq(eventsTable.id, event.id), eq(eventsTable.status, event.status)),
            );
          }
          continue;
        }

        if (["cancelled", "suspended"].includes(match.status)) {
          if (event.status === "upcoming" || event.status === "live") updates.status = "suspended";
        } else if (match.status === "live" && event.status === "upcoming") {
          updates.status = "live";
        }

        if (Object.keys(updates).length === 0) continue;
        updates.updatedAt = new Date();
        // Compare-and-set protects an event that an administrator has just settled
        // or cancelled while this provider response was in flight.
        await db.update(eventsTable).set(updates).where(
          and(eq(eventsTable.id, event.id), eq(eventsTable.status, event.status)),
        );
      }
    } catch {
      // Provider outages must not break the public live-events endpoint.
      // The next request retries after the short cooldown.
      lastSync.set(configured.code, Date.now() - SYNC_INTERVAL_MS + 10_000);
    }
  }
}
