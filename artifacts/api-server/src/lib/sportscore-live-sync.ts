import { and, eq, inArray, isNull } from "drizzle-orm";
import { db, eventsTable, leaguesTable, marketsTable, oddsTable, sportsTable, teamsTable } from "@workspace/db";
import { getSportScoreMatches, type SportScoreSport } from "./sportscore-adapter";
import { settleFinishedProviderEvent } from "./automatic-settlement";
import { recordBetSettlementAudit } from "./bet-settlement-audit";
import { buildSystemProviderIncidentMetadata } from "./provider-incident-metadata";
import { isStaleUpcomingProviderEvent } from "./sportscore-event-freshness";
import { findSelectedSportScoreLeague, isEligibleSportScoreImportMatch } from "./sportscore-league-matching";
import { writeAudit } from "./audit";
import {
  isProviderFinalityMature,
  isProviderSettlementResumable,
  readProviderFinality,
  readProviderMetadata,
  updateProviderFinality,
} from "./sportscore-finality";

const SPORTS: Array<{ code: SportScoreSport; slugs: string[] }> = [
  { code: "football", slugs: ["futbol", "football", "soccer"] },
  { code: "basketball", slugs: ["baloncesto", "basketball"] },
  { code: "tennis", slugs: ["tenis", "tennis"] },
];

function normalize(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase().replace(/[^a-z0-9]+/g, "");
}



async function deactivateEventMarkets(tx: any, eventId: number, at = new Date()): Promise<void> {
  const markets = await tx.select({ id: marketsTable.id }).from(marketsTable)
    .where(eq(marketsTable.eventId, eventId));
  const marketIds = markets.map((market: { id: number }) => market.id);
  if (marketIds.length === 0) return;
  await tx.update(oddsTable).set({ isActive: false, updatedAt: at })
    .where(inArray(oddsTable.marketId, marketIds));
  await tx.update(marketsTable).set({ isActive: false, isLocked: true })
    .where(and(eq(marketsTable.eventId, eventId), inArray(marketsTable.id, marketIds)));
}

function externalEventKey(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 1) || 1;
}

function appendRecent(items: unknown, item: Record<string, unknown>): Record<string, unknown>[] {
  const identity = (value: Record<string, unknown>) => [value.provider, value.externalId, value.reason, value.reportedHomeScore, value.reportedAwayScore, value.newHomeScore, value.newAwayScore].map(part => String(part ?? "")).join("|");
  const previous = Array.isArray(items) ? items.filter(
    (value): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value),
  ) : [];
  const key = JSON.stringify(item);
  return [...previous.filter(value => identity(value) !== identity(item) && JSON.stringify(value) !== key), item].slice(-10);
}

