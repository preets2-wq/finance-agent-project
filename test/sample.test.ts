import assert from "node:assert/strict";
import { test } from "node:test";
import { makeForecast } from "../src/forecast.ts";
import { loadShop } from "../src/records.ts";
import { SAMPLE_DIR, SAMPLE_FORECAST_DATE } from "../scripts/make-sample.ts"; // importing rebuilds shops/sample

test("the sample shop has a Likely Shortfall in Week 3 only", () => {
  const f = makeForecast(loadShop(SAMPLE_DIR), { today: SAMPLE_FORECAST_DATE, openingCashPosition: 45000, safetyBuffer: 5000 });
  assert.deepEqual(f.weeks.map((w) => w.shortfall), [null, null, "likely", null]);
  assert.equal(f.weeks[2].outflows[0].label, "Shah Traders");
  assert.equal(f.weeks[2].outflows[0].amount, 50000);
});
