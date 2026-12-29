import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveSelectionWithStatistics } from "./settlement-context";

test("first-half markets require and use half-time scores", () => {
  assert.equal(resolveSelectionWithStatistics("first_half", "Local", 2, 1, null), "manual");
  assert.equal(resolveSelectionWithStatistics("first_half", "Local", 2, 1, { firstHalfHomeScore: 1, firstHalfAwayScore: 0 }), "won");
});
test("second half can be derived from verified half-time and final scores", () => {
  assert.equal(resolveSelectionWithStatistics("second_half", "Visitante", 2, 2, { firstHalfHomeScore: 2, firstHalfAwayScore: 0 }), "won");
});
test("corners and cards never settle without verified statistics", () => {
  assert.equal(resolveSelectionWithStatistics("corners", "Over 8.5", 3, 2, null), "manual");
  assert.equal(resolveSelectionWithStatistics("cards", "Over 3.5", 3, 2, { homeCards: 2, awayCards: 2 }), "won");
});
test("player markets match exact player and stat, otherwise remain manual", () => {
  const stats = { playerStats: [{ player: "A. Player", stat: "goals", value: 1 }] };
  assert.equal(resolveSelectionWithStatistics("player_goals", "A. Player Over 0.5", 1, 0, stats), "won");
  assert.equal(resolveSelectionWithStatistics("player_goals", "Other Player Over 0.5", 1, 0, stats), "manual");
});
test("quarter-line statistics remain manual", () => {
  assert.equal(resolveSelectionWithStatistics("corners", "Over 8.25", 1, 0, { homeCorners: 5, awayCorners: 5 }), "manual");
});
