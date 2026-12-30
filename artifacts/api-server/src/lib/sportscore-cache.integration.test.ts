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
    assert.equal(calls, 2, "only one caller should fetch today and tomorrow across concurrent DB transactions");
    assert.equal(results.every(result => result.matches.length === 2), true);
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
