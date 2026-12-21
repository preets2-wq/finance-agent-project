import assert from "node:assert/strict";
import { test } from "node:test";
import { addDays } from "../src/dates.ts";
import { makeForecast, supplierDues, usualLateness } from "../src/forecast.ts";
import type { Shop } from "../src/records.ts";

const TODAY = "2027-03-01";

/** A shop with `weeks` weeks of cash sales before TODAY: every day takes `perDay(i)` rupees. */
function shop(weeks = 4, perDay: (day: number) => number = () => 1000, extra: Partial<Shop> = {}): Shop {
  const sales = Array.from({ length: weeks * 7 }, (_, i) => ({
    date: addDays(TODAY, i - weeks * 7), amount: perDay(i), mode: "cash" as const,
  }));
  return { sales, customerRepayments: [], purchases: [], supplierPayments: [], creditDays: new Map(), fixedExpenses: [], cashPositions: new Map(), ...extra };
}

const run = (s: Shop, opening = 0, buffer = 0, scenario?: Parameters<typeof makeForecast>[1]["scenario"]) =>
  makeForecast(s, { today: TODAY, openingCashPosition: opening, safetyBuffer: buffer, scenario });

test("steady sales add up week by week with no Shortfall", () => {
  const f = run(shop());
  assert.deepEqual(f.weeks.map((w) => w.closing.likely), [7000, 14000, 21000, 28000]);
  assert.deepEqual(f.weeks.map((w) => w.shortfall), [null, null, null, null]);
  assert.equal(f.weeks[0].start, "2027-03-01");
  assert.equal(f.weeks[3].end, "2027-03-28");
});

test("a Supplier Due mid-week makes a Likely Shortfall that carries into the next week", () => {
  const s = shop(4, () => 1000, {
    purchases: [{ date: "2027-02-10", supplier: "A", amount: 20000, mode: "credit" }],
    creditDays: new Map([["A", 30]]), // due 12 Mar, in Week 2
  });
  const [w1, w2, w3, w4] = run(s).weeks;
  assert.equal(w1.shortfall, null);
  assert.equal(w2.shortfall, "likely");
  assert.equal(w2.lowest.likely, -8000); // 12 days of ₹1,000, then ₹20,000 out
  assert.equal(w2.shortBy, 8000);
  assert.equal(w2.carriedOver, false);
  assert.equal(w2.outflows[0].label, "A");
  assert.equal(w2.closing.likely, -6000);
  assert.equal(w3.shortfall, "likely");
  assert.equal(w3.carriedOver, true);
  assert.equal(w4.shortfall, null);
});

test("Possible Shortfall: only a slow week dips below the Safety Buffer", () => {
  // Each weekday saw ₹500, ₹500, ₹1,500, ₹1,500: low ₹500, likely ₹1,000, high ₹1,500 a day.
  const s = shop(4, (i) => (i < 14 ? 500 : 1500), {
    purchases: [{ date: "2027-02-05", supplier: "A", amount: 10000, mode: "credit" }],
    creditDays: new Map([["A", 30]]), // due 7 Mar, last day of Week 1
  });
  const w1 = run(s, 10000, 5000).weeks[0];
  assert.deepEqual(w1.closing, { low: 3500, likely: 7000, high: 10500 });
  assert.equal(w1.shortfall, "possible");
  assert.equal(w1.shortBy, 1500);
});

test("payments clear the oldest Supplier Due first", () => {
  const dues = supplierDues(
    [
      { date: "2027-01-20", supplier: "A", amount: 10000, mode: "credit" },
      { date: "2027-02-10", supplier: "A", amount: 10000, mode: "credit" },
      { date: "2027-02-12", supplier: "A", amount: 999, mode: "cash" },
    ],
    [{ date: "2027-02-19", supplier: "A", amount: 12000 }, { date: "2027-03-05", supplier: "A", amount: 8000 }],
    new Map([["A", 30]]),
    TODAY,
  );
  // The 5 Mar payment is after the forecast date, so it does not count yet.
  assert.deepEqual(dues, [{ supplier: "A", date: "2027-03-12", amount: 8000 }]);
});

