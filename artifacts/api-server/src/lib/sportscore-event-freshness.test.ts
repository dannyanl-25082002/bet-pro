import test from "node:test";
import assert from "node:assert/strict";
import {
  isStaleUpcomingProviderEvent,
  SPORT_SCORE_STALE_UPCOMING_GRACE_MS,
  SPORT_SCORE_STALE_LIVE_GRACE_MS,
} from "./sportscore-event-freshness";

test("keeps an upcoming fixture during the six-hour delay grace window", () => {
  const now = Date.parse("2027-01-01T12:00:00.000Z");
  const start = new Date(now - SPORT_SCORE_STALE_UPCOMING_GRACE_MS + 1);
  assert.equal(isStaleUpcomingProviderEvent("upcoming", start, now), false);
});

test("marks an old upcoming fixture stale after the grace window", () => {
  const now = Date.parse("2027-01-01T12:00:00.000Z");
  const start = new Date(now - SPORT_SCORE_STALE_UPCOMING_GRACE_MS - 1);
  assert.equal(isStaleUpcomingProviderEvent("upcoming", start, now), true);
});

test("expires live fixtures only after the longer twelve-hour recovery window", () => {
  const now = Date.parse("2027-01-01T12:00:00.000Z");
  assert.equal(isStaleUpcomingProviderEvent("live", new Date(now - SPORT_SCORE_STALE_LIVE_GRACE_MS + 1), now), false);
  assert.equal(isStaleUpcomingProviderEvent("live", new Date(now - SPORT_SCORE_STALE_LIVE_GRACE_MS - 1), now), true);
});

test("never expires finished, cancelled, suspended or malformed fixtures", () => {
  const now = Date.parse("2027-01-01T12:00:00.000Z");
  const oldStart = new Date(now - 48 * 60 * 60_000);
  for (const status of ["finished", "cancelled", "suspended"]) {
    assert.equal(isStaleUpcomingProviderEvent(status, oldStart, now), false);
  }
  assert.equal(isStaleUpcomingProviderEvent("upcoming", "invalid-date", now), false);
});
