import test from "node:test";
import assert from "node:assert/strict";
import {
  SPORT_SCORE_FINALITY_GRACE_MS,
  isProviderFinalityMature,
  isProviderResultReviewRequired,
  isProviderSettlementResumable,
  readProviderFinality,
  updateProviderFinality,
} from "./sportscore-finality";

test("SportScore final result is not mature before five minutes", () => {
  const now = new Date("2026-12-30T12:00:00.000Z");
  const { finality } = updateProviderFinality({}, {
    externalId: "fixture-1", homeScore: 2, awayScore: 1, statusText: "Finished",
  }, now);
  assert.equal(isProviderFinalityMature(finality, now.getTime() + SPORT_SCORE_FINALITY_GRACE_MS - 1), false);
  assert.equal(isProviderFinalityMature(finality, now.getTime() + SPORT_SCORE_FINALITY_GRACE_MS), true);
});

test("repeated identical final result preserves the original grace-window start", () => {
  const first = new Date("2026-12-30T12:00:00.000Z");
  const later = new Date(first.getTime() + 2 * 60_000);
  const initial = updateProviderFinality({}, {
    externalId: "fixture-1", homeScore: 2, awayScore: 1, statusText: "Finished",
  }, first);
  const repeated = updateProviderFinality(initial.metadata, {
    externalId: "fixture-1", homeScore: 2, awayScore: 1, statusText: "Full time",
  }, later);
  assert.equal(repeated.finality.firstSeenAt, first.toISOString());
  assert.equal(repeated.finality.lastSeenAt, later.toISOString());
  assert.equal(repeated.corrected, false);
});

test("score correction resets the grace window and increments the revision", () => {
  const first = new Date("2026-12-30T12:00:00.000Z");
  const correctedAt = new Date(first.getTime() + 3 * 60_000);
  const initial = updateProviderFinality({}, {
    externalId: "fixture-1", homeScore: 2, awayScore: 1, statusText: "Finished",
  }, first);
  const corrected = updateProviderFinality(initial.metadata, {
    externalId: "fixture-1", homeScore: 2, awayScore: 2, statusText: "Finished",
  }, correctedAt);
  assert.equal(corrected.corrected, true);
  assert.equal(corrected.finality.firstSeenAt, correctedAt.toISOString());
  assert.equal(corrected.finality.revision, 2);
  assert.equal(isProviderFinalityMature(corrected.finality, correctedAt.getTime() + SPORT_SCORE_FINALITY_GRACE_MS - 1), false);
});

test("malformed provider finality metadata is rejected", () => {
  assert.equal(readProviderFinality({ providerFinality: { provider: "other" } }), null);
  const valid = updateProviderFinality({}, {
    externalId: "fixture-1", homeScore: 2, awayScore: 1, statusText: "Finished",
  }).metadata.providerFinality as Record<string, unknown>;
  assert.equal(readProviderFinality({ providerFinality: { ...valid, revision: 0 } }), null);
  assert.equal(readProviderFinality({ providerFinality: { ...valid, revision: 1.5 } }), null);
  assert.equal(readProviderFinality({ providerFinality: { ...valid, revision: Number.NaN } }), null);
  assert.equal(readProviderFinality({ providerFinality: { ...valid, settlementStartedAt: "invalid" } }), null);
  assert.equal(readProviderFinality({ providerFinality: { ...valid, settlementLeaseUntil: "invalid" } }), null);
});


test("a claimed mature settlement remains eligible for recovery after interruption", () => {
  const startedAt = new Date("2026-12-30T12:04:00.000Z");
  const { finality } = updateProviderFinality({}, {
    externalId: "fixture-recovery", homeScore: 3, awayScore: 0, statusText: "Finished",
  }, new Date("2026-12-30T12:00:00.000Z"));
  const claimed = { ...finality, settlementStartedAt: startedAt.toISOString() };
  assert.equal(isProviderSettlementResumable(claimed, Date.parse("2026-12-30T12:04:59.999Z")), false);
  assert.equal(isProviderSettlementResumable(claimed, Date.parse("2026-12-30T12:05:00.000Z")), true);
  const leased = { ...claimed, settlementLeaseUntil: "2026-12-30T12:07:00.000Z" };
  assert.equal(isProviderSettlementResumable(leased, Date.parse("2026-12-30T12:06:59.999Z")), false);
  assert.equal(isProviderSettlementResumable(leased, Date.parse("2026-12-30T12:07:00.000Z")), true);
});


test("provider correction review hold blocks automatic settlement until reviewed", () => {
  assert.equal(isProviderResultReviewRequired({}), false);
  assert.equal(isProviderResultReviewRequired({ providerResultReviewRequired: false }), false);
  assert.equal(isProviderResultReviewRequired({ providerResultReviewRequired: true }), true);
});