test("an overdue Supplier Due lands on the forecast date, marked overdue", () => {
  const s = shop(4, () => 1000, { purchases: [{ date: "2027-01-01", supplier: "B", amount: 5000, mode: "credit" }] });
  const f = run(s);
  assert.equal(f.weeks[0].outflows[0].date, TODAY);
  assert.equal(f.weeks[0].outflows[0].overdue, true);
  assert.match(f.weeks[0].outflows[0].label, /overdue since 2027-01-31/);
  assert.ok(f.notes.some((n) => n.includes("30 Credit Days assumed: B")));
});

test("Udhaar brings no cash; steady Customer Repayments and cash stock purchases flow as daily averages", () => {
  const s = shop(4, () => 1000, {
    sales: [...shop().sales, ...shop().sales.map((x) => ({ ...x, mode: "udhaar" as const }))],
    customerRepayments: [1, 8, 15, 22].map((d) => ({ date: `2027-02-${String(d + 14).padStart(2, "0")}`, amount: 700 })), // ₹700 every week: ₹100 a day
    purchases: [{ date: "2027-02-21", supplier: "Market", amount: 5600, mode: "cash" }], // ₹200 a day
  });
  assert.equal(run(s).weeks[0].closing.likely, 7 * (1000 + 100 - 200));
});

test("lumpy Customer Repayments widen the Range instead of being spread evenly", () => {
  const s = shop(4, () => 1000, {
    customerRepayments: [{ date: "2027-02-20", amount: 2800 }], // one lump in one of four weeks
  });
  const week = run(s).weeks[0];
  assert.equal(week.closing.low, week.closing.likely); // a typical or slow week brings nothing
  assert.equal(week.closing.high - week.closing.likely, 1120); // a good week brings a share of the lump (80th percentile of the weekly totals)
});

test("Fixed Expenses: weekly on a weekday, monthly on a day that may not exist", () => {
  const s = shop(4, () => 1000, {
    fixedExpenses: [
      { name: "Home", amount: 500, every: "weekly", day: 0 }, // Sundays
      { name: "Rent", amount: 9000, every: "monthly", day: 31 }, // March has a 31st…
    ],
  });
  const f = run(s);
  assert.equal(f.weeks.flatMap((w) => w.outflows).filter((o) => o.label === "Home").length, 4);
  assert.equal(f.weeks.flatMap((w) => w.outflows).filter((o) => o.label === "Rent").length, 0); // …but 31 Mar is after Week 4

  const april = makeForecast(shop(4, () => 1000, { fixedExpenses: [{ name: "Rent", amount: 9000, every: "monthly", day: 31 }] }), {
    today: "2027-04-12", openingCashPosition: 0, safetyBuffer: 0,
  });
  assert.deepEqual(april.weeks.flatMap((w) => w.outflows).map((o) => o.date), ["2027-04-30"]); // April has 30 days
});

test("history: refuses under 4 weeks, warns under 8, flags 3+ closed days", () => {
  assert.throws(() => run(shop(3)), /at least 4/);
  assert.ok(run(shop(4)).notes.some((n) => n.includes("Only 4 weeks")));
  assert.ok(!run(shop(8)).notes.some((n) => n.includes("weeks of sales history")));
  const gappy = shop();
  gappy.sales = gappy.sales.filter((_, i) => i < 10 || i >= 13); // no rows at all for 3 days
  const closed = run(gappy);
  assert.ok(closed.notes.some((n) => n.includes("3 days in a row")));
  // Closed days count as ₹0 takings: they pull down the slow-week figure, not the typical one.
  assert.equal(closed.weeks[3].closing.likely, 28000);
  assert.ok(closed.weeks[3].closing.low < 28000);
});

