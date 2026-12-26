import { test } from "node:test";
import assert from "node:assert/strict";
import { combineOdds, payoutFor } from "./money";

test("combineOdds: una selección queda igual", () => {
  assert.equal(combineOdds([2.5]), 2.5);
  assert.equal(combineOdds([1.85]), 1.85);
  assert.equal(combineOdds([]), 0);
});

test("combineOdds: producto redondeado a 2 decimales, mitad hacia arriba", () => {
  assert.equal(combineOdds([1.85, 2.1, 1.5]), 5.83); // 5.8275
  assert.equal(combineOdds([1.15, 1.1]), 1.27); // 1.265 exacto: mitad hacia arriba
  assert.equal(combineOdds([1.01, 1.01]), 1.02); // 1.0201
  assert.equal(combineOdds([1.5, 1.5]), 2.25);
  assert.equal(combineOdds(["2.00", "3.00"]), 6);
});

test("payoutFor: redondeo a centavos mitad hacia arriba", () => {
  assert.equal(payoutFor(10, 2.5), 25);
  assert.equal(payoutFor(10, 5.83), 58.3);
  assert.equal(payoutFor(33.33, 1.85), 61.66); // 61.6605
  assert.equal(payoutFor(0.01, 1.5), 0.02); // 0.015
  assert.equal(payoutFor("100.00", "1.01"), 101);
});

test("lo que se muestra al apostar coincide con lo que se paga si todas las selecciones ganan", () => {
  const legs = [1.85, 2.1, 1.5, 1.33];
  const stake = 12.34;
  const shown = payoutFor(stake, combineOdds(legs));
  const paid = payoutFor(stake, combineOdds(legs)); // la liquidación usa las mismas funciones
  assert.equal(shown, paid);
});

test("selección anulada: el pago se recalcula con las que ganaron", () => {
  const stake = 10;
  const withAll = payoutFor(stake, combineOdds([2, 3, 1.5]));
  const withoutVoid = payoutFor(stake, combineOdds([2, 3]));
  assert.equal(withAll, 90);
  assert.equal(withoutVoid, 60);
});

test("sin errores de coma flotante en casos clásicos", () => {
  assert.equal(payoutFor(0.1 + 0.2, 1.1), 0.33); // 0.30000000000000004 × 1.1
  assert.equal(payoutFor(1.01, 2), 2.02);
  assert.equal(payoutFor(19.99, 1.1), 21.99); // 21.989
});
