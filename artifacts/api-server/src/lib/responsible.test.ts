import { test } from "node:test";
import assert from "node:assert/strict";
import { checkSelfExclusionChange } from "./responsible";

const now = new Date("2026-12-26T12:00:00.000Z");
test("self-exclusion: allows a new exclusion and an extension", () => {
  const current = new Date("2027-01-01T00:00:00.000Z");
  assert.equal(checkSelfExclusionChange(null, current, now), null);
  assert.equal(checkSelfExclusionChange(current, new Date("2027-02-01T00:00:00.000Z"), now), null);
});
test("self-exclusion: cannot be cancelled or shortened while active", () => {
  const current = new Date("2027-01-01T00:00:00.000Z");
  assert.match(checkSelfExclusionChange(current, null, now) ?? "", /no puedes levantar/i);
  assert.match(checkSelfExclusionChange(current, new Date("2026-12-30T00:00:00.000Z"), now) ?? "", /no puedes acortar/i);
});
test("self-exclusion: can be changed after expiry", () => {
  const expired = new Date("2026-12-25T00:00:00.000Z");
  assert.equal(checkSelfExclusionChange(expired, null, now), null);
});
