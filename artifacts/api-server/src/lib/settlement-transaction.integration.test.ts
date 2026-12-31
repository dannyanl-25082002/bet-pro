import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

/**
 * PostgreSQL regression coverage for the exact primitives used by automatic
 * settlement: a row lock held through the transaction and rollback of all
 * related writes when a worker is interrupted.
 */
test("settlement row lock serializes a concurrent provider correction", { skip: !process.env.DATABASE_URL || process.env.CI !== "true" }, async () => {
  const { pool } = await import("@workspace/db");
  const table = "settlement_lock_test_" + randomUUID().replaceAll("-", "");
  const first = await pool.connect();
  const second = await pool.connect();
  try {
    await first.query(`CREATE TABLE ${table} (id integer PRIMARY KEY, event_status text NOT NULL, score integer NOT NULL)`);
    await first.query(`INSERT INTO ${table} (id, event_status, score) VALUES (1, 'suspended', 2)`);
    await first.query("BEGIN");
    await first.query(`SELECT id FROM ${table} WHERE id = 1 FOR UPDATE`);
    await second.query("BEGIN");
    await second.query("SET LOCAL lock_timeout = '150ms'");
    await assert.rejects(
      second.query(`UPDATE ${table} SET score = 3 WHERE id = 1`),
      (error: unknown) => Boolean(error && typeof error === "object" && "code" in error && error.code === "55P03"),
    );
    await second.query("ROLLBACK");
    await first.query(`UPDATE ${table} SET event_status = 'finished' WHERE id = 1`);
    await first.query("COMMIT");
    await second.query("BEGIN");
    const current = await second.query(`SELECT event_status, score FROM ${table} WHERE id = 1 FOR UPDATE`);
    assert.equal(current.rows[0].event_status, "finished");
    assert.equal(current.rows[0].score, 2);
    await second.query("ROLLBACK");
  } finally {
    try { await first.query("ROLLBACK"); } catch {}
    try { await second.query("ROLLBACK"); } catch {}
    await first.query(`DROP TABLE IF EXISTS ${table}`);
    first.release();
    second.release();
  }
});

test("interrupted settlement rolls back selection, bet and wallet writes together", { skip: !process.env.DATABASE_URL || process.env.CI !== "true" }, async () => {
  const { pool } = await import("@workspace/db");
  const table = "settlement_atomic_test_" + randomUUID().replaceAll("-", "");
  const client = await pool.connect();
  try {
    await client.query(`CREATE TABLE ${table} (
      id integer PRIMARY KEY,
      selection_status text NOT NULL,
      bet_status text NOT NULL,
      wallet_balance integer NOT NULL,
      event_status text NOT NULL
    )`);
    await client.query(`INSERT INTO ${table} VALUES (1, 'pending', 'pending', 100, 'suspended')`);
    await client.query("BEGIN");
    await client.query(`UPDATE ${table}
      SET selection_status = 'won', bet_status = 'won', wallet_balance = 250, event_status = 'finished'
      WHERE id = 1`);
    await client.query("ROLLBACK");
    const state = await client.query(`SELECT * FROM ${table} WHERE id = 1`);
    assert.deepEqual(state.rows[0], {
      id: 1,
      selection_status: "pending",
      bet_status: "pending",
      wallet_balance: 100,
      event_status: "suspended",
    });
  } finally {
    try { await client.query("ROLLBACK"); } catch {}
    await client.query(`DROP TABLE IF EXISTS ${table}`);
    client.release();
  }
});


