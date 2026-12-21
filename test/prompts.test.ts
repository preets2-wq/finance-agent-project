import assert from "node:assert/strict";
import { test } from "node:test";
import type Anthropic from "@anthropic-ai/sdk";
import type { Forecast, ForecastWeek } from "../src/forecast.ts";
import { claudePrompts, numbersIn, templatePrompts } from "../src/prompts.ts";

const ZERO = { low: 0, likely: 0, high: 0 };
const week = (n: number, over: Partial<ForecastWeek> = {}): ForecastWeek => ({
  week: n,
  start: ["2027-01-04", "2027-01-11", "2027-01-18", "2027-01-25"][n - 1],
  end: ["2027-01-10", "2027-01-17", "2027-01-24", "2027-01-31"][n - 1],
  closing: { low: 20000, likely: 30000, high: 40000 },
  lowest: { low: 15000, likely: 25000, high: 35000 },
  shortfall: null,
  shortBy: 0,
  flows: { inflows: { takings: ZERO, repayments: ZERO, total: ZERO }, outflows: { cashStock: 0, known: ZERO, total: ZERO } },
  carriedOver: false,
  outflows: [],
  ...over,
});

const forecast = (weeks: ForecastWeek[]): Forecast => ({ madeOn: "2027-01-04", openingCashPosition: 45000, safetyBuffer: 5000, weeks, days: [], notes: [] });

const tight = forecast([
  week(1),
  week(2, { shortfall: "possible", shortBy: 2000, lowest: { low: 3000, likely: 9000, high: 15000 } }),
  week(3, {
    shortfall: "likely", shortBy: 12000, lowest: { low: -15000, likely: -7000, high: 1000 },
    outflows: [{ date: "2027-01-20", amount: 50000, label: "Shah Traders" }],
  }),
  week(4, { shortfall: "likely", shortBy: 4000, carriedOver: true, lowest: { low: -9000, likely: 1000, high: 9000 } }),
]);

test("template prompts: one line per Shortfall week, with level and cause", () => {
  assert.deepEqual(templatePrompts(tight), [
    "Week 2 (11 Jan – 17 Jan): could be short by ₹2,000 in a slow week.",
    "Week 3 (18 Jan – 24 Jan): likely short by ₹12,000 — ₹50,000 due to Shah Traders on 20 Jan.",
    "Week 4 (25 Jan – 31 Jan): likely short by ₹4,000 — cash is still short from the week before.",
  ]);
  assert.deepEqual(templatePrompts(forecast([week(1), week(2), week(3), week(4, { lowest: { low: 1, likely: 8000, high: 9 } })])), [
    "No Shortfall expected in the next four weeks. Tightest is Week 4 (25 Jan – 31 Jan), when cash may fall to ₹8,000.",
  ]);
});

test("numbersIn ignores digit grouping", () => {
  assert.deepEqual(numbersIn("₹1,23,456 due on 4 Jan, Week 3."), ["123456", "4", "3"]);
});

const fakeClient = (text: string, stop_reason = "end_turn") =>
  ({ messages: { create: async () => ({ stop_reason, content: [{ type: "text", text }] }) } }) as unknown as Anthropic;

test("Claude prompts pass when every number comes from the forecast", async () => {
  const lines = await claudePrompts(tight, fakeClient("Week 3 (18 Jan – 24 Jan): you may be ₹12,000 short when ₹50,000 goes to Shah Traders on 20 Jan.\n\nWeek 4: still short."));
  assert.equal(lines.length, 2);
});

test("Claude prompts are rejected if Claude invents a number or refuses (ADR 0001)", async () => {
  await assert.rejects(claudePrompts(tight, fakeClient("Week 3: about ₹12,500 short.")), /not in the forecast \(12500\)/);
  await assert.rejects(claudePrompts(tight, fakeClient("", "refusal")), /declined/);
});
