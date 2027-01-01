import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

test("PostgreSQL serializes SportScore cache refreshes across concurrent callers", { skip: !process.env.DATABASE_URL }, async () => {
  const { db } = await import("@workspace/db");
  const { sql } = await import("drizzle-orm");
  const { getSportScoreMatches } = await import("./sportscore-adapter");
  const { createRateLimiter } = await import("./rate-limit");
  const limiter = createRateLimiter();
  const budgetKey = "provider:sportscore:daily-requests";
  const originalFetch = globalThis.fetch;
  const now = Date.parse("2026-12-30T12:00:00Z");
  let calls = 0;

  try {
    await db.execute(sql`DELETE FROM sportscore_fixture_cache WHERE sport = 'football'`);
    await limiter.reset(budgetKey);
    globalThis.fetch = (async input => {
      calls++;
      const url = new URL(String(input));
      const date = url.searchParams.get("date")!;
      return new Response(JSON.stringify({ fixtures: [{
        id: date + "-fixture",
        home: "Home FC",
        away: "Away FC",
        status: "NS",
        time: date + "T18:00:00Z",
      }] }), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;

    const results = await Promise.all(Array.from({ length: 8 }, () => getSportScoreMatches("football", 20, now)));
    assert.equal(calls, 4, "only one caller should fetch the previous two days, today and tomorrow across concurrent DB transactions");
    assert.equal(results.every(result => result.matches.length === 2), true, "only today and tomorrow upcoming fixtures are returned");
    assert.equal(results.filter(result => result.cacheHit).length, 7);
  } finally {
    globalThis.fetch = originalFetch;
    await db.execute(sql`DELETE FROM sportscore_fixture_cache WHERE sport = 'football'`);
    await limiter.reset(budgetKey);
  }
});

test("PostgreSQL daily provider budget is atomic under concurrent reservations", { skip: !process.env.DATABASE_URL }, async () => {
  const { createRateLimiter } = await import("./rate-limit");
  const limiter = createRateLimiter();
  const key = "test:sportscore-concurrency:" + randomUUID();
  try {
    const results = await Promise.all(Array.from({ length: 30 }, () => limiter.hit(key, 10, 60_000)));
    assert.equal(results.filter(result => !result.limited).length, 10);
    assert.equal(results.filter(result => result.limited).length, 20);
  } finally {
    await limiter.reset(key);
  }
});


test("PostgreSQL persists retry backoff after a failed SportScore refresh", { skip: !process.env.DATABASE_URL }, async () => {
  const { db } = await import("@workspace/db");
  const { sql } = await import("drizzle-orm");
  const { getSportScoreMatches } = await import("./sportscore-adapter");
  const { createRateLimiter } = await import("./rate-limit");
  const limiter = createRateLimiter();
  const budgetKey = "provider:sportscore:daily-requests";
  const originalFetch = globalThis.fetch;
  const now = Date.parse("2026-12-30T12:00:00Z");
  let calls = 0;
  let failToday = false;

  try {
    await db.execute(sql`DELETE FROM sportscore_fixture_cache WHERE sport = 'tennis'`);
    await limiter.reset(budgetKey);
    globalThis.fetch = (async input => {
      calls++;
      const url = new URL(String(input));
      const date = url.searchParams.get("date");
      if (failToday && date === "2026-12-30") {
        return new Response("provider unavailable", { status: 503 });
      }
      return new Response(JSON.stringify({ fixtures: [{
        id: date + "-fixture",
        home: "Home Player",
        away: "Away Player",
        status: "NS",
        time: date + "T18:00:00Z",
      }] }), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;

    const initial = await getSportScoreMatches("tennis", 20, now);
    assert.equal(initial.matches.length, 2);
    assert.equal(calls, 4);

    failToday = true;
    const stale = await getSportScoreMatches("tennis", 20, now + 60_001);
    assert.equal(calls, 5, "one refresh attempt is made after the one-minute TTL");
    assert.equal(stale.matches.length, 2, "the last successful upcoming fixtures remain available");

    const persisted = await db.execute(sql`
      SELECT extract(epoch FROM today_expires_at) * 1000 AS expires_ms, cached_at
      FROM sportscore_fixture_cache WHERE sport = 'tennis'
    `);
    const row = persisted.rows[0] as { expires_ms: string | number; cached_at: Date | string } | undefined;
    assert.ok(row, "shared cache row remains present");
    assert.ok(Number(row.expires_ms) > now + 60_001, "failed refresh backoff is persisted in PostgreSQL");
    assert.equal(new Date(row.cached_at).toISOString(), initial.cachedAt, "failed refresh does not advance cached_at");

    const withinBackoff = await getSportScoreMatches("tennis", 20, now + 90_000);
    assert.equal(calls, 5, "another process/cycle does not immediately retry the failed provider request");
    assert.equal(withinBackoff.matches.length, 2);
    assert.equal(withinBackoff.cacheHit, true);
  } finally {
    globalThis.fetch = originalFetch;
    await db.execute(sql`DELETE FROM sportscore_fixture_cache WHERE sport = 'tennis'`);
    await limiter.reset(budgetKey);
  }
});
