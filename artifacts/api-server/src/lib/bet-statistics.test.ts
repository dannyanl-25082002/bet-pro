import test from "node:test";
import assert from "node:assert/strict";
import { calculateWinRate } from "./bet-statistics";

test("win rate excludes pending, cancelled and cashed out bets by using decided wins and losses", () => {
  assert.equal(calculateWinRate(3, 1), 75);
});

test("win rate is zero when there are no decided bets", () => {
  assert.equal(calculateWinRate(0, 0), 0);
});

test("invalid counters cannot produce a misleading win rate", () => {
  assert.equal(calculateWinRate(-1, 2), 0);
  assert.equal(calculateWinRate(Number.NaN, 2), 0);
});
