import { test } from "node:test";
import assert from "node:assert/strict";
import { isPeriod, periodRange, financeBuckets } from "./report-periods";

test("isPeriod", () => {
  assert.equal(isPeriod("daily"), true);
  assert.equal(isPeriod("weekly"), false);
  assert.equal(isPeriod(undefined), false);
});

test("periodRange: día, mes y año", () => {
  const target = new Date("2026-11-06T15:30:00Z");
  const day = periodRange("daily", target);
  assert.equal(day.label, "2026-11-06");
  assert.equal(day.start.toISOString(), "2026-11-06T00:00:00.000Z");
  assert.equal(day.end.toISOString(), "2026-11-07T00:00:00.000Z");
  const month = periodRange("monthly", target);
  assert.equal(month.label, "2026-11");
  assert.equal(month.end.toISOString(), "2026-12-01T00:00:00.000Z");
  const year = periodRange("yearly", target);
  assert.equal(year.label, "2026");
  assert.equal(year.end.toISOString(), "2027-01-01T00:00:00.000Z");
  assert.equal(periodRange("monthly", new Date("2026-12-31T23:00:00Z")).end.toISOString(), "2027-01-01T00:00:00.000Z");
});

test("financeBuckets: cantidad, orden y cruce de año", () => {
  const now = new Date("2026-02-15T10:00:00Z");
  const monthly = financeBuckets("monthly", now);
  assert.equal(monthly.labels.length, 12);
  assert.equal(monthly.labels[11], "2026-02");
  assert.equal(monthly.labels[0], "2025-03");
  assert.equal(monthly.from.toISOString(), "2025-03-01T00:00:00.000Z");
  const daily = financeBuckets("daily", now);
  assert.equal(daily.labels.length, 30);
  assert.equal(daily.labels[29], "2026-02-15");
  assert.equal(daily.labels[0], "2026-01-17");
  const yearly = financeBuckets("yearly", now);
  assert.deepEqual(yearly.labels, ["2022", "2023", "2024", "2025", "2026"]);
  assert.equal(yearly.format, "YYYY");
});