test("two automatic settlement workers settle one real PostgreSQL event only once", { skip: !process.env.DATABASE_URL || process.env.CI !== "true" }, async () => {
  const { db, sportsTable, leaguesTable, teamsTable, eventsTable } = await import("@workspace/db");
  const { sql } = await import("drizzle-orm");
  const { settleFinishedProviderEvent } = await import("./automatic-settlement");
  const suffix = randomUUID();
  const providerExternalId = "integration-" + suffix;
  const slug = "settlement-integration-" + suffix;
  let sportId: number | undefined;
  let leagueId: number | undefined;
  let homeTeamId: number | undefined;
  let awayTeamId: number | undefined;
  let eventId: number | undefined;
  try {
    const [sport] = await db.insert(sportsTable).values({
      name: "Settlement integration " + suffix,
      slug,
      icon: "test",
    }).returning({ id: sportsTable.id });
    sportId = sport.id;
    const [league] = await db.insert(leaguesTable).values({
      name: "Settlement integration " + suffix,
      sportId,
      country: "Test",
    }).returning({ id: leaguesTable.id });
    leagueId = league.id;
    const [home] = await db.insert(teamsTable).values({
      name: "Home " + suffix,
      sportId,
      leagueId,
      country: "Test",
    }).returning({ id: teamsTable.id });
    homeTeamId = home.id;
    const [away] = await db.insert(teamsTable).values({
      name: "Away " + suffix,
      sportId,
      leagueId,
      country: "Test",
    }).returning({ id: teamsTable.id });
    awayTeamId = away.id;

    const now = Date.now();
    const finality = {
      provider: "SportScore",
      externalId: providerExternalId,
      homeScore: 2,
      awayScore: 1,
      firstSeenAt: new Date(now - 6 * 60_000).toISOString(),
      lastSeenAt: new Date(now).toISOString(),
      statusText: "Finished",
      revision: 1,
    };
    const [event] = await db.insert(eventsTable).values({
      sportId,
      leagueId,
      homeTeamId,
      awayTeamId,
      startTime: new Date(now - 90 * 60_000),
      status: "suspended",
      homeScore: 2,
      awayScore: 1,
      sportDetails: JSON.stringify({ providerFinality: finality }),
    }).returning({ id: eventsTable.id });
    eventId = event.id;

    const results = await Promise.all([
      settleFinishedProviderEvent(eventId, 2, 1, providerExternalId),
      settleFinishedProviderEvent(eventId, 2, 1, providerExternalId),
    ]);
    assert.equal(results.filter(value => value === "settled").length, 1);
    assert.equal(results.filter(value => value === "already").length, 1);

    const [stored] = await db.select({ status: eventsTable.status }).from(eventsTable)
      .where(sql`${eventsTable.id} = ${eventId}`).limit(1);
    assert.equal(stored.status, "finished");
    const audit = await db.execute(sql`SELECT id FROM bet_settlement_audit
      WHERE event_id = ${eventId} AND action = 'event_settled'`);
    assert.equal(audit.rows.length, 1);
  } finally {
    // Successful settlement writes an immutable audit row. Keep its referenced
    // fixture intact; the PostgreSQL test database is discarded after this CI job.
  }
});


