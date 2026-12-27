import test from "node:test";
import assert from "node:assert/strict";
import { calculateCashoutOffer } from "./cashout-math";

test("cashout discounts the expected value of a single pending selection", () => {
  assert.equal(calculateCashoutOffer(200, [2], [], [2], 800), 92);
});

test("combined odds are multiplied and offer is capped by potential payout", () => {
  assert.equal(calculateCashoutOffer(600, [2, 3], [], [2, 3], 0), 100);
  assert.equal(calculateCashoutOffer(10, [1.01], [], [1.01], 0), 9.9);
});

test("partially settled winning legs retain their original odds", () => {
  // Original payout 600 = stake 100 × 2 × 3. First leg won at 2; remaining leg now 4.
  // Revised expected payout is 100 × 2 × 4 = 800; 8% margin = 736.
  assert.equal(calculateCashoutOffer(600, [2, 3], [2], [4], 800), 736);
});

test("voided legs are neutral while their original odds remain in the payout baseline", () => {
  // Original payout 600 = 100 × 2 × 3; first leg voided, remaining leg stays at 3.
  assert.equal(calculateCashoutOffer(600, [2, 3], [], [3], 0), 300);
});

test("invalid odds, margin, or payout never produce a positive offer", () => {
  assert.equal(calculateCashoutOffer(100, [], [], [2], 500), 0);
  assert.equal(calculateCashoutOffer(100, [0], [], [2], 500), 0);
  assert.equal(calculateCashoutOffer(100, [2], [], [0], 500), 0);
  assert.equal(calculateCashoutOffer(100, [2], [], [2], 5000), 0);
  assert.equal(calculateCashoutOffer(-1, [2], [], [2], 500), 0);
});
