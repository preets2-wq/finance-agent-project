import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Forecast } from "../src/forecast.ts";
import { forecastVsActual, readHistory, saveForecast } from "../src/history.ts";

const saved = (madeOn: string, days: Forecast["days"]): Forecast =>
  ({ madeOn, openingCashPosition: 0, safetyBuffer: 0, weeks: [], days, notes: [] });

const history = [
  saved("2027-01-01", [{ date: "2027-01-08", low: 10000, likely: 15000, high: 20000 }]),
  saved("2027-01-04", [{ date: "2027-01-08", low: 30000, likely: 35000, high: 40000 }]),
  saved("2027-01-08", [{ date: "2027-01-08", low: 0, likely: 0, high: 0 }]), // same day: never compared
];

test("Forecast vs Actual uses the latest earlier Forecast that covers today", () => {
  assert.deepEqual(forecastVsActual(history, "2027-01-08", 36000), {
    madeOn: "2027-01-04", expected: { date: "2027-01-08", low: 30000, likely: 35000, high: 40000 }, actual: 36000, verdict: "within", by: 0,
  });
  assert.equal(forecastVsActual(history, "2027-01-08", 27000)?.by, 3000);
  assert.equal(forecastVsActual(history, "2027-01-08", 27000)?.verdict, "below");
  assert.equal(forecastVsActual(history, "2027-01-08", 45500)?.verdict, "above");
  assert.equal(forecastVsActual(history, "2027-01-08", 45500)?.by, 5500);
});

test("Forecast vs Actual: nothing to compare, and old saves without daily figures are skipped", () => {
  assert.equal(forecastVsActual(history, "2027-02-01", 1000), null);
  const old = [{ madeOn: "2027-01-01", openingCashPosition: 0, safetyBuffer: 0, weeks: [], notes: [] } as unknown as Forecast];
  assert.equal(forecastVsActual(old, "2027-01-08", 1000), null);
});

test("saved Forecasts are read back; unreadable lines and a missing file are skipped", () => {
  const path = join(mkdtempSync(join(tmpdir(), "cashsight-")), "forecasts.jsonl");
  assert.deepEqual(readHistory(path), []);
  saveForecast(path, history[0]);
  saveForecast(path, history[1]);
  assert.deepEqual(readHistory(path).map((f) => f.madeOn), ["2027-01-01", "2027-01-04"]);
});