export async function saveProviderIncident(
  eventId: number,
  status: typeof eventsTable.$inferSelect.status,
  metadata: Record<string, unknown>,
  key: "providerResultReviews" | "providerResultIssues",
  incident: Record<string, unknown>,
  expectedSportDetails: string | null,
): Promise<void> {
  const idempotencyKey = `sportscore-result-review:${eventId}:${String(incident.externalId ?? "unknown")}:${String(incident.reason ?? "unknown")}:${String(incident.reportedHomeScore ?? incident.newHomeScore ?? "")}:${String(incident.reportedAwayScore ?? incident.newAwayScore ?? "")}`;
  await db.transaction(async tx => {
    // Serialize incident recording with settlement. If settlement won the race,
    // record the correction against the now-finished event instead of silently
    // dropping it because the caller's earlier snapshot is stale.
    const [current] = await tx.select().from(eventsTable)
      .where(eq(eventsTable.id, eventId)).for("update").limit(1);
    if (!current) return;
    const afterSettlement = status === "suspended" && current.status === "finished";
    if (current.status !== status && !afterSettlement) return;
    const currentMetadata = readProviderMetadata(current.sportDetails);
    const targetKey = afterSettlement ? "providerResultReviews" : key;
    const reviewRequired = (current.status === "finished" && targetKey === "providerResultReviews")
      || afterSettlement
      || incident.reason === "provider_result_changed_during_settlement"
      || incident.reason === "result_changed_after_settlement";
    const nextMetadata = {
      ...currentMetadata,
      ...(reviewRequired ? { providerResultReviewRequired: true } : {}),
      [targetKey]: appendRecent(currentMetadata[targetKey], {
        ...incident,
        ...(afterSettlement ? { reason: "result_changed_after_settlement", settlementUnaffected: true } : {}),
      }),
    };
    await tx.update(eventsTable).set({
      sportDetails: JSON.stringify(nextMetadata),
      updatedAt: new Date(),
    }).where(and(eq(eventsTable.id, eventId), eq(eventsTable.status, current.status)));
    await recordBetSettlementAudit(tx, {
      idempotencyKey,
      action: "provider_result_review",
      entityType: "event",
      entityId: eventId,
      eventId,
      performedBy: null,
      outcome: "review_required",
      notes: String(incident.reason ?? "Provider result requires review"),
      metadata: buildSystemProviderIncidentMetadata({
        ...incident,
        ...(afterSettlement ? { reason: "result_changed_after_settlement", settlementUnaffected: true } : {}),
      }),
    });
  });
}

/**
 * Refreshes selected, already-imported events only. Final scores are held in a
 * five-minute grace window; a changed result restarts the window. Settled results
 * are immutable: a later provider correction creates an admin-review incident.
 */
