import assert from "node:assert/strict";
import { test } from "node:test";
import { makeForecast } from "../src/forecast.ts";
import { loadShop } from "../src/records.ts";
import { reasonOf, risksOf, statusSentence, summarize } from "../web/summary.js";
import { bandPath, cashPoints, compactRupees, linePath, linear, nearestIndex, niceScale } from "../web/charts.js";

const sample = loadShop("shops/sample");
const make = (cash: number, buffer = 5000) => makeForecast(sample, { today: "2027-01-04", openingCashPosition: cash, safetyBuffer: buffer });

test("the Overview figures are the server's figures, picked or added up and nothing else", () => {
  const f = make(45000);
  const s = summarize(f);
  assert.equal(s.opening, 45000);
  assert.equal(s.buffer, 5000);
  assert.deepEqual(s.closing, f.weeks[3].closing);
  assert.equal(s.netChange, f.weeks[3].closing.likely - 45000);
  const lowest = f.weeks.reduce((a, w) => (w.lowest.likely < a.lowest.likely ? w : a));
  assert.equal(s.lowestWeek, lowest.week);
  assert.deepEqual(s.lowest, lowest.lowest);
  assert.equal(s.inflows!.likely, f.weeks.reduce((t, w) => t + w.flows.inflows.total.likely, 0));
  assert.equal(s.outflows!.high, f.weeks.reduce((t, w) => t + w.flows.outflows.total.high, 0));
});

test("Shortfall counts and status follow the weeks' own Shortfall flags", () => {
  const f = make(45000);
  const s = summarize(f);
  assert.equal(s.risks.length, f.weeks.filter((w) => w.shortfall).length);
  assert.equal(s.likelyCount, f.weeks.filter((w) => w.shortfall === "likely").length);
  assert.equal(s.status, "risk"); // the sample at ₹45,000 has a Likely Shortfall in Week 3
  const safe = summarize(make(2_000_000));
  assert.equal(safe.status, "safe");
  assert.equal(safe.risks.length, 0);
  assert.match(statusSentence(safe), /all four weeks/);
  assert.match(statusSentence(s), /\d of 4 weeks/);
});

test("a risk carries the week, severity, amount short, and the three biggest payments", () => {
  const f = make(45000);
  const risks = risksOf(f);
  const wk = f.weeks.find((w) => w.shortfall)!;
  assert.equal(risks[0].week, wk.week);
  assert.equal(risks[0].severity, wk.shortfall);
  assert.equal(risks[0].shortBy, wk.shortBy);
  assert.deepEqual(risks[0].biggest, wk.outflows.slice(0, 3));
});

test("a Forecast without weekly flows still summarises, with inflows and outflows unavailable", () => {
  const f = make(45000);
  const old = { ...f, weeks: f.weeks.map(({ flows: _flows, ...rest }) => rest) };
  const s = summarize(old);
  assert.equal(s.inflows, null);
  assert.equal(s.outflows, null);
  assert.equal(s.closing.likely, f.weeks[3].closing.likely);
});

test("axis labels use lakh and crore", () => {
  assert.equal(compactRupees(0), "₹0");
  assert.equal(compactRupees(950), "₹950");
  assert.equal(compactRupees(4500), "₹4.5k");
  assert.equal(compactRupees(45000), "₹45k");
  assert.equal(compactRupees(150000), "₹1.5L");
  assert.equal(compactRupees(125000), "₹1.25L");
  assert.equal(compactRupees(100000), "₹1L");
  assert.equal(compactRupees(25000000), "₹2.5Cr");
  assert.equal(compactRupees(-12000), "-₹12k");
});

test("a nice axis covers the data with round, evenly spaced ticks", () => {
  for (const [min, max] of [[-6019, 52000], [0, 1], [12345, 12999], [-500000, 3200000]] as const) {
    const a = niceScale(min, max, 5);
    assert.ok(a.min <= min && a.max >= max, `${min}..${max} -> ${a.min}..${a.max}`);
    const steps = a.ticks.slice(1).map((t: number, i: number) => Math.round((t - a.ticks[i]) * 1000));
    assert.ok(steps.every((d: number) => d === steps[0]), "even steps");
    assert.equal(a.ticks[0], a.min);
    assert.equal(a.ticks[a.ticks.length - 1], a.max);
  }
  assert.ok(niceScale(5, 5).max > 5); // a flat series still gets a usable axis
});

test("the chart plots the opening cash then each of the 28 forecast days, unchanged", () => {
  const f = make(45000);
  const pts = cashPoints(f);
  assert.equal(pts.length, 29);
  assert.deepEqual([pts[0].low, pts[0].likely, pts[0].high], [45000, 45000, 45000]);
  f.days.forEach((d, i) => assert.deepEqual([pts[i + 1].low, pts[i + 1].likely, pts[i + 1].high], [d.low, d.likely, d.high]));
  assert.equal(pts[7].likely, f.weeks[0].closing.likely); // day 7 is the end of Week 1
  assert.equal(pts[28].likely, f.weeks[3].closing.likely);
});

test("scales, paths and pointer lookup behave", () => {
  const sy = linear(0, 100, 200, 0);
  assert.equal(sy(0), 200);
  assert.equal(sy(100), 0);
  assert.equal(sy(50), 100);
  assert.equal(linePath([[0, 1], [2, 3]]), "M0.0 1.0 L2.0 3.0");
  assert.match(bandPath([[0, 0], [10, 0]], [[0, 5], [10, 5]]), /^M0\.0 0\.0 L10\.0 0\.0 L10\.0 5\.0 L0\.0 5\.0 Z$/);
  assert.equal(nearestIndex(0, 0, 280, 29), 0);
  assert.equal(nearestIndex(140, 0, 280, 29), 14);
  assert.equal(nearestIndex(9999, 0, 280, 29), 28);
  assert.equal(nearestIndex(-50, 0, 280, 29), 0);
});

test("a shortfall's reason is the server's own flag or its biggest payment, never a guess", () => {
  const f = make(45000);
  const r = risksOf(f)[0];
  assert.equal(reasonOf(r).kind, "payment");
  assert.deepEqual(reasonOf(r).payment, r.biggest[0]);
  assert.equal(reasonOf({ ...r, carriedOver: true }).kind, "carried");
  assert.equal(reasonOf({ ...r, biggest: [] }).kind, "spending");
});
