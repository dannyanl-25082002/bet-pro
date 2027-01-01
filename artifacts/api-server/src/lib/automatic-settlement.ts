import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  db, betsTable, betSelectionsTable, eventsTable, marketsTable, oddsTable,
} from "@workspace/db";
import { enqueueNotification } from "./notifications";
import { getPaymentBalances, settleBetFunding } from "./funds";
import { recordBetSettlementAudit } from "./bet-settlement-audit";
import { applyOddsBoost, combineOdds, payoutFor } from "./money";
import { resolveSelectionWithStatistics } from "./settlement-context";
import { isProviderFinalityMature, isProviderResultReviewRequired, readProviderFinality, readProviderMetadata } from "./sportscore-finality";

async function resolveBetIfComplete(tx: any, betId: number): Promise<void> {
  const [bet] = await tx.select().from(betsTable).where(eq(betsTable.id, betId)).for("update").limit(1);
  if (!bet || bet.status !== "pending") return;

  const selections = await tx.select().from(betSelectionsTable).where(eq(betSelectionsTable.betId, betId));
  if (selections.length === 0 || selections.some((selection: any) => selection.status === "pending")) return;

  const stake = Number(bet.amount);
  if (selections.some((selection: any) => selection.status === "lost")) {
    const result = await settleBetFunding(betId, bet.userId, stake, "lost", 0, undefined, undefined, tx);
    if (result !== "already") await enqueueNotification(tx, { userId: bet.userId, type: "bet", title: "Apuesta perdida", message: `Tu apuesta #${betId} no fue acertada.` }, `bet-settlement:${betId}`);
    return;
  }

  const won = selections.filter((selection: any) => selection.status === "won");
  if (won.length === 0) {
    const result = await settleBetFunding(betId, bet.userId, stake, "cancelled", 0, "Todas las selecciones fueron anuladas", undefined, tx);
    if (result !== "already") await enqueueNotification(tx, { userId: bet.userId, type: "bet", title: "Apuesta reembolsada", message: `Tu apuesta #${betId} fue anulada y el importe fue reembolsado.` }, `bet-settlement:${betId}`);
    return;
  }

  const odds = combineOdds(won.map((selection: any) => selection.oddsValue));
  const basePayout = payoutFor(stake, odds);
  const redemption = await tx.execute(sql`SELECT odds_boost_percent
    FROM promotion_redemptions WHERE bet_id = ${betId}
    ORDER BY redeemed_at ASC, id ASC LIMIT 1`);
  const boost = redemption.rows.length
    ? Number((redemption.rows[0] as { odds_boost_percent: string }).odds_boost_percent)
    : 0;
  const payout = applyOddsBoost(basePayout, boost);
  const result = await settleBetFunding(betId, bet.userId, stake, "won", payout, undefined, undefined, tx);
  if (result !== "already") await enqueueNotification(tx, { userId: bet.userId, type: "bet", title: "Apuesta ganada", message: "Ganaste $" + payout.toFixed(2) + " en tu apuesta #" + betId + "." }, `bet-settlement:${betId}`);
}

/**
 * Settles a mature SportScore result atomically. The event row lock is held from
 * finality validation through selection resolution, wallet movements and event
 * closure. Provider corrections therefore serialize behind this transaction.
 * Any interruption rolls back every selection and financial mutation together.
 */
