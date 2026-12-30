import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

/**
 * PostgreSQL regression coverage for the exact primitives used by automatic
 * settlement: a row lock held through the transaction and rollback of all
 * related writes when a worker is interrupted.
 */
test("settlement row lock serializes a concurrent provider correction", { skip: !process.env.DATABASE_URL }, async () => {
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

test("interrupted settlement rolls back selection, bet and wallet writes together", { skip: !process.env.DATABASE_URL }, async () => {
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


test("two automatic settlement workers settle one real PostgreSQL event only once", { skip: !process.env.DATABASE_URL }, async () => {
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
    if (eventId !== undefined) {
      await db.execute(sql`DELETE FROM bet_settlement_audit WHERE event_id = ${eventId}`);
      await db.delete(eventsTable).where(sql`${eventsTable.id} = ${eventId}`);
    }
    if (homeTeamId !== undefined) await db.delete(teamsTable).where(sql`${teamsTable.id} = ${homeTeamId}`);
    if (awayTeamId !== undefined) await db.delete(teamsTable).where(sql`${teamsTable.id} = ${awayTeamId}`);
    if (leagueId !== undefined) await db.delete(leaguesTable).where(sql`${leaguesTable.id} = ${leagueId}`);
    if (sportId !== undefined) await db.delete(sportsTable).where(sql`${sportsTable.id} = ${sportId}`);
  }
});


test("a provider score correction committed before the settlement lock cannot settle the old score", { skip: !process.env.DATABASE_URL }, async () => {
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
      await db.execute(sql`DELETE FROM bet_settlement_audit WHERE event_id = ${eventId}`);
      await db.delete(eventsTable).where(sql`${eventsTable.id} = ${eventId}`);
    }
    if (homeTeamId !== undefined) await db.delete(teamsTable).where(sql`${teamsTable.id} = ${homeTeamId}`);
    if (awayTeamId !== undefined) await db.delete(teamsTable).where(sql`${teamsTable.id} = ${awayTeamId}`);
    if (leagueId !== undefined) await db.delete(leaguesTable).where(sql`${leaguesTable.id} = ${leagueId}`);
    if (sportId !== undefined) await db.delete(sportsTable).where(sql`${sportsTable.id} = ${sportId}`);
    client.release();
  }
});
