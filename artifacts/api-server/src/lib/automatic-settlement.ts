import { and, eq } from "drizzle-orm";
import {
  db, betsTable, betSelectionsTable, eventsTable, marketsTable, usersTable,
} from "@workspace/db";
import { createNotification } from "./notifications";
import { settleBetFunding } from "./funds";
import { recordBetSettlementAudit } from "./bet-settlement-audit";
import { applyOddsBoost, combineOdds, payoutFor } from "./money";
import { resolveSelectionWithStatistics } from "./settlement-context";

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

import { sql } from "drizzle-orm";

/**
 * Settles score-based markets after SportScore reports a completed fixture.
 * Markets requiring statistics stay pending for an operator; no statistics are inferred.
 * All transitions are retryable and the wallet operation is protected by settleBetFunding's CAS/idempotency.
 */
export async function settleFinishedProviderEvent(
  eventId: number,
  homeScore: number,
  awayScore: number,
): Promise<"settled" | "already" | "score_conflict" | "no_admin"> {
  if (!Number.isInteger(homeScore) || homeScore < 0 || !Number.isInteger(awayScore) || awayScore < 0) return "already";

  // The audit table requires a real admin actor. The automated source is explicitly identified in metadata.
  const [actor] = await db.select({ id: usersTable.id }).from(usersTable)
    .where(and(eq(usersTable.role, "admin"), eq(usersTable.status, "active"))).orderBy(usersTable.id).limit(1);
  if (!actor) return "no_admin";

  const gate = await db.transaction(async tx => {
    const [event] = await tx.select().from(eventsTable).where(eq(eventsTable.id, eventId)).for("update").limit(1);
    if (!event || event.status === "finished" || event.status === "cancelled") return "already" as const;
    if (event.status === "suspended" && (event.homeScore !== homeScore || event.awayScore !== awayScore)) return "score_conflict" as const;
    if (!["upcoming", "live", "suspended"].includes(event.status)) return "already" as const;
    await tx.update(eventsTable).set({
      status: "suspended", homeScore, awayScore, updatedAt: new Date(),
    }).where(eq(eventsTable.id, eventId));
    return "ready" as const;
  });
  if (gate !== "ready") return gate;

  const [event] = await db.select().from(eventsTable).where(eq(eventsTable.id, eventId)).limit(1);
  if (!event) return "already";
  const markets = await db.select().from(marketsTable).where(eq(marketsTable.eventId, eventId));
  const marketById = new Map(markets.map(market => [market.id, market]));
  const selections = await db.select().from(betSelectionsTable).where(eq(betSelectionsTable.eventId, eventId));

  for (const selection of selections) {
    if (selection.status !== "pending") continue;
    const market = marketById.get(selection.marketId);
    const outcome = market
      ? resolveSelectionWithStatistics(market.type, selection.oddsLabel, homeScore, awayScore, null)
      : "manual";
    if (outcome === "manual") continue;
    await db.update(betSelectionsTable).set({ status: outcome })
      .where(and(eq(betSelectionsTable.id, selection.id), eq(betSelectionsTable.status, "pending")));
  }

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
      idempotencyKey: `event-auto-settle:${eventId}:${homeScore}:${awayScore}`,
      action: "event_settled", entityType: "event", entityId: eventId, eventId,
      performedBy: actor.id, outcome: "finished", homeScore, awayScore,
      notes: "Liquidación automática tras resultado final confirmado por SportScore",
      metadata: {
        source: "sportscore",
        automatic: true,
        pendingManualSelections: selections.filter(selection => selection.status === "pending").length,
        statisticsProvided: false,
      },
    });
  });
  return "settled";
}