export async function settleFinishedProviderEvent(
  eventId: number,
  homeScore: number,
  awayScore: number,
  providerExternalId: string,
): Promise<"settled" | "already" | "score_conflict" | "not_ready"> {
  if (!Number.isSafeInteger(homeScore) || homeScore < 0
    || !Number.isSafeInteger(awayScore) || awayScore < 0
    || !providerExternalId.trim()) return "not_ready";

  // Fast preflight avoids touching legacy funding allocation rows for events
  // that are not eligible. All conditions are revalidated under the row lock below.
  const [candidate] = await db.select().from(eventsTable).where(eq(eventsTable.id, eventId)).limit(1);
  if (!candidate || candidate.status === "finished" || candidate.status === "cancelled") return "already";
  if (candidate.status !== "suspended") return "not_ready";
  if (candidate.homeScore !== homeScore || candidate.awayScore !== awayScore) return "score_conflict";
  const candidateMetadata = readProviderMetadata(candidate.sportDetails);
  const candidateFinality = readProviderFinality(candidateMetadata);
  if (isProviderResultReviewRequired(candidateMetadata)
    || !candidateFinality || candidateFinality.externalId !== providerExternalId
    || candidateFinality.homeScore !== homeScore || candidateFinality.awayScore !== awayScore
    || !isProviderFinalityMature(candidateFinality)
    || (candidateFinality.settlementLeaseUntil && Date.parse(candidateFinality.settlementLeaseUntil) > Date.now())) {
    return "not_ready";
  }

  const result = await db.transaction(async (tx) => {
    const [event] = await tx.select().from(eventsTable)
      .where(eq(eventsTable.id, eventId)).for("update").limit(1);
    if (!event || event.status === "finished" || event.status === "cancelled") return "already" as const;
    if (event.status !== "suspended") return "not_ready" as const;
    if (event.homeScore !== homeScore || event.awayScore !== awayScore) return "score_conflict" as const;

    const metadata = readProviderMetadata(event.sportDetails);
    // A provider correction observed while an older settlement was claimed is
    // a manual-review boundary. Never continue resolving selections from the
    // previously claimed score after that incident has been recorded.
    if (isProviderResultReviewRequired(metadata)) return "not_ready" as const;
    const finality = readProviderFinality(metadata);
    if (!finality || finality.externalId !== providerExternalId
      || finality.homeScore !== homeScore || finality.awayScore !== awayScore
      || !isProviderFinalityMature(finality)) return "not_ready" as const;
    // Honor a lease left by a previous version, but never create a lease that can
    // expire while this transaction is still working: PostgreSQL row lock is the
    // exclusive claim for the complete operation.
    if (finality.settlementLeaseUntil && Date.parse(finality.settlementLeaseUntil) > Date.now()) {
      return "not_ready" as const;
    }

    const markets = await tx.select().from(marketsTable).where(eq(marketsTable.eventId, eventId));
    const marketById = new Map(markets.map((market: any) => [market.id, market]));
    const selections = await tx.select().from(betSelectionsTable).where(eq(betSelectionsTable.eventId, eventId));
    const betIds = [...new Set(selections.map(selection => selection.betId))];
    if (betIds.length > 0) {
      const pendingBets = await tx.select().from(betsTable).where(
        and(eq(betsTable.status, "pending"), inArray(betsTable.id, betIds)),
      );
      // Rebuild legacy funding allocations using this transaction executor. If
      // finality validation, selection resolution, audit or payout fails, the
      // allocation rows and retained balances roll back with the settlement.
      for (const userId of [...new Set(pendingBets.map(bet => bet.userId))]) {
        await getPaymentBalances(userId, tx);
      }
    }
    let pendingManualSelections = 0;

    for (const selection of selections) {
      if (selection.status !== "pending") continue;
      const market = marketById.get(selection.marketId) as typeof markets[number] | undefined;
      const outcome = market
        ? resolveSelectionWithStatistics(market.type, selection.oddsLabel, homeScore, awayScore, null)
        : "manual";
      if (outcome === "manual") { pendingManualSelections++; continue; }
      await tx.update(betSelectionsTable).set({ status: outcome })
        .where(and(eq(betSelectionsTable.id, selection.id), eq(betSelectionsTable.status, "pending")));
      await recordBetSettlementAudit(tx, {
        idempotencyKey: `selection-auto-settle:${selection.id}:${providerExternalId}:${homeScore}:${awayScore}`,
        action: "selection_resolved", entityType: "selection", entityId: selection.id,
        eventId, betId: selection.betId, selectionId: selection.id,
        performedBy: null, outcome, homeScore, awayScore,
        metadata: { actorType: "system", source: "sportscore", providerExternalId },
      });
    }

    for (const betId of new Set(selections.map(selection => selection.betId))) {
      await resolveBetIfComplete(tx, betId);
    }

    // Close every market and odd in the same transaction as event finalization.
    // Bets and selections remain untouched as historical records.
    const marketIds = markets.map((market: any) => market.id);
    if (marketIds.length > 0) {
      await tx.update(oddsTable).set({ isActive: false, updatedAt: new Date() })
        .where(inArray(oddsTable.marketId, marketIds));
      await tx.update(marketsTable).set({ isActive: false, isLocked: true })
        .where(and(eq(marketsTable.eventId, eventId), inArray(marketsTable.id, marketIds)));
    }

    const [finished] = await tx.update(eventsTable).set({ status: "finished", updatedAt: new Date() })
      .where(and(
        eq(eventsTable.id, eventId),
        eq(eventsTable.status, "suspended"),
        eq(eventsTable.homeScore, homeScore),
        eq(eventsTable.awayScore, awayScore),
        event.sportDetails === null ? isNull(eventsTable.sportDetails) : eq(eventsTable.sportDetails, event.sportDetails),
      )).returning({ id: eventsTable.id });
    if (!finished) throw new Error("Provider event changed while its settlement lock was held");

    await recordBetSettlementAudit(tx, {
      idempotencyKey: `event-auto-settle:${eventId}:${providerExternalId}:${homeScore}:${awayScore}`,
      action: "event_settled", entityType: "event", entityId: eventId, eventId,
      performedBy: null, outcome: "finished", homeScore, awayScore,
      notes: "Liquidación automática tras cinco minutos con resultado final estable de SportScore",
      metadata: {
        source: "sportscore", actorType: "system", providerExternalId, automatic: true,
        gracePeriodMs: 5 * 60_000, pendingManualSelections, statisticsProvided: false,
        finalityRevision: finality.revision,
      },
    });
    return "settled" as const;
  });

  return result;
}
