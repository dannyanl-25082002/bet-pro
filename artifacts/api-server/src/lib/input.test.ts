import { test } from "node:test";
import assert from "node:assert/strict";
import { parseId, cleanString, parseOdds, parseOptionalUrl } from "./input";
import { describeDbError } from "./db-errors";
import { checkSelfExclusionChange } from "./responsible";

test("parseId", () => {
  assert.equal(parseId(5), 5);
  assert.equal(parseId("42"), 42);
  assert.equal(parseId(" 7 "), 7);
  for (const bad of [0, -1, 1.5, "abc", "1e3", "", null, undefined, {}, "99999999999", 2_147_483_648, "12; DROP TABLE users"]) {
    assert.equal(parseId(bad), null, String(bad));
  }
});

test("cleanString", () => {
  assert.equal(cleanString("  hola  ", 1, 10), "hola");
  assert.equal(cleanString("   ", 1, 10), null);
  assert.equal(cleanString("x".repeat(11), 1, 10), null);
  assert.equal(cleanString(5, 1, 10), null);
  assert.equal(cleanString("ab", 3, 10), null);
});

test("parseOdds: rango y decimales", () => {
  assert.equal(parseOdds(1.85), 1.85);
  assert.equal(parseOdds("2.5"), 2.5);
  assert.equal(parseOdds(1000), 1000);
  for (const bad of [1, 1.0, 0.5, -2, 1001, 1.855, "abc", null, undefined, Number.NaN, Infinity]) {
    assert.equal(parseOdds(bad), null, String(bad));
  }
});

test("parseOptionalUrl", () => {
  assert.equal(parseOptionalUrl(undefined), undefined);
  assert.equal(parseOptionalUrl(null), undefined);
  assert.equal(parseOptionalUrl("https://x.com/logo.png"), "https://x.com/logo.png");
  assert.equal(parseOptionalUrl("javascript:alert(1)"), null);
  assert.equal(parseOptionalUrl("ftp://x.com/a"), null);
  assert.equal(parseOptionalUrl(123), null);
});

test("describeDbError traduce códigos de Postgres", () => {
  assert.deepEqual(describeDbError({ code: "23503" }, "delete"), { status: 409, error: "No se puede eliminar: tiene datos asociados" });
  assert.equal(describeDbError({ code: "23503" }, "write")?.status, 400);
  assert.equal(describeDbError({ cause: { code: "23505" } })?.status, 409);
  assert.equal(describeDbError({ code: "23514" })?.status, 400);
  assert.equal(describeDbError({ code: "22P02" })?.status, 400);
  assert.equal(describeDbError(new Error("otro")), null);
  assert.equal(describeDbError(null), null);
});

test("autoexclusión activa: no se levanta ni se acorta, solo se amplía", () => {
  const now = new Date("2026-11-06T12:00:00Z");
  const active = new Date("2026-12-06T12:00:00Z");
  assert.notEqual(checkSelfExclusionChange(active, null, now), null);
  assert.notEqual(checkSelfExclusionChange(active, new Date("2026-11-20T12:00:00Z"), now), null);
  assert.equal(checkSelfExclusionChange(active, new Date("2027-01-01T00:00:00Z"), now), null);
  assert.equal(checkSelfExclusionChange(active, active, now), null);
  assert.equal(checkSelfExclusionChange(null, null, now), null);
  assert.equal(checkSelfExclusionChange(new Date("2026-10-01T00:00:00Z"), null, now), null);
});
