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

test("1X2: etiqueta desconocida va a revisión manual", () => {
  assert.equal(resolveSelection("winner", "Real Madrid", 2, 1), "manual");
});

test("doble oportunidad", () => {
  assert.equal(resolveSelection("double_chance", "Local o Empate", 1, 1), "won");
  assert.equal(resolveSelection("double_chance", "Local o Empate", 0, 1), "lost");
  assert.equal(resolveSelection("double_chance", "Empate o Visitante", 0, 1), "won");
  assert.equal(resolveSelection("double_chance", "Local o Visitante", 1, 1), "lost");
  assert.equal(resolveSelection("double_chance", "Local o Visitante", 2, 1), "won");
});

test("over/under: total, push y línea no soportada", () => {
  assert.equal(resolveSelection("over_under", "Más de 2.5", 2, 1), "won");
  assert.equal(resolveSelection("over_under", "Menos de 2.5", 2, 1), "lost");
  assert.equal(resolveSelection("over_under", "Más de 3", 2, 1), "cancelled");
  assert.equal(resolveSelection("over_under", "Menos de 3", 2, 1), "cancelled");
  assert.equal(resolveSelection("over_under", "Más de 2.75", 2, 1), "manual");
});

test("goles por equipo: líneas over/under independientes", () => {
  assert.equal(resolveSelection("team_total_home", "Más de 1.5", 2, 0), "won");
  assert.equal(resolveSelection("team_total_home", "Menos de 1.5", 2, 0), "lost");
  assert.equal(resolveSelection("team_total_away", "Más de 0.5", 2, 1), "won");
  assert.equal(resolveSelection("team_total_away", "Menos de 0.5", 2, 0), "won");
  assert.equal(resolveSelection("team_total_home", "Más de 2", 2, 0), "cancelled");
});

test("hándicap: local, visitante, push y cuarto de punto", () => {
  assert.equal(resolveSelection("handicap", "Local -1", 3, 1), "won");
  assert.equal(resolveSelection("handicap", "Local -1", 2, 1), "cancelled");
  assert.equal(resolveSelection("handicap", "Local -1", 1, 1), "lost");
  assert.equal(resolveSelection("handicap", "Visitante +1.5", 2, 1), "won");
  assert.equal(resolveSelection("handicap", "Visitante +1", 2, 1), "cancelled");
  assert.equal(resolveSelection("handicap", "Local -0.25", 1, 0), "manual");
});

test("ambos equipos anotan", () => {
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

test("total de goles par o impar", () => {
  assert.equal(resolveSelection("total_odd_even", "Par", 1, 1), "won");
  assert.equal(resolveSelection("total_odd_even", "Impar", 2, 1), "won");
  assert.equal(resolveSelection("total_odd_even", "Par", 2, 1), "lost");
});

test("portería a cero por equipo", () => {
  assert.equal(resolveSelection("clean_sheet_home", "Sí", 2, 0), "won");
  assert.equal(resolveSelection("clean_sheet_home", "No", 2, 1), "won");
  assert.equal(resolveSelection("clean_sheet_away", "Sí", 0, 1), "won");
  assert.equal(resolveSelection("clean_sheet_away", "No", 2, 1), "won");
});

test("mercados sin datos suficientes van a revisión manual", () => {
  for (const type of ["first_goal", "cards", "corners", "first_half", "second_half", "custom"]) {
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
  for (const status of ["finished", "cancelled", "suspended"]) assert.equal(isEventBettable(status, future, now), false);
});

// Las etiquetas de las plantillas del panel de admin deben resolverse automáticamente.
test("etiquetas de plantillas automáticas", () => {
  const cases: Array<[string, string]> = [
    ["winner", "Local"], ["winner", "Empate"], ["winner", "Visitante"],
    ["double_chance", "Local o Empate"], ["double_chance", "Empate o Visitante"], ["double_chance", "Local o Visitante"],
    ["both_score", "Sí"], ["both_score", "No"],
    ["over_under", "Más de 2.5"], ["over_under", "Menos de 2.5"], ["over_under", "Más de 3"],
    ["team_total_home", "Más de 1.5"], ["team_total_home", "Menos de 1.5"],
    ["team_total_away", "Más de 1.5"], ["team_total_away", "Menos de 1.5"],
    ["handicap", "Local -1"], ["handicap", "Visitante +1"], ["handicap", "Local +1.5"], ["handicap", "Visitante -1.5"],
    ["total_odd_even", "Par"], ["total_odd_even", "Impar"],
    ["clean_sheet_home", "Sí"], ["clean_sheet_home", "No"],
    ["clean_sheet_away", "Sí"], ["clean_sheet_away", "No"],
  ];
  for (const [type, label] of cases) {
    for (const [home, away] of [[2, 1], [0, 0], [1, 3]]) {
      assert.notEqual(resolveSelection(type, label, home, away), "manual", `${type} "${label}" con ${home}-${away}`);
    }
  }
});
