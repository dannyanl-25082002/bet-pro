import { and, eq, isNull, sql } from "drizzle-orm";
import {
  db, betsTable, betSelectionsTable, eventsTable, marketsTable, usersTable, adminUserRolesTable, adminRolesTable,
} from "@workspace/db";
import { createNotification } from "./notifications";
import { settleBetFunding } from "./funds";
import { recordBetSettlementAudit } from "./bet-settlement-audit";
import { applyOddsBoost, combineOdds, payoutFor } from "./money";
import { resolveSelectionWithStatistics } from "./settlement-context";
import { isProviderFinalityMature, readProviderFinality, readProviderMetadata } from "./sportscore-finality";

async function resolveBetIfComplete(betId: number): Promise<void> {
  const [bet] = await db.select().from(betsTable).where(eq(betsTable.id, betId)).limit(1);
  if (!bet || bet.status !== "pending") return;

  const selections = await db.select().from(betSelectionsTable).where(eq(betSelectionsTable.betId, betId));
  if (selections.length === 0 || selections.some(selection => selection.status === "pending")) return;

  const stake = Number(bet.amount);
  if (selections.some(selection => selection.status === "lost")) {
    const result = await settleBetFunding(betId, bet.userId, stake, "lost");
    if (result !== "already") {
      await createNotification({ userId: bet.userId, type: "bet", title: "Apuesta perdida", message: `Tu apuesta #${betId} no fue acertada.` });
    }
    return;
  }

  const won = selections.filter(selection => selection.status === "won");
  if (won.length === 0) {
    const result = await settleBetFunding(betId, bet.userId, stake, "cancelled", 0, "Todas las selecciones fueron anuladas");
    if (result !== "already") {
      await createNotification({ userId: bet.userId, type: "bet", title: "Apuesta reembolsada", message: `Tu apuesta #${betId} fue anulada y el importe fue reembolsado.` });
    }
    return;
  }

  const odds = combineOdds(won.map(selection => selection.oddsValue));
  const basePayout = payoutFor(stake, odds);
  const redemption = await db.execute(sql`SELECT odds_boost_percent
    FROM promotion_redemptions WHERE bet_id = ${betId}
    ORDER BY redeemed_at ASC, id ASC LIMIT 1`);
  const boost = redemption.rows.length
    ? Number((redemption.rows[0] as { odds_boost_percent: string }).odds_boost_percent)
    : 0;
  const payout = applyOddsBoost(basePayout, boost);
  const result = await settleBetFunding(betId, bet.userId, stake, "won", payout);
  if (result !== "already") {
    await createNotification({ userId: bet.userId, type: "bet", title: "Apuesta ganada", message: `Ganaste $${payout.toFixed(2)} en tu apuesta #${betId}.` });
  }
}

/**
 * Settles score-based markets only after the same SportScore final result has remained
 * unchanged for the full five-minute grace window. Statistics-dependent markets stay
 * pending for operator review. Wallet movements reuse settleBetFunding's transactional
 * CAS and idempotency keys.
 */