test("Expected Purchases: weekly suppliers repeat on their usual weekday; monthly ones on their usual date", () => {
  // Weekly: bought every Wednesday for 4 weeks (₹900, ₹1,000, ₹1,000, ₹1,100: typical ₹1,000), 7 Credit Days.
  // Monthly: bought on 10 Feb only (1 of 4 weeks), 7 Credit Days → expected again 10 Mar, due 17 Mar.
  // Slow: bought on 20 Feb only, 30 Credit Days → expected 20 Mar, due 19 Apr, after Week 4.
  const weds = ["2027-02-03", "2027-02-10", "2027-02-17", "2027-02-24"];
  const s = shop(4, () => 1000, {
    purchases: [
      ...weds.map((date, i) => ({ date, supplier: "Weekly", amount: [900, 1000, 1000, 1100][i], mode: "credit" as const })),
      { date: "2027-02-10", supplier: "Monthly", amount: 4000, mode: "credit" },
      { date: "2027-02-20", supplier: "Slow", amount: 9000, mode: "credit" },
    ],
    supplierPayments: weds.map((date, i) => ({ date: addDays(date, 7), supplier: "Weekly", amount: [900, 1000, 1000, 1100][i] })),
    creditDays: new Map([["Weekly", 7], ["Monthly", 7], ["Slow", 30]]),
  });
  const expected = run(s).weeks.flatMap((w) => w.outflows).filter((o) => o.expected);
  // Weekly: bought 3, 10, 17 and 24 Mar; the first three fall due inside the four weeks.
  assert.deepEqual(expected.filter((o) => o.label === "Weekly").map((o) => [o.date, o.amount]).sort(),
    [["2027-03-10", 1000], ["2027-03-17", 1000], ["2027-03-24", 1000]]);
  assert.deepEqual(expected.filter((o) => o.label === "Monthly").map((o) => o.date), ["2027-03-17"]);
  assert.equal(expected.filter((o) => o.label === "Slow").length, 0);
});

test("a Forecast keeps the Range for every day, for Forecast vs Actual later", () => {
  const f = run(shop());
  assert.equal(f.days.length, 28);
  assert.deepEqual(f.days[0], { date: TODAY, low: 1000, likely: 1000, high: 1000 });
  assert.equal(f.days[27].likely, f.weeks[3].closing.likely);
});

test("Scenarios: delaying a supplier moves its due; a cash purchase adds an outflow", () => {
  const s = shop(4, () => 1000, {
    purchases: [{ date: "2027-02-10", supplier: "A", amount: 20000, mode: "credit" }],
    creditDays: new Map([["A", 30]]),
  });
  const delayed = run(s, 0, 0, { kind: "delay", supplier: "A", days: 10 });
  assert.equal(delayed.weeks[1].shortfall, null);
  assert.equal(delayed.weeks[3].outflows[0].date, "2027-03-22");
  assert.throws(() => run(s, 0, 0, { kind: "delay", supplier: "Nobody", days: 5 }), /No unpaid Supplier Dues/);

  const bought = run(shop(), 0, 0, { kind: "buy", amount: 3000, date: "2027-03-02", mode: "cash" });
  assert.equal(bought.weeks[0].closing.likely, 7000 - 3000);
  const onCredit = run(shop(), 0, 0, { kind: "buy", amount: 3000, date: "2027-03-02", mode: "credit" });
  assert.equal(onCredit.weeks[0].closing.likely, 7000); // due 1 Apr, after Week 4
});

test("a supplier usually paid late is assumed to be paid late again; too little history means on time", () => {
  // Credit Days 30: purchases on 1 Jan, 1 Feb, 1 Mar fall due 31 Jan, 3 Mar, 31 Mar; each was paid 10 days later.
  const buy = (date: string) => ({ date, supplier: "A", amount: 1000, mode: "credit" as const });
  const pay = (date: string) => ({ date, supplier: "A", amount: 1000 });
  const purchases = [buy("2027-01-01"), buy("2027-02-01"), buy("2027-03-01")];
  const payments = [pay("2027-02-10"), pay("2027-03-13"), pay("2027-04-10")];
  assert.equal(usualLateness(purchases, payments, new Map(), "A", "2027-05-01"), 10);
  assert.equal(usualLateness(purchases.slice(0, 2), payments.slice(0, 2), new Map(), "A", "2027-05-01"), 0);
  // Payments dated on or after the forecast date are not yet known.
  assert.equal(usualLateness(purchases, payments, new Map(), "A", "2027-04-10"), 0);
});

