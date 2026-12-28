import test from "node:test";
import assert from "node:assert/strict";
import {
  clearSportScoreCache,
  getSportScoreMatches,
  normalizeSportScoreMatches,
} from "./sportscore-adapter";

test("normalizes documented SportScore match fields and excludes provider odds", () => {
  const matches = normalizeSportScoreMatches({
    matches: [{
      id: "match-1",
      slug: "home-v-away",
      home: "Home FC",
      away: "Away FC",
      home_score: "2",
      away_score: 1,
      status_text: "Live",
      kickoff: "2026-12-28T12:00:00Z",
      competition: "Premier League",
      odds: [{ value: 1.2 }],
    }],
  }, "football");

  assert.equal(matches.length, 1);
  assert.equal(matches[0].externalId, "match-1");
  assert.equal(matches[0].home, "Home FC");
  assert.equal(matches[0].away, "Away FC");
  assert.equal(matches[0].homeScore, 2);
  assert.equal(matches[0].awayScore, 1);
  assert.equal(matches[0].status, "live");
  assert.equal(matches[0].competition, "Premier League");
  assert.equal("odds" in matches[0], false);
});

test("ignores incomplete or malformed provider rows", () => {
  const matches = normalizeSportScoreMatches({
    matches: [
      { id: "missing-away", home: "Home FC" },
      null,
      { id: "valid", home: { name: "Home FC" }, away: { name: "Away FC" }, status_text: "Finished" },
    ],
  }, "basketball");
  assert.equal(matches.length, 1);
  assert.equal(matches[0].status, "finished");
});

test("uses a 60-second process cache and does not make duplicate upstream calls", async () => {
  clearSportScoreCache();
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    return new Response(JSON.stringify({ matches: [{ id: "1", home: "A", away: "B" }] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;

  try {
    const [first, second] = await Promise.all([
      getSportScoreMatches("tennis", 10, 1_000),
      getSportScoreMatches("tennis", 1, 1_000),
    ]);
    assert.equal(first.cacheHit, false);
    assert.equal(second.cacheHit, true);
    assert.equal(calls, 1);
    assert.equal(second.matches.length, 1);
    assert.equal(first.matches.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
    clearSportScoreCache();
  }
});
