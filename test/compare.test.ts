import assert from "node:assert/strict";
import { test } from "node:test";
import { handleApi, newSession } from "../src/api.ts";
import { checkTally, compareScenario, markValue, scenarioHeadline, scenarioLabel, variance } from "../web/compare.js";
import { addDaysIso } from "../web/shell.js";
import { cashDomain } from "../web/charts.js";

const withSample = () => { const s = newSession(); handleApi(s, "POST", "/api/shop/sample", {}); return s; };
const SAMPLE = { cash: 45000, buffer: 5000, today: "2027-01-04" };
const scenario = (session: ReturnType<typeof newSession>, sc: object, over: object = {}) => handleApi(session, "POST", "/api/scenario", { ...SAMPLE, ...over, scenario: sc }).body as any;
const rs = (n: number) => `₹${n.toLocaleString("en-IN")}`;
const day = (d: string) => d;

test("a scenario's comparison is the server's two Forecasts, differenced week by week", () => {
  const r = scenario(withSample(), { kind: "buy", amount: 30000, date: "2027-01-12", mode: "cash" });
  const c = compareScenario(r.base, r.after);
  assert.equal(c.rows.length, 4);
  c.rows.forEach((row: any, i: number) => {
    assert.equal(row.closingNow, r.base.weeks[i].closing.likely);
    assert.equal(row.closingAfter, r.after.weeks[i].closing.likely);
    assert.equal(row.closingDelta, r.after.weeks[i].closing.likely - r.base.weeks[i].closing.likely);
  });
  assert.equal(c.closing.delta, r.after.weeks[3].closing.likely - r.base.weeks[3].closing.likely);
  assert.equal(c.lowest.now, Math.min(...r.base.weeks.map((w: any) => w.lowest.likely)));
  assert.equal(c.shortfalls.now, r.base.weeks.filter((w: any) => w.shortfall).length);
  assert.equal(c.unchanged, false);
});

test("buying ₹30,000 of stock makes cash tighter and the headline says so with the server's numbers", () => {
  const r = scenario(withSample(), { kind: "buy", amount: 30000, date: "2027-01-12", mode: "cash" });
  const c = compareScenario(r.base, r.after);
  assert.equal(c.direction, -1);
  assert.ok(c.closing.delta < 0 && c.lowest.delta < 0);
  const text = scenarioHeadline(c, rs);
  assert.match(text, /lowers your lowest cash point/);
  assert.ok(text.includes(rs(Math.abs(c.lowest.delta))));
});

test("paying a supplier later improves cash in the weeks it moves the payment out of", () => {
  const r = scenario(withSample(), { kind: "delay", supplier: "Shah Traders", days: 10 });
  const c = compareScenario(r.base, r.after);
  assert.equal(c.direction, 1);
  assert.match(scenarioHeadline(c, rs), /raises your lowest cash point|Weeks below/);
});

test("a purchase dated outside the four weeks changes nothing, and the headline says to check the date", () => {
  const r = scenario(withSample(), { kind: "buy", amount: 30000, date: "2027-06-01", mode: "cash" });
  const c = compareScenario(r.base, r.after);
  assert.equal(c.unchanged, true);
  assert.equal(c.direction, "same");
  assert.match(scenarioHeadline(c, rs), /does not change your Forecast/);
});

test("scenarios are named in plain words", () => {
  assert.equal(scenarioLabel({ kind: "buy", amount: 30000, date: "2027-01-12", mode: "cash" }, rs, day), "Buy ₹30,000 of stock on 2027-01-12, paid in cash");
  assert.match(scenarioLabel({ kind: "buy", amount: 5, date: "2027-01-12", mode: "credit" }, rs, day), /bought on credit/);
  assert.equal(scenarioLabel({ kind: "delay", supplier: "Shah Traders", days: 1 }, rs, day), "Pay Shah Traders 1 day later than planned");
  assert.equal(scenarioLabel({ kind: "delay", supplier: "Shah Traders", days: 10 }, rs, day), "Pay Shah Traders 10 days later than planned");
});

test("the shop description lists the suppliers a delay scenario can name", () => {
  const body = handleApi(withSample(), "GET", "/api/shop", {}).body as any;
  assert.ok(Array.isArray(body.suppliers) && body.suppliers.includes("Shah Traders"));
  assert.deepEqual(body.suppliers, [...body.suppliers].sort());
  const r = scenario(withSample(), { kind: "delay", supplier: body.suppliers[0], days: 3 });
  assert.ok(r.after, "every listed supplier is accepted by the scenario");
});

test("both charts of a scenario can share one scale", () => {
  const r = scenario(withSample(), { kind: "buy", amount: 30000, date: "2027-01-12", mode: "cash" });
  const d = cashDomain([r.base, r.after]);
  assert.ok(d.lo <= Math.min(...r.after.days.map((x: any) => x.low)) && d.hi >= Math.max(...r.base.days.map((x: any) => x.high)));
  assert.ok(d.lo <= r.base.safetyBuffer && d.hi >= r.base.safetyBuffer);
});

test("a Forecast vs Actual check: variance is actual minus likely, with its percentage and side", () => {
  const session = withSample();
  handleApi(session, "POST", "/api/forecast", SAMPLE);
  const body = handleApi(session, "POST", "/api/forecast", { cash: 50000, buffer: 5000, today: "2027-01-10" }).body as any;
  const v = body.forecastVsActual;
  assert.ok(v, "the earlier forecast covers 10 Jan");
  const vr = variance(v);
  assert.equal(vr.amount, 50000 - v.expected.likely);
  assert.equal(vr.side, v.verdict);
  assert.equal(vr.percent, (vr.amount / Math.abs(v.expected.likely)) * 100);
  const above = variance({ actual: 100, expected: { likely: 0 }, verdict: "above", by: 5 });
  assert.equal(above.percent, null); // no percentage of nothing
});

test("checks are tallied by where the actual cash fell", () => {
  const t = checkTally([{ verdict: "within" }, { verdict: "within" }, { verdict: "below" }, { verdict: "above" }]);
  assert.deepEqual(t, { total: 4, within: 2, above: 1, below: 1 });
  assert.deepEqual(checkTally([]), { total: 0, within: 0, above: 0, below: 0 });
});

test("a Replay pass mark is read back as a share, for drawing its tick", () => {
  assert.equal(markValue("at least 80%"), 0.8);
  assert.equal(markValue("at most 1 in 3"), 1 / 3);
  assert.equal(markValue("whatever"), null);
});

test("dates move by whole days in UTC", () => {
  assert.equal(addDaysIso("2027-01-31", 1), "2027-02-01");
  assert.equal(addDaysIso("2027-01-04", 27), "2027-01-31");
  assert.equal(addDaysIso("2027-03-01", -1), "2027-02-28");
});