test("a provider score correction committed before the settlement lock cannot settle the old score", { skip: !process.env.DATABASE_URL || process.env.CI !== "true" }, async () => {
  const { db, pool, sportsTable, leaguesTable, teamsTable, eventsTable } = await import("@workspace/db");
  const { sql } = await import("drizzle-orm");
  const { settleFinishedProviderEvent } = await import("./automatic-settlement");
  const suffix = randomUUID();
  const providerExternalId = "correction-" + suffix;
  let sportId: number | undefined;
  let leagueId: number | undefined;
  let homeTeamId: number | undefined;
  let awayTeamId: number | undefined;
  let eventId: number | undefined;
  const client = await pool.connect();
  try {
    const [sport] = await db.insert(sportsTable).values({
      name: "Correction integration " + suffix, slug: "correction-integration-" + suffix, icon: "test",
    }).returning({ id: sportsTable.id });
    sportId = sport.id;
    const [league] = await db.insert(leaguesTable).values({
      name: "Correction integration " + suffix, sportId, country: "Test",
    }).returning({ id: leaguesTable.id });
    leagueId = league.id;
    const [home] = await db.insert(teamsTable).values({
      name: "Correction home " + suffix, sportId, leagueId, country: "Test",
    }).returning({ id: teamsTable.id });
    homeTeamId = home.id;
    const [away] = await db.insert(teamsTable).values({
      name: "Correction away " + suffix, sportId, leagueId, country: "Test",
    }).returning({ id: teamsTable.id });
    awayTeamId = away.id;

    const now = Date.now();
    const finality = {
      provider: "SportScore", externalId: providerExternalId, homeScore: 2, awayScore: 1,
      firstSeenAt: new Date(now - 6 * 60_000).toISOString(),
      lastSeenAt: new Date(now).toISOString(), statusText: "Finished", revision: 1,
    };
    const [event] = await db.insert(eventsTable).values({
      sportId, leagueId, homeTeamId, awayTeamId,
      startTime: new Date(now - 90 * 60_000), status: "suspended",
      homeScore: 2, awayScore: 1, sportDetails: JSON.stringify({ providerFinality: finality }),
    }).returning({ id: eventsTable.id });
    eventId = event.id;

    await client.query("BEGIN");
    await client.query("SELECT id FROM events WHERE id = $1 FOR UPDATE", [eventId]);
    const settlement = settleFinishedProviderEvent(eventId, 2, 1, providerExternalId);
    await new Promise(resolve => setTimeout(resolve, 100));
    const corrected = {
      ...finality,
      homeScore: 3,
      awayScore: 1,
      firstSeenAt: new Date().toISOString(),
      lastSeenAt: new Date().toISOString(),
      revision: 2,
    };
    await client.query(
      "UPDATE events SET home_score = 3, away_score = 1, sport_details = $2 WHERE id = $1",
      [eventId, JSON.stringify({ providerFinality: corrected })],
    );
    await client.query("COMMIT");

    assert.equal(await settlement, "score_conflict");
    const [stored] = await db.select().from(eventsTable)
      .where(sql`${eventsTable.id} = ${eventId}`).limit(1);
    assert.equal(stored.status, "suspended");
    assert.equal(stored.homeScore, 3);
    assert.equal(stored.awayScore, 1);
  } finally {
    try { await client.query("ROLLBACK"); } catch {}
    if (eventId !== undefined) {
      await db.delete(eventsTable).where(sql`${eventsTable.id} = ${eventId}`);
    }
    if (homeTeamId !== undefined) await db.delete(teamsTable).where(sql`${teamsTable.id} = ${homeTeamId}`);
    if (awayTeamId !== undefined) await db.delete(teamsTable).where(sql`${teamsTable.id} = ${awayTeamId}`);
    if (leagueId !== undefined) await db.delete(leaguesTable).where(sql`${leaguesTable.id} = ${leagueId}`);
    if (sportId !== undefined) await db.delete(sportsTable).where(sql`${sportsTable.id} = ${sportId}`);
    client.release();
  }
});