async function refreshSelectedLiveEventsUnlocked(): Promise<void> {
  const failures: unknown[] = [];
  for (const configured of SPORTS) {
    try {
      const allSports = await db.select().from(sportsTable);
      const sport = allSports.find(row => configured.slugs.includes(row.slug.toLowerCase()));
      if (!sport) continue;

      const selectedLeagues = await db.select().from(leaguesTable).where(
        and(eq(leaguesTable.sportId, sport.id), eq(leaguesTable.sportScoreSelected, true)),
      );
      if (selectedLeagues.length === 0) continue;

      const feed = await getSportScoreMatches(configured.code, 1_000, Date.now(), true);
      // The PostgreSQL-backed fixture cache serializes refreshes across processes.
      // A cache hit means another process already refreshed and owns this cycle.
      if (feed.cacheHit) continue;
      const leagueBySlug = new Map(selectedLeagues.filter(league => league.sportScoreSlug)
        .map(league => [league.sportScoreSlug!, league.id]));
      const leagueByName = new Map(selectedLeagues
        .map(league => [normalize(league.name), league.id]));
      const eventRows = await db.select().from(eventsTable).where(eq(eventsTable.sportId, sport.id));
      const eventByExternalId = new Map(
        eventRows.filter(event => event.externalId !== null).map(event => [event.externalId!, event]),
      );
      const teams = await db.select().from(teamsTable).where(eq(teamsTable.sportId, sport.id));
      const teamById = new Map(teams.map(team => [team.id, team]));

      for (const match of feed.matches) {
        if (!match.competition) continue;
        const leagueId = match.competitionSlug
          ? leagueBySlug.get(match.competitionSlug) ?? leagueByName.get(normalize(match.competition))
          : leagueByName.get(normalize(match.competition));
        if (!leagueId) continue;
        const event = eventByExternalId.get(externalEventKey(configured.code + ":" + match.externalId));
        if (!event || event.leagueId !== leagueId) continue;

        const homeTeam = teamById.get(event.homeTeamId);
        const awayTeam = teamById.get(event.awayTeamId);
        const participantsMatch = Boolean(homeTeam && awayTeam
          && normalize(homeTeam.name) === normalize(match.home)
          && normalize(awayTeam.name) === normalize(match.away));

        // A cancelled event may already have refunded its bets. A later provider
        // status correction must never reopen it or settle those refunded wagers.
        if (event.status === "cancelled") {
          if (match.status === "finished") {
            const metadata = readProviderMetadata(event.sportDetails);
            await saveProviderIncident(event.id, "cancelled", metadata, "providerResultIssues", {
              provider: "SportScore",
              externalId: match.externalId,
              reportedHomeScore: match.homeScore,
              reportedAwayScore: match.awayScore,
              reason: "provider_finished_after_event_cancelled",
              detectedAt: new Date().toISOString(),
              settlementUnaffected: true,
            }, event.sportDetails);
          }
          continue;
        }

        if (match.status === "finished") {
          const metadata = readProviderMetadata(event.sportDetails);
          const hasCompleteScore = match.homeScore !== null && Number.isSafeInteger(match.homeScore)
            && match.homeScore >= 0 && match.awayScore !== null && Number.isSafeInteger(match.awayScore)
            && match.awayScore >= 0;

          if (event.status === "finished") {
            const differs = !hasCompleteScore || !participantsMatch
              || event.homeScore !== match.homeScore || event.awayScore !== match.awayScore;
            if (differs) {
              await saveProviderIncident(event.id, "finished", metadata, "providerResultReviews", {
                provider: "SportScore",
                externalId: match.externalId,
                reportedHome: match.home,
                reportedAway: match.away,
                reportedHomeScore: match.homeScore,
                reportedAwayScore: match.awayScore,
                storedHomeScore: event.homeScore,
                storedAwayScore: event.awayScore,
                reason: !participantsMatch ? "participant_mismatch" : !hasCompleteScore ? "incomplete_score" : "result_changed_after_settlement",
                detectedAt: new Date().toISOString(),
                settlementUnaffected: true,
              }, event.sportDetails);
            }
            continue;
          }

          const existingFinality = readProviderFinality(metadata);
          if (existingFinality?.settlementStartedAt) {
            const changedDuringSettlement = !participantsMatch
              || existingFinality.externalId !== match.externalId
              || existingFinality.homeScore !== match.homeScore
              || existingFinality.awayScore !== match.awayScore;
            if (changedDuringSettlement) {
              await saveProviderIncident(event.id, event.status, metadata, "providerResultIssues", {
                provider: "SportScore",
                externalId: match.externalId,
                reportedHome: match.home,
                reportedAway: match.away,
                reportedHomeScore: match.homeScore,
                reportedAwayScore: match.awayScore,
                reason: "provider_result_changed_during_settlement",
                detectedAt: new Date().toISOString(),
                settlementClaimPreserved: true,
              }, event.sportDetails);
            } else if (isProviderSettlementResumable(existingFinality)) {
              await settleFinishedProviderEvent(event.id, match.homeScore!, match.awayScore!, match.externalId);
            }
            continue;
          }

          if (!hasCompleteScore || !participantsMatch) {
            const issue = {
              provider: "SportScore",
              externalId: match.externalId,
              reportedHome: match.home,
              reportedAway: match.away,
              reportedHomeScore: match.homeScore,
              reportedAwayScore: match.awayScore,
              reason: !participantsMatch ? "participant_mismatch" : "incomplete_score",
              detectedAt: new Date().toISOString(),
            };
            const savedIssue = await db.transaction(async tx => {
              const [saved] = await tx.update(eventsTable).set({
                status: "suspended",
                sportDetails: JSON.stringify({ ...metadata, providerResultIssues: appendRecent(metadata.providerResultIssues, issue) }),
                updatedAt: new Date(),
              }).where(and(
                eq(eventsTable.id, event.id), eq(eventsTable.status, event.status),
                event.sportDetails === null ? isNull(eventsTable.sportDetails) : eq(eventsTable.sportDetails, event.sportDetails),
              )).returning({ id: eventsTable.id });
              if (saved) await deactivateEventMarkets(tx, event.id);
              return saved;
            });
            if (!savedIssue) {
              const [latest] = await db.select().from(eventsTable)
                .where(eq(eventsTable.id, event.id)).limit(1);
              if (latest?.status === "finished") {
                await saveProviderIncident(latest.id, "finished", readProviderMetadata(latest.sportDetails),
                  "providerResultReviews", {
                    ...issue,
                    reason: "result_changed_after_settlement",
                    settlementUnaffected: true,
                  }, latest.sportDetails);
              }
            }
            continue;
          }

          const updated = updateProviderFinality(metadata, {
            externalId: match.externalId,
            homeScore: match.homeScore!,
            awayScore: match.awayScore!,
            statusText: match.statusText,
          });
          const corrections = updated.corrected
            ? appendRecent(metadata.providerResultCorrections, {
                provider: "SportScore",
                externalId: match.externalId,
                previousFinality: readProviderFinality(metadata),
                newHomeScore: match.homeScore,
                newAwayScore: match.awayScore,
                detectedAt: new Date().toISOString(),
                graceWindowRestarted: true,
              })
            : metadata.providerResultCorrections;

          const saved = await db.transaction(async tx => {
            const [updatedEvent] = await tx.update(eventsTable).set({
              status: "suspended",
              homeScore: match.homeScore,
              awayScore: match.awayScore,
              sportDetails: JSON.stringify({ ...updated.metadata, providerResultCorrections: corrections ?? [] }),
              updatedAt: new Date(),
            }).where(and(
              eq(eventsTable.id, event.id), eq(eventsTable.status, event.status),
              event.sportDetails === null ? isNull(eventsTable.sportDetails) : eq(eventsTable.sportDetails, event.sportDetails),
            )).returning({ id: eventsTable.id });
            if (updatedEvent) await deactivateEventMarkets(tx, event.id);
            return updatedEvent;
          });

          if (!saved) {
            // The settlement transaction may have completed while this provider
            // snapshot was being processed. Re-read after the CAS miss and retain
            // the correction as an audited post-settlement incident.
            const [latest] = await db.select().from(eventsTable)
              .where(eq(eventsTable.id, event.id)).limit(1);
            if (latest?.status === "finished" && (!participantsMatch || latest.homeScore !== match.homeScore || latest.awayScore !== match.awayScore)) {
              await saveProviderIncident(latest.id, "finished", readProviderMetadata(latest.sportDetails),
                "providerResultReviews", {
                  provider: "SportScore",
                  externalId: match.externalId,
                  reportedHome: match.home,
                  reportedAway: match.away,
                  reportedHomeScore: match.homeScore,
                  reportedAwayScore: match.awayScore,
                  storedHomeScore: latest.homeScore,
                  storedAwayScore: latest.awayScore,
                  reason: "result_changed_after_settlement",
                  detectedAt: new Date().toISOString(),
                  settlementUnaffected: true,
                }, latest.sportDetails);
            }
            continue;
          }
          if (isProviderFinalityMature(updated.finality)) {
            const result = await settleFinishedProviderEvent(event.id, match.homeScore!, match.awayScore!, match.externalId);
            if (result === "score_conflict") {
              await saveProviderIncident(event.id, "suspended", updated.metadata, "providerResultIssues", {
                provider: "SportScore",
                externalId: match.externalId,
                reason: "settlement_score_conflict",
                detectedAt: new Date().toISOString(),
              }, JSON.stringify({ ...updated.metadata, providerResultCorrections: corrections ?? [] }));
            }
          }
          continue;
        }

        // Never let a non-final or stale in-play status reopen or rewrite a result under review.
        if (event.status === "finished" || event.status === "suspended") continue;
        if (!participantsMatch) continue;

        const updates: Record<string, unknown> = {};
        if (match.homeScore !== null && event.homeScore !== match.homeScore) updates.homeScore = match.homeScore;
        if (match.awayScore !== null && event.awayScore !== match.awayScore) updates.awayScore = match.awayScore;
        if (match.status === "cancelled" || match.status === "suspended") {
          updates.status = "suspended";
        } else if (match.status === "live" && event.status === "upcoming") {
          updates.status = "live";
        }
        if (Object.keys(updates).length === 0) continue;
        updates.updatedAt = new Date();
        if (updates.status === "suspended") {
          await db.transaction(async tx => {
            const [updatedEvent] = await tx.update(eventsTable).set(updates).where(
              and(eq(eventsTable.id, event.id), eq(eventsTable.status, event.status)),
            ).returning({ id: eventsTable.id });
            if (updatedEvent) await deactivateEventMarkets(tx, event.id);
          });
        } else {
          await db.update(eventsTable).set(updates).where(
            and(eq(eventsTable.id, event.id), eq(eventsTable.status, event.status)),
          );
        }
      }

      // Imported upcoming fixtures that remain in the past are hidden from the
      // public catalog without deleting them or touching their betting history.
      const selectedLeagueIds = new Set(selectedLeagues.map(league => league.id));
      const checkedAt = Date.now();
      for (const event of eventRows) {
        if (!selectedLeagueIds.has(event.leagueId)
          || !isStaleUpcomingProviderEvent(event.status, event.startTime, checkedAt)) continue;
        const metadata = readProviderMetadata(event.sportDetails);
        const issue = {
          provider: "SportScore",
          externalId: event.externalId,
          reason: event.status === "live" ? "provider_live_status_stale_without_final_result" : "provider_fixture_stale",
          detectedAt: new Date(checkedAt).toISOString(),
          previousStatus: event.status,
          startTime: event.startTime.toISOString(),
        };
        await db.transaction(async tx => {
          const [suspended] = await tx.update(eventsTable).set({
            status: "suspended",
            sportDetails: JSON.stringify({
              ...metadata,
              providerResultIssues: appendRecent(metadata.providerResultIssues, issue),
            }),
            updatedAt: new Date(checkedAt),
          }).where(and(
            eq(eventsTable.id, event.id),
            eq(eventsTable.status, event.status),
            event.sportDetails === null ? isNull(eventsTable.sportDetails) : eq(eventsTable.sportDetails, event.sportDetails),
          )).returning({ id: eventsTable.id });
          if (!suspended) return;

          // A stale fixture without a trustworthy final score must be hidden and
          // made unbettable, but never settled or deleted. Preserve all bet history.
          await deactivateEventMarkets(tx, event.id, new Date(checkedAt));
        });
      }
    } catch (error) {
      failures.push(error);
      // The next cache expiry makes the provider data eligible for another attempt.
    }
  }
  if (failures.length > 0) {
    throw new AggregateError(failures, "SportScore sync failed for one or more sports");
  }
}

