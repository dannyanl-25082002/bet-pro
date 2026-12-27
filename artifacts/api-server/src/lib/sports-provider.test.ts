import test from "node:test";
import assert from "node:assert/strict";
import { isValidNormalizedEvent, safePollIntervalSeconds, SPORTS_CATALOG } from "./sports-provider";

test("multisport catalog contains the six requested sports", () => {
  assert.deepEqual(SPORTS_CATALOG.map(sport => sport.slug), [
    "futbol", "baloncesto", "tenis", "beisbol", "voleibol", "mma-boxeo",
  ]);
});

test("poll interval respects the provider minimum", () => {
  assert.equal(safePollIntervalSeconds(20, 60), 60);
  assert.equal(safePollIntervalSeconds(90, 60), 90);
});

test("poll interval rejects invalid or unsafe values", () => {
  assert.throws(() => safePollIntervalSeconds(5, 60), /INVALID_POLL_INTERVAL/);
  assert.throws(() => safePollIntervalSeconds(60, Number.NaN), /INVALID_POLL_INTERVAL/);
});

test("normalized event validation requires stable ids and participants", () => {
  const event = {
    externalId: "evt-1",
    sport: "basketball" as const,
    competition: { externalId: "league-1", name: "League" },
    participants: [
      { externalId: "team-a", name: "A", role: "home" as const },
      { externalId: "team-b", name: "B", role: "away" as const },
    ],
    startsAt: "2026-12-27T20:00:00.000Z",
    status: "upcoming" as const,
  };
  assert.equal(isValidNormalizedEvent(event), true);
  assert.equal(isValidNormalizedEvent({ ...event, participants: [event.participants[0]] }), false);
  assert.equal(isValidNormalizedEvent({ ...event, startsAt: "invalid" }), false);
});