test("automatic settlement interruption rolls back real selection, bet and wallet changes", { skip: !process.env.DATABASE_URL || process.env.CI !== "true" }, async () => {
  const {
    db, sportsTable, leaguesTable, teamsTable, eventsTable, marketsTable, oddsTable,
    usersTable, depositsTable, betsTable, betSelectionsTable, userPaymentBalancesTable, betFundingAllocationsTable, notificationsTable,
  } = await import("@workspace/db");
  const { sql } = await import("drizzle-orm");
  const { settleFinishedProviderEvent } = await import("./automatic-settlement");
  const suffix = randomUUID().replaceAll("-", "");
  const providerExternalId = "atomic-" + suffix;
  const triggerName = "settlement_abort_" + suffix;
  const functionName = "settlement_abort_fn_" + suffix;
  let sportId: number | undefined;
  let leagueId: number | undefined;
  let homeTeamId: number | undefined;
  let awayTeamId: number | undefined;
  let eventId: number | undefined;
  let marketId: number | undefined;
  let oddsId: number | undefined;
  let userId: number | undefined;
  let betId: number | undefined;
  try {
    const [sport] = await db.insert(sportsTable).values({
      name: "Atomic integration " + suffix, slug: "atomic-integration-" + suffix, icon: "test",
    }).returning({ id: sportsTable.id });
    sportId = sport.id;
    const [league] = await db.insert(leaguesTable).values({
      name: "Atomic integration " + suffix, sportId, country: "Test",
    }).returning({ id: leaguesTable.id });
    leagueId = league.id;
    const [home] = await db.insert(teamsTable).values({
      name: "Atomic home " + suffix, sportId, leagueId, country: "Test",
    }).returning({ id: teamsTable.id });
    homeTeamId = home.id;
    const [away] = await db.insert(teamsTable).values({
      name: "Atomic away " + suffix, sportId, leagueId, country: "Test",
    }).returning({ id: teamsTable.id });
    awayTeamId = away.id;

    const [user] = await db.insert(usersTable).values({
      name: "Atomic test",
      username: "atomic_" + suffix,
      email: "atomic_" + suffix + "@example.test",
      phone: "00000000",
      passwordHash: "not-a-real-password-hash",
      balance: "90.00",
      retainedBalance: "10.00",
    }).returning({ id: usersTable.id });
    userId = user.id;
    // Legacy user with approved deposit history but no payment-balance or
    // funding-allocation rows: settlement must seed these inside its transaction.
    await db.insert(depositsTable).values({
      userId, amount: "100.00", netAmount: "100.00", method: "transfermovil", status: "approved",
    });

    const [event] = await db.insert(eventsTable).values({
      sportId, leagueId, homeTeamId, awayTeamId,
      startTime: new Date(Date.now() - 90 * 60_000), status: "suspended",
      homeScore: 2, awayScore: 1,
      sportDetails: JSON.stringify({ providerFinality: {
        provider: "SportScore", externalId: providerExternalId, homeScore: 2, awayScore: 1,
        firstSeenAt: new Date(Date.now() - 6 * 60_000).toISOString(),
        lastSeenAt: new Date().toISOString(), statusText: "Finished", revision: 1,
      } }),
    }).returning({ id: eventsTable.id });
    eventId = event.id;

    const [market] = await db.insert(marketsTable).values({
      eventId, type: "winner", name: "Winner",
    }).returning({ id: marketsTable.id });
    marketId = market.id;
    const [odds] = await db.insert(oddsTable).values({
      marketId, label: "Local", value: "2.00",
    }).returning({ id: oddsTable.id });
    oddsId = odds.id;

    const [bet] = await db.insert(betsTable).values({
      userId, type: "single", amount: "10.00", totalOdds: "2.00", potentialWin: "20.00",
    }).returning({ id: betsTable.id });
    betId = bet.id;
    await db.insert(betSelectionsTable).values({
      betId, eventId, marketId, oddsId, oddsValue: "2.00", oddsLabel: "Local",
      marketName: "Winner", eventName: "Atomic integration",
    });
    await db.execute(sql.raw(`CREATE FUNCTION ${functionName}() RETURNS trigger LANGUAGE plpgsql AS $body$
      BEGIN
        IF NEW.event_id = ${eventId} AND NEW.action = 'event_settled' THEN
          RAISE EXCEPTION 'intentional settlement integration rollback';
        END IF;
        RETURN NEW;
      END
      $body$`));
    await db.execute(sql.raw(`CREATE TRIGGER ${triggerName} BEFORE INSERT ON bet_settlement_audit
      FOR EACH ROW EXECUTE FUNCTION ${functionName}()`));

    await assert.rejects(
      settleFinishedProviderEvent(eventId, 2, 1, providerExternalId),
      (error: unknown) => {
        const cause = error && typeof error === "object" && "cause" in error ? error.cause : error;
        return cause instanceof Error && cause.message.includes("intentional settlement integration rollback");
      },
    );
    const [storedEvent] = await db.select({ status: eventsTable.status }).from(eventsTable)
      .where(sql`${eventsTable.id} = ${eventId}`).limit(1);
    const [storedBet] = await db.select({ status: betsTable.status }).from(betsTable)
      .where(sql`${betsTable.id} = ${betId}`).limit(1);
    const [storedSelection] = await db.select({ status: betSelectionsTable.status }).from(betSelectionsTable)
      .where(sql`${betSelectionsTable.betId} = ${betId}`).limit(1);
    const [storedUser] = await db.select({ balance: usersTable.balance, retainedBalance: usersTable.retainedBalance })
      .from(usersTable).where(sql`${usersTable.id} = ${userId}`).limit(1);
    assert.equal(storedEvent.status, "suspended");
    assert.equal(storedBet.status, "pending");
    assert.equal(storedSelection.status, "pending");
    assert.equal(Number(storedUser.balance), 90);
    assert.equal(Number(storedUser.retainedBalance), 10);
    const balancesAfterRollback = await db.select().from(userPaymentBalancesTable)
      .where(sql`${userPaymentBalancesTable.userId} = ${userId}`);
    assert.equal(balancesAfterRollback.length, 0, "legacy payment balances seeded during settlement must roll back");
    const allocationsAfterRollback = await db.select().from(betFundingAllocationsTable)
      .where(sql`${betFundingAllocationsTable.betId} = ${betId}`);
    assert.equal(allocationsAfterRollback.length, 0, "legacy bet allocations and retained amounts must roll back");
    const operations = await db.execute(sql`SELECT id FROM financial_operations
      WHERE reference_type = 'bet' AND reference_id = ${betId}`);
    assert.equal(operations.rows.length, 0);
    const audit = await db.execute(sql`SELECT id FROM bet_settlement_audit WHERE event_id = ${eventId}`);
    assert.equal(audit.rows.length, 0);
  } finally {
    if (eventId !== undefined) {
      await db.execute(sql.raw(`DROP TRIGGER IF EXISTS ${triggerName} ON bet_settlement_audit`));
      await db.execute(sql.raw(`DROP FUNCTION IF EXISTS ${functionName}()`));
      await db.delete(betSelectionsTable).where(sql`${betSelectionsTable.eventId} = ${eventId}`);
      if (oddsId !== undefined) await db.delete(oddsTable).where(sql`${oddsTable.id} = ${oddsId}`);
      if (marketId !== undefined) await db.delete(marketsTable).where(sql`${marketsTable.id} = ${marketId}`);
      await db.delete(eventsTable).where(sql`${eventsTable.id} = ${eventId}`);
    }
    if (betId !== undefined) {
      await db.execute(sql`DELETE FROM financial_operations WHERE reference_type = 'bet' AND reference_id = ${betId}`);
      await db.delete(betFundingAllocationsTable).where(sql`${betFundingAllocationsTable.betId} = ${betId}`);
      await db.delete(betsTable).where(sql`${betsTable.id} = ${betId}`);
    }
    if (userId !== undefined) {
      await db.delete(depositsTable).where(sql`${depositsTable.userId} = ${userId}`);
      await db.execute(sql`DELETE FROM transactions WHERE user_id = ${userId}`);
      await db.delete(notificationsTable).where(sql`${notificationsTable.userId} = ${userId}`);
      await db.delete(userPaymentBalancesTable).where(sql`${userPaymentBalancesTable.userId} = ${userId}`);
      // Keep the synthetic user row in the disposable CI database; other FK-linked test fixtures are cleaned above.
    }
    if (oddsId !== undefined) await db.delete(oddsTable).where(sql`${oddsTable.id} = ${oddsId}`);
    if (marketId !== undefined) await db.delete(marketsTable).where(sql`${marketsTable.id} = ${marketId}`);
    if (homeTeamId !== undefined) await db.delete(teamsTable).where(sql`${teamsTable.id} = ${homeTeamId}`);
    if (awayTeamId !== undefined) await db.delete(teamsTable).where(sql`${teamsTable.id} = ${awayTeamId}`);
    if (leagueId !== undefined) await db.delete(leaguesTable).where(sql`${leaguesTable.id} = ${leagueId}`);
    if (sportId !== undefined) await db.delete(sportsTable).where(sql`${sportsTable.id} = ${sportId}`);
  }
});


