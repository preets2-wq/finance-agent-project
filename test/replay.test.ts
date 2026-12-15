import assert from "node:assert/strict";
import { test } from "node:test";
import { addDays } from "../src/dates.ts";
import type { Shop } from "../src/records.ts";
import { recordsBefore, replay, verdicts, type ReplayResult } from "../src/replay.ts";

// Exactly ₹1,000 cash takings every day, so each Forecast's Range is a single line: opening + ₹1,000 a day.
const FIRST_SALE = "2027-01-04";
const FIRST_READING = "2027-02-28"; // a Sunday: Mondays 1, 8, 15 and 22 March get a Forecast
const LAST_READING = "2027-03-28";

function steadyShop(changeReading: (date: string, real: number) => number = (_, real) => real): Shop {
  const sales: Shop["sales"] = [];
  for (let d = FIRST_SALE; d <= LAST_READING; d = addDays(d, 1)) sales.push({ date: d, amount: 1000, mode: "cash" });
  const cashPositions = new Map<string, number>();
  let real = 10000;
  for (let d = FIRST_READING; d <= LAST_READING; d = addDays(d, 1), real += 1000) cashPositions.set(d, changeReading(d, real));
  return { sales, customerRepayments: [], purchases: [], supplierPayments: [], creditDays: new Map(), fixedExpenses: [], cashPositions };
}

test("recordsBefore keeps only what was known that morning", () => {
  const before = recordsBefore(steadyShop(), "2027-01-06");
  assert.deepEqual(before.sales.map((s) => s.date), ["2027-01-04", "2027-01-05"]);
});

test("a Forecast every Monday; each day scored under the week ahead it fell in", () => {
  const r = replay(steadyShop(), 5000);
  assert.equal(r.forecasts, 4);
  // The 1 March Forecast scores 4 weeks, 8 March 3 weeks (readings stop on 28 March), and so on.
  assert.deepEqual(r.hits, [{ days: 28, inRange: 28 }, { days: 21, inRange: 21 }, { days: 14, inRange: 14 }, { days: 7, inRange: 7 }]);
  assert.equal(r.realDips, 0);
  assert.equal(r.likelyWarnings + r.possibleWarnings, 0);
});

test("a real day outside the Range is a miss; a dip below the Safety Buffer nobody warned of is not caught", () => {
  const r = replay(steadyShop((date, real) => (date === "2027-03-03" ? 2000 : real)), 5000);
  assert.deepEqual(r.hits[0], { days: 28, inRange: 27 });
  assert.equal(r.realDips, 1);
  assert.equal(r.dipsCaughtLikely + r.dipsCaughtPossible, 0);
  const caught = verdicts(r).find((v) => v.label === "Real dips caught")!;
  assert.deepEqual([caught.value, caught.pass], [0, false]);
});

test("pass marks: equal to the mark passes, nothing to measure is neither pass nor fail", () => {
  const r: ReplayResult = {
    forecasts: 3,
    hits: [{ days: 10, inRange: 7 }, { days: 10, inRange: 6 }, { days: 10, inRange: 6 }, { days: 0, inRange: 0 }],
    realDips: 5, dipsCaughtLikely: 3, dipsCaughtPossible: 1,
    likelyWarnings: 3, likelyFalseAlarms: 1, possibleWarnings: 2, possibleFalseAlarms: 2,
  };
  assert.deepEqual(verdicts(r).map((v) => v.pass), [true, false, true, null, true, true]);
  assert.equal(verdicts({ ...r, likelyFalseAlarms: 2 })[5].pass, false);
  assert.throws(() => replay({ ...steadyShop(), cashPositions: new Map() }, 5000), /cash_positions\.csv/);
});
