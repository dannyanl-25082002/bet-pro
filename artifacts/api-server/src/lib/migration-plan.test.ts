import { test } from "node:test";
import assert from "node:assert/strict";
import { planMigrations, BASELINE_TAGS, type DbState } from "./migration-plan";
import { isTokenRevoked, parseAllowedOrigins } from "./security";

const empty: DbState = { appliedMigrations: 0, hasUsersTable: false, hasTwoFactorTable: false, hasFavoritesTable: false, hasSupportTable: false, hasPaymentBalancesTable: false };
const full: DbState = { ...empty, hasUsersTable: true, hasTwoFactorTable: true, hasFavoritesTable: true, hasSupportTable: true, hasPaymentBalancesTable: true };

test("base vacía: se aplican todas las migraciones", () => {
  assert.equal(planMigrations(empty), "migrate");
});

test("base con historial: se aplican las pendientes", () => {
  assert.equal(planMigrations({ ...full, appliedMigrations: 3 }), "migrate");
});

test("base creada con push (esquema completo, sin historial): baseline", () => {
  assert.equal(planMigrations(full), "baseline");
});

test("base con esquema antiguo e incompleto: no se toca", () => {
  assert.equal(planMigrations({ ...empty, hasUsersTable: true }), "outdated");
  assert.equal(planMigrations({ ...full, hasSupportTable: false }), "outdated");
  assert.equal(planMigrations({ ...full, hasTwoFactorTable: false }), "outdated");
});

test("el baseline cubre las dos migraciones iniciales y no la nueva", () => {
  assert.deepEqual(BASELINE_TAGS, ["0000_fast_spectrum", "0001_fixed_domino"]);
});

test("isTokenRevoked: tokens anteriores al cambio de contraseña quedan revocados", () => {
  const changedAt = new Date("2026-11-06T12:00:00.700Z");
  const changedSec = Math.floor(changedAt.getTime() / 1000);
  assert.equal(isTokenRevoked(changedSec - 60, changedAt), true);
  assert.equal(isTokenRevoked(changedSec, changedAt), false); // emitido en el mismo segundo: se conserva
  assert.equal(isTokenRevoked(changedSec + 5, changedAt), false);
  assert.equal(isTokenRevoked(undefined, changedAt), true);
  assert.equal(isTokenRevoked(123, null), false);
  assert.equal(isTokenRevoked(undefined, undefined), false);
});

test("parseAllowedOrigins: lista separada por comas, sin barras finales", () => {
  assert.deepEqual(parseAllowedOrigins("https://a.com/, https://b.com ,,"), ["https://a.com", "https://b.com"]);
  assert.deepEqual(parseAllowedOrigins(undefined), []);
  assert.deepEqual(parseAllowedOrigins(""), []);
});
