import { test } from "node:test";
import assert from "node:assert/strict";
import { parseBettingSettings, parseStake, detectOddsChanges, exceedsExposure, DEFAULT_BETTING_SETTINGS } from "./bet-rules";

test("parseBettingSettings: valores por defecto ante datos ausentes o rotos", () => {
  assert.deepEqual(parseBettingSettings(undefined), DEFAULT_BETTING_SETTINGS);
  assert.deepEqual(parseBettingSettings("{no es json"), DEFAULT_BETTING_SETTINGS);
  assert.deepEqual(parseBettingSettings(""), DEFAULT_BETTING_SETTINGS);
});

test("parseBettingSettings: lee los valores guardados y completa los que faltan", () => {
  const settings = parseBettingSettings(JSON.stringify({ minStake: 5, maxStake: 200, maxPayout: 5000, acceptOddsChanges: false }));
  assert.equal(settings.minStake, 5);
  assert.equal(settings.maxStake, 200);
  assert.equal(settings.acceptOddsChanges, false);
  assert.equal(settings.maxEventExposure, 0);
  assert.equal(parseBettingSettings(JSON.stringify({ maxEventExposure: "2500" })).maxEventExposure, 2500);
  assert.equal(parseBettingSettings(JSON.stringify({ maxEventExposure: -10 })).maxEventExposure, 0);
  assert.equal(parseBettingSettings(JSON.stringify({ minStake: "abc" })).minStake, 1);
});

test("parseStake: positivo y con máximo 2 decimales", () => {
  assert.equal(parseStake(10), 10);
  assert.equal(parseStake("12.5"), 12.5);
  assert.equal(parseStake(0.01), 0.01);
  for (const bad of [0, -3, "abc", 10.005, "10.123", Number.NaN, Infinity, null, undefined, {}]) {
    assert.equal(parseStake(bad), null, String(bad));
  }
});

test("detectOddsChanges: detecta cambios, ignora iguales y clientes sin cuota esperada", () => {
  const current = new Map([[1, 2.5], [2, 1.9], [3, 3.0]]);
  const changes = detectOddsChanges([
    { oddsId: 1, expected: 2.5 },
    { oddsId: 2, expected: 2.1 },
    { oddsId: 3, expected: undefined },
    { oddsId: 4, expected: 5 },
  ], current);
  assert.deepEqual(changes, [{ oddsId: 2, previous: 2.1, current: 1.9 }]);
  assert.deepEqual(detectOddsChanges([{ oddsId: 1, expected: "2.50" }], current), []);
  assert.equal(detectOddsChanges([{ oddsId: 1, expected: 2.51 }], current).length, 1);
  assert.equal(detectOddsChanges([{ oddsId: 1, expected: 2.504 }], current).length, 0);
});

test("exceedsExposure: sin límite, justo en el límite y por encima", () => {
  assert.equal(exceedsExposure(1_000_000, 1_000_000, 0), false);
  assert.equal(exceedsExposure(400, 100, 500), false);
  assert.equal(exceedsExposure(400, 100.01, 500), true);
  assert.equal(exceedsExposure(0, 600, 500), true);
});