export async function settleFinishedProviderEvent(
  eventId: number,
  homeScore: number,
  awayScore: number,
  providerExternalId: string,
): Promise<"settled" | "already" | "score_conflict" | "not_ready" | "no_admin"> {
  if (!Number.isSafeInteger(homeScore) || homeScore < 0
    || !Number.isSafeInteger(awayScore) || awayScore < 0
    || !providerExternalId.trim()) return "not_ready";

  const gate = await db.transaction(async tx => {
    const [event] = await tx.select().from(eventsTable).where(eq(eventsTable.id, eventId)).for("update").limit(1);
    if (!event || event.status === "finished" || event.status === "cancelled") return "already" as const;
    if (event.status !== "suspended") return "not_ready" as const;
    if (event.homeScore !== homeScore || event.awayScore !== awayScore) return "score_conflict" as const;

    const metadata = readProviderMetadata(event.sportDetails);
    const finality = readProviderFinality(metadata);
    if (!finality || finality.externalId !== providerExternalId
      || finality.homeScore !== homeScore || finality.awayScore !== awayScore
      || !isProviderFinalityMature(finality)) return "not_ready" as const;

    // Claim this exact result before touching selections or wallets. Provider syncs
    // compare sportDetails as well as status, so a correction cannot race this claim.
    if (!finality.settlementStartedAt) {
      const claimedMetadata = {
        ...metadata,
        providerFinality: { ...finality, settlementStartedAt: new Date().toISOString() },
      };
      const [claimed] = await tx.update(eventsTable).set({
        sportDetails: JSON.stringify(claimedMetadata),
        updatedAt: new Date(),
      }).where(and(
        eq(eventsTable.id, eventId),
        eq(eventsTable.status, "suspended"),
        eq(eventsTable.homeScore, homeScore),
        eq(eventsTable.awayScore, awayScore),
        event.sportDetails === null ? isNull(eventsTable.sportDetails) : eq(eventsTable.sportDetails, event.sportDetails),
      )).returning({ id: eventsTable.id });
      if (!claimed) return "not_ready" as const;
    }
    return "ready" as const;
  });
  if (gate !== "ready") return gate;

  // Audit records require a real, active privileged actor. Include superadmin installations.
  // Attribute automated financial decisions to the configured super-admin, not
  // an arbitrary staff account. The audit metadata still marks the action as automatic.
  const [actor] = await db.select({ id: usersTable.id }).from(usersTable)
    .innerJoin(adminUserRolesTable, eq(adminUserRolesTable.userId, usersTable.id))
    .innerJoin(adminRolesTable, eq(adminRolesTable.id, adminUserRolesTable.roleId))
    .where(and(
      eq(adminRolesTable.key, "super_admin"),
      eq(usersTable.role, "admin"),
      eq(usersTable.status, "active"),
    ))
    .orderBy(usersTable.id).limit(1);
  if (!actor) return "no_admin";

  const [event] = await db.select().from(eventsTable).where(eq(eventsTable.id, eventId)).limit(1);
  if (!event || event.status !== "suspended" || event.homeScore !== homeScore || event.awayScore !== awayScore) return "already";
  const markets = await db.select().from(marketsTable).where(eq(marketsTable.eventId, eventId));
  const marketById = new Map(markets.map(market => [market.id, market]));
  const selections = await db.select().from(betSelectionsTable).where(eq(betSelectionsTable.eventId, eventId));

  let pendingManualSelections = 0;
  for (const selection of selections) {
    if (selection.status !== "pending") continue;
    const market = marketById.get(selection.marketId);
    const outcome = market
      ? resolveSelectionWithStatistics(market.type, selection.oddsLabel, homeScore, awayScore, null)
      : "manual";
    if (outcome === "manual") { pendingManualSelections++; continue; }
    await db.update(betSelectionsTable).set({ status: outcome })
      .where(and(eq(betSelectionsTable.id, selection.id), eq(betSelectionsTable.status, "pending")));
  }

  // A combination is settled only when every leg has left pending status.
  for (const betId of new Set(selections.map(selection => selection.betId))) {
    await resolveBetIfComplete(betId);
  }

  await db.transaction(async tx => {
    const [finished] = await tx.update(eventsTable).set({ status: "finished", updatedAt: new Date() })
      .where(and(eq(eventsTable.id, eventId), eq(eventsTable.status, "suspended"),
        eq(eventsTable.homeScore, homeScore), eq(eventsTable.awayScore, awayScore)))
      .returning({ id: eventsTable.id });
    if (!finished) return;
    await recordBetSettlementAudit(tx, {
      idempotencyKey: `event-auto-settle:${eventId}:${providerExternalId}:${homeScore}:${awayScore}`,
      action: "event_settled", entityType: "event", entityId: eventId, eventId,
      performedBy: actor.id, outcome: "finished", homeScore, awayScore,
      notes: "Liquidación automática tras cinco minutos con resultado final estable de SportScore",
      metadata: {
        source: "sportscore",
        providerExternalId,
        automatic: true,
        gracePeriodMs: 5 * 60_000,
        pendingManualSelections,
        statisticsProvided: false,
      },
    });
  });
  return "settled";
}