test("a correction arriving after settlement is audited without changing the settled event", { skip: !process.env.DATABASE_URL || process.env.CI !== "true" }, async () => {
  const { db, sportsTable, leaguesTable, teamsTable, eventsTable } = await import("@workspace/db");
  const { sql } = await import("drizzle-orm");
  const { saveProviderIncident } = await import("./sportscore-live-sync");
  const suffix = randomUUID();
  let sportId: number | undefined;
  let leagueId: number | undefined;
  let homeTeamId: number | undefined;
  let awayTeamId: number | undefined;
  let eventId: number | undefined;
  try {
    const [sport] = await db.insert(sportsTable).values({
      name: "Post-settlement review " + suffix,
      slug: "post-settlement-review-" + suffix,
      icon: "test",
    }).returning({ id: sportsTable.id });
    sportId = sport.id;
    const [league] = await db.insert(leaguesTable).values({
      name: "Post-settlement review " + suffix, sportId, country: "Test",
    }).returning({ id: leaguesTable.id });
    leagueId = league.id;
    const [home] = await db.insert(teamsTable).values({
      name: "Review home " + suffix, sportId, leagueId, country: "Test",
    }).returning({ id: teamsTable.id });
    homeTeamId = home.id;
    const [away] = await db.insert(teamsTable).values({
      name: "Review away " + suffix, sportId, leagueId, country: "Test",
    }).returning({ id: teamsTable.id });
    awayTeamId = away.id;

    const metadata = {
      providerFinality: {
        provider: "SportScore", externalId: "post-settlement-" + suffix,
        homeScore: 2, awayScore: 1,
        firstSeenAt: new Date(Date.now() - 10 * 60_000).toISOString(),
        lastSeenAt: new Date().toISOString(), statusText: "Finished", revision: 1,
      },
    };
    const [event] = await db.insert(eventsTable).values({
      sportId, leagueId, homeTeamId, awayTeamId,
      startTime: new Date(Date.now() - 90 * 60_000),
      status: "finished", homeScore: 2, awayScore: 1,
      sportDetails: JSON.stringify(metadata),
    }).returning({ id: eventsTable.id });
    eventId = event.id;

    await saveProviderIncident(eventId, "suspended", metadata, "providerResultIssues", {
      provider: "SportScore",
      externalId: "post-settlement-" + suffix,
      reportedHomeScore: 3,
      reportedAwayScore: 1,
      reason: "provider_result_changed_during_settlement",
      detectedAt: new Date().toISOString(),
    }, JSON.stringify(metadata));

    const [stored] = await db.select().from(eventsTable)
      .where(sql`${eventsTable.id} = ${eventId}`).limit(1);
    const updated = JSON.parse(stored.sportDetails ?? "{}") as Record<string, unknown>;
    assert.equal(stored.status, "finished");
    assert.equal(stored.homeScore, 2);
    assert.equal(stored.awayScore, 1);
    assert.equal(updated.providerResultReviewRequired, true);
    assert.ok(Array.isArray(updated.providerResultReviews));
    const audit = await db.execute(sql`SELECT id FROM bet_settlement_audit
      WHERE event_id = ${eventId} AND action = 'provider_result_review'`);
    assert.equal(audit.rows.length, 1);
  } finally {
    // The immutable review audit references this fixture. CI uses a disposable DB.
  }
});