/** Public entrypoint shared by API routes, socket refreshes and the worker. */
export async function refreshSelectedLiveEvents(): Promise<void> {
  await refreshSelectedLiveEventsUnlocked();
}


/**
 * Imports only upcoming/live fixtures belonging to leagues explicitly selected
 * by an administrator. Imported rows are drafts: no markets or odds are created,
 * so the public catalogue cannot expose them until an admin configures valid odds.
 */
export async function importSelectedSportScoreEvents(performedBy: number): Promise<{
  imported: number;
  duplicates: number;
  ignored: number;
  leagues: number;
}> {
  const summary = { imported: 0, duplicates: 0, ignored: 0, leagues: 0 };
  for (const configured of SPORTS) {
    const allSports = await db.select().from(sportsTable);
    const sport = allSports.find(row => configured.slugs.includes(row.slug.toLowerCase()));
    if (!sport) continue;
    const selectedLeagues = await db.select().from(leaguesTable).where(and(
      eq(leaguesTable.sportId, sport.id),
      eq(leaguesTable.isActive, true),
      eq(leaguesTable.sportScoreSelected, true),
    ));
    if (selectedLeagues.length === 0) continue;
    summary.leagues += selectedLeagues.length;

    // Read the complete bounded cache payload; 50 silently dropped fixtures on busy sports.
    const feed = await getSportScoreMatches(configured.code, 1_000, Date.now(), false);

    for (const match of feed.matches) {
      if (!isEligibleSportScoreImportMatch(match)) {
        summary.ignored++;
        continue;
      }
      const league = findSelectedSportScoreLeague(match, selectedLeagues);
      if (!league) {
        summary.ignored++;
        continue;
      }
      if (!match.home.trim() || !match.away.trim() || normalize(match.home) === normalize(match.away)) {
        summary.ignored++;
        continue;
      }
      const startTime = new Date(match.startsAt);
      if (!Number.isFinite(startTime.getTime())) {
        summary.ignored++;
        continue;
      }
      const externalId = externalEventKey(configured.code + ":" + match.externalId);

      const outcome = await db.transaction(async tx => {
        // Serialize imports for this league; retries cannot create duplicate teams/events.
        const [lockedLeague] = await tx.select().from(leaguesTable)
          .where(eq(leaguesTable.id, league.id)).for("update").limit(1);
        if (!lockedLeague || !lockedLeague.isActive || !lockedLeague.sportScoreSelected) return "ignored" as const;

        const [existing] = await tx.select({ id: eventsTable.id })
          .from(eventsTable).where(eq(eventsTable.externalId, externalId)).limit(1);
        if (existing) return "duplicate" as const;

        const existingTeams = await tx.select().from(teamsTable).where(eq(teamsTable.sportId, sport.id));
        const findTeam = (name: string) => existingTeams.find(team => normalize(team.name) === normalize(name));
        let homeTeam = findTeam(match.home);
        let awayTeam = findTeam(match.away);

        if (!homeTeam) {
          const [created] = await tx.insert(teamsTable).values({
            name: match.home,
            sportId: sport.id,
            leagueId: league.id,
            country: lockedLeague.country || "Internacional",
            logoUrl: match.homeLogo,
          }).returning();
          homeTeam = created;
          existingTeams.push(created);
        }
        if (!awayTeam) {
          const [created] = await tx.insert(teamsTable).values({
            name: match.away,
            sportId: sport.id,
            leagueId: league.id,
            country: lockedLeague.country || "Internacional",
            logoUrl: match.awayLogo,
          }).returning();
          awayTeam = created;
        }
        if (!homeTeam || !awayTeam || homeTeam.id === awayTeam.id) return "ignored" as const;

        const metadata = {
          provider: "SportScore",
          externalId: match.externalId,
          fixtureSlug: match.slug,
          competition: match.competition,
          competitionSlug: match.competitionSlug,
          importedAt: new Date().toISOString(),
          visibility: "admin_only",
        };
        const [createdEvent] = await tx.insert(eventsTable).values({
          externalId,
          sportId: sport.id,
          leagueId: league.id,
          homeTeamId: homeTeam.id,
          awayTeamId: awayTeam.id,
          startTime,
          status: match.status as "upcoming" | "live",
          homeScore: match.homeScore,
          awayScore: match.awayScore,
          isFeatured: false,
          sportDetails: JSON.stringify(metadata),
        }).onConflictDoNothing().returning({ id: eventsTable.id });
        if (!createdEvent) return "duplicate" as const;

        await writeAudit(tx, {
          action: "import_sportscore_event",
          entityType: "event",
          entityId: createdEvent.id,
          performedBy,
          details: `SportScore fixture imported as private draft: ${match.externalId} / ${lockedLeague.name}`,
        });
        return "imported" as const;
      });

      summary[outcome === "imported" ? "imported" : outcome === "duplicate" ? "duplicates" : "ignored"]++;
    }
  }
  return summary;
}
