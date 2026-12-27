import test from "node:test";
import assert from "node:assert/strict";
import { calculateCashoutOffer } from "./cashout-math";

test("cashout discounts expected value of a single pending selection", () => {
  assert.equal(calculateCashoutOffer(200, [2], [], 800), 92);
});

test("combined odds are multiplied and offer is capped by potential payout", () => {
  assert.equal(calculateCashoutOffer(600, [2, 3], [], 0), 100);
  assert.equal(calculateCashoutOffer(10, [1.01], [], 0), 9.9);
});

test("partially settled winning legs remain embedded in the stored potential payout", () => {
  // Original payout 600 = stake 100 × won leg 2 × pending leg 3; pending market now quotes 4.
  // Expected value = 600 / 4, less the 8% margin.
  assert.equal(calculateCashoutOffer(600, [4], [], 800), 138);
});

test("voided legs are neutralized using their original odds", () => {
  // Original payout 600 = 100 × voided leg 2 × pending leg 3. Removing the voided leg gives 100.
  assert.equal(calculateCashoutOffer(600, [3], [2], 0), 100);
});

test("invalid odds, margin, or payout never produce a positive offer", () => {
  assert.equal(calculateCashoutOffer(100, [], [], 500), 0);
  assert.equal(calculateCashoutOffer(100, [0], [], 500), 0);
  assert.equal(calculateCashoutOffer(100, [2], [0], 500), 0);
  assert.equal(calculateCashoutOffer(100, [2], [], 5000), 0);
  assert.equal(calculateCashoutOffer(-1, [2], [], 500), 0);
});
