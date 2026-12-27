import test from "node:test";
import assert from "node:assert/strict";
import { calculateCashoutOffer } from "./cashout-math";

test("cashout offer discounts the implied expected value by configured margin", () => {
  assert.equal(calculateCashoutOffer(200, [2], 800), 92);
});

test("combined odds are multiplied and offer is capped by potential payout", () => {
  assert.equal(calculateCashoutOffer(600, [2, 3], 0), 100);
  assert.equal(calculateCashoutOffer(10, [1.01], 0), 9.9);
});

test("invalid odds, margin, or payout never produce a positive offer", () => {
  assert.equal(calculateCashoutOffer(100, [], 500), 0);
  assert.equal(calculateCashoutOffer(100, [0], 500), 0);
  assert.equal(calculateCashoutOffer(100, [2], 5000), 0);
  assert.equal(calculateCashoutOffer(-1, [2], 500), 0);
});
