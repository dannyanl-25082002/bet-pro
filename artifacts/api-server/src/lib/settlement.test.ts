import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveSelection, isEventBettable } from "./settlement";

test("1X2: local / empate / visitante", () => {
  assert.equal(resolveSelection("winner", "Local", 2, 1), "won");
  assert.equal(resolveSelection("winner", "Local", 1, 1), "lost");
  assert.equal(resolveSelection("winner", "Empate", 1, 1), "won");
  assert.equal(resolveSelection("winner", "Visitante", 0, 3), "won");
  assert.equal(resolveSelection("winner", "Visitante", 3, 0), "lost");
});

test("1X2: etiqueta desconocida (nombre de equipo) va a revisión manual, no a reembolso", () => {
  assert.equal(resolveSelection("winner", "Real Madrid", 2, 1), "manual");
});

test("doble oportunidad", () => {
  assert.equal(resolveSelection("double_chance", "Local o Empate", 1, 1), "won");
  assert.equal(resolveSelection("double_chance", "Local o Empate", 0, 1), "lost");
  assert.equal(resolveSelection("double_chance", "Empate o Visitante", 0, 1), "won");
  assert.equal(resolveSelection("double_chance", "Local o Visitante", 1, 1), "lost");
  assert.equal(resolveSelection("double_chance", "Local o Visitante", 2, 1), "won");
});

test("over/under: ganar, perder y push en línea entera", () => {
  assert.equal(resolveSelection("over_under", "Más de 2.5", 2, 1), "won");
  assert.equal(resolveSelection("over_under", "Menos de 2.5", 2, 1), "lost");
  assert.equal(resolveSelection("over_under", "Más de 3", 2, 1), "cancelled");
  assert.equal(resolveSelection("over_under", "Menos de 3", 2, 1), "cancelled");
  assert.equal(resolveSelection("over_under", "Más de 2.75", 2, 1), "manual");
});

test("hándicap: local, visitante, push y cuarto de punto", () => {
  assert.equal(resolveSelection("handicap", "Local -1", 3, 1), "won");
  assert.equal(resolveSelection("handicap", "Local -1", 2, 1), "cancelled");
  assert.equal(resolveSelection("handicap", "Local -1", 1, 1), "lost");
  assert.equal(resolveSelection("handicap", "Visitante +1.5", 2, 1), "won");
  assert.equal(resolveSelection("handicap", "Visitante +1", 2, 1), "cancelled");
  assert.equal(resolveSelection("handicap", "Local -0.25", 1, 0), "manual");
});

test("ambos anotan", () => {
  assert.equal(resolveSelection("both_score", "Sí", 1, 1), "won");
  assert.equal(resolveSelection("both_score", "Sí", 1, 0), "lost");
  assert.equal(resolveSelection("both_score", "No", 1, 0), "won");
  assert.equal(resolveSelection("both_score", "Quizás", 1, 0), "manual");
});

test("marcador exacto", () => {
  assert.equal(resolveSelection("exact_score", "2-1", 2, 1), "won");
  assert.equal(resolveSelection("exact_score", "2-1", 1, 2), "lost");
  assert.equal(resolveSelection("exact_score", "Otro", 1, 2), "manual");
});

test("mercados no soportados van a revisión manual", () => {
  for (const type of ["first_goal", "cards", "corners", "first_half", "custom"]) {
    assert.equal(resolveSelection(type, "Cualquiera", 1, 0), "manual");
  }
});

test("isEventBettable", () => {
  const now = new Date("2026-11-06T12:00:00Z");
  const future = new Date("2026-11-06T18:00:00Z");
  const past = new Date("2026-11-06T09:00:00Z");
  assert.equal(isEventBettable("upcoming", future, now), true);
  assert.equal(isEventBettable("upcoming", past, now), false);
  assert.equal(isEventBettable("live", past, now), true);
  for (const status of ["finished", "cancelled", "suspended"]) {
    assert.equal(isEventBettable(status, future, now), false);
  }
});

// Estas etiquetas deben coincidir con las de artifacts/betpro/src/lib/market-templates.ts
test("las etiquetas de las plantillas del panel de admin se liquidan solas (no van a manual)", () => {
  const cases: Array<[string, string]> = [
    ["winner", "Local"], ["winner", "Empate"], ["winner", "Visitante"],
    ["double_chance", "Local o Empate"], ["double_chance", "Empate o Visitante"], ["double_chance", "Local o Visitante"],
    ["both_score", "Sí"], ["both_score", "No"],
    ["over_under", "Más de 2.5"], ["over_under", "Menos de 2.5"], ["over_under", "Más de 3"],
    ["handicap", "Local -1"], ["handicap", "Visitante +1"], ["handicap", "Local +1.5"], ["handicap", "Visitante -1.5"], ["handicap", "Local 0"], ["handicap", "Visitante 0"],
  ];
  for (const [type, label] of cases) {
    for (const [home, away] of [[2, 1], [0, 0], [1, 3]]) {
      assert.notEqual(resolveSelection(type, label, home, away), "manual", `${type} "${label}" con ${home}-${away}`);
    }
  }
});
