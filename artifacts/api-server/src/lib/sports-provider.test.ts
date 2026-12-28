import test from "node:test";
import assert from "node:assert/strict";
import { isValidNormalizedEvent, safePollIntervalSeconds, SPORTS_CATALOG } from "./sports-provider";

const validEvent = {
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

test("normalized event validation accepts a complete event", () => {
  assert.equal(isValidNormalizedEvent(validEvent), true);
});

test("normalized event validation rejects missing participants and invalid timestamps", () => {
  assert.equal(isValidNormalizedEvent({ ...validEvent, participants: [validEvent.participants[0]] }), false);
  assert.equal(isValidNormalizedEvent({ ...validEvent, startsAt: "invalid" }), false);
});

test("normalized event validation rejects invalid status and participant roles", () => {
  assert.equal(isValidNormalizedEvent({ ...validEvent, status: "unknown" } as never), false);
  assert.equal(isValidNormalizedEvent({
    ...validEvent,
    participants: [{ ...validEvent.participants[0], role: "coach" }, validEvent.participants[1]],
  } as never), false);
});

test("normalized event validation rejects duplicate participants and negative scores", () => {
  assert.equal(isValidNormalizedEvent({
    ...validEvent,
    participants: [validEvent.participants[0], validEvent.participants[0]],
  }), false);
  assert.equal(isValidNormalizedEvent({ ...validEvent, score: { home: -1, away: 0 } }), false);
});

test("normalized event validation rejects malformed source update timestamps", () => {
  assert.equal(isValidNormalizedEvent({ ...validEvent, sourceUpdatedAt: "not-a-date" }), false);
});