test("payment timing is a Range: a prompt case, the usual case and a slow case", () => {
  const buy = (date: string) => ({ date, supplier: "A", amount: 1000, mode: "credit" as const });
  const pay = (date: string) => ({ date, supplier: "A", amount: 1000 });
  // Credit Days 30: due 31 Jan, 3 Mar, 31 Mar; paid 5, 10 and 15 days late.
  const purchases = [buy("2027-01-01"), buy("2027-02-01"), buy("2027-03-01")];
  const payments = [pay("2027-02-05"), pay("2027-03-13"), pay("2027-04-15")];
  const lateness = (q: number) => usualLateness(purchases, payments, new Map(), "A", "2027-05-01", q);
  assert.equal(lateness(0.5), 10);
  assert.equal(lateness(0.2), 7);
  assert.equal(lateness(0.8), 13);
});

// --- Inflows and outflows per week (added for the Overview; they must never change the Forecast itself) ---

import { readFileSync } from "node:fs";
import { loadShop } from "../src/records.ts";

// The snapshot is JSON, which drops fields that are undefined, so compare after the same round trip.
const withoutFlows = (f: ReturnType<typeof makeForecast>) => JSON.parse(JSON.stringify({ ...f, weeks: f.weeks.map(({ flows: _flows, ...rest }) => rest) }));

test("adding the weekly flows changes none of the existing Forecast figures (compared with a snapshot taken before they existed)", () => {
  const golden = JSON.parse(readFileSync(new URL("./golden/forecast-before-inflows.json", import.meta.url), "utf8"));
  const sample = loadShop("shops/sample");
  const base = { today: "2027-01-04", openingCashPosition: 45000, safetyBuffer: 5000 };
  assert.deepEqual(withoutFlows(makeForecast(sample, base)), golden.plain);
  assert.deepEqual(withoutFlows(makeForecast(sample, { ...base, openingCashPosition: 8000 })), golden.lowCash);
  assert.deepEqual(withoutFlows(makeForecast(sample, { ...base, scenario: { kind: "buy", amount: 30000, date: "2027-01-12", mode: "cash" } })), golden.buy);
  assert.deepEqual(withoutFlows(makeForecast(sample, { ...base, scenario: { kind: "delay", supplier: "Shah Traders", days: 10 } })), golden.delay);
});

test("each week's inflows and outflows explain its change in cash, in the low, likely and high cases", () => {
  const sample = loadShop("shops/sample");
  for (const opening of [45000, 8000]) {
    const f = makeForecast(sample, { today: "2027-01-04", openingCashPosition: opening, safetyBuffer: 5000 });
    f.weeks.forEach((w, i) => {
      for (const k of ["low", "likely", "high"] as const) {
        const before = i === 0 ? f.openingCashPosition : f.weeks[i - 1].closing[k];
        const after = before + w.flows.inflows.total[k] - w.flows.outflows.total[k];
        assert.ok(Math.abs(after - w.closing[k]) <= 3, `week ${w.week} ${k}: ${after} vs ${w.closing[k]}`);
        assert.ok(Math.abs(w.flows.inflows.takings[k] + w.flows.inflows.repayments[k] - w.flows.inflows.total[k]) <= 1);
      }
    });
  }
});

test("known outflows in the flows match the listed payments for the likely case", () => {
  const f = makeForecast(loadShop("shops/sample"), { today: "2027-01-04", openingCashPosition: 45000, safetyBuffer: 5000 });
  for (const w of f.weeks) assert.equal(w.flows.outflows.known.likely, w.outflows.reduce((total, o) => total + o.amount, 0));
});

test("a shop with steady cash sales and nothing else has inflows equal to takings and no known outflows", () => {
  const f = run(shop());
  for (const w of f.weeks) {
    assert.deepEqual(w.flows.inflows.takings, { low: 7000, likely: 7000, high: 7000 });
    assert.deepEqual(w.flows.inflows.repayments, { low: 0, likely: 0, high: 0 });
    assert.equal(w.flows.outflows.total.likely, 0);
  }
});
