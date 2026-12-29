import test from "node:test";
import assert from "node:assert/strict";
import { getSameEventConflict } from "./bet-combination";

test("permite una combinada del mismo partido con mercados compatibles", () => {
  assert.equal(getSameEventConflict([
    { eventId: 7, marketType: "winner", marketName: "Resultado", label: "Local" },
    { eventId: 7, marketType: "both_score", marketName: "Ambos anotan", label: "Sí" },
  ]), null);
});

test("rechaza selecciones de eventos diferentes en modo partido", () => {
  assert.match(getSameEventConflict([
    { eventId: 7, marketType: "winner", marketName: "Resultado", label: "Local" },
    { eventId: 8, marketType: "both_score", marketName: "Ambos anotan", label: "Sí" },
  ]) ?? "", /mismo evento/);
});

test("rechaza dos opciones del mismo mercado", () => {
  assert.match(getSameEventConflict([
    { eventId: 7, marketType: "winner", marketName: "Resultado", label: "Local" },
    { eventId: 7, marketType: "winner", marketName: "Resultado", label: "Empate" },
  ]) ?? "", /mismo mercado/);
});

test("rechaza contradicciones explícitas entre mercados", () => {
  assert.match(getSameEventConflict([
    { eventId: 7, marketType: "both_score", marketName: "Ambos anotan", label: "Sí" },
    { eventId: 7, marketType: "both_score", marketName: "Ambos anotan (alternativo)", label: "No" },
  ]) ?? "", /No puedes combinar Sí y No|contradicen|mismo mercado/);
});
