// Plain-words comparisons for the Scenarios and Forecast vs Actual pages. Every figure comes from the server's answers
// (two Forecasts, a Forecast vs Actual check, a Replay); the only arithmetic is a difference or a count, for display (ADR 0001).

const sign = (n) => (n > 0 ? 1 : n < 0 ? -1 : 0);

/** The Scenario as words, e.g. "Buy ₹30,000 of stock on 12 Jan 2027, paid in cash". `fmt` and `date` format rupees and dates. */
export function scenarioLabel(scenario, fmt, date) {
  if (scenario.kind === "buy") return `Buy ${fmt(scenario.amount)} of stock on ${date(scenario.date)}, ${scenario.mode === "cash" ? "paid in cash" : "bought on credit"}`;
  return `Pay ${scenario.supplier} ${scenario.days} day${scenario.days === 1 ? "" : "s"} later than planned`;
}

/** Week-by-week and overall differences between the unchanged Forecast and the Scenario's Forecast (both from /api/scenario). */
export function compareScenario(base, after) {
  const rows = base.weeks.map((b, i) => {
    const a = after.weeks[i];
    return {
      week: b.week, start: b.start, end: b.end,
      closingNow: b.closing.likely, closingAfter: a.closing.likely, closingDelta: a.closing.likely - b.closing.likely,
      lowestNow: b.lowest.likely, lowestAfter: a.lowest.likely, lowestDelta: a.lowest.likely - b.lowest.likely,
      shortNow: b.shortfall, shortAfter: a.shortfall,
    };
  });
  const lowestNow = Math.min(...rows.map((r) => r.lowestNow));
  const lowestAfter = Math.min(...rows.map((r) => r.lowestAfter));
  const last = rows[rows.length - 1];
  const shortNow = rows.filter((r) => r.shortNow).length;
  const shortAfter = rows.filter((r) => r.shortAfter).length;
  const unchanged = rows.every((r) => r.closingDelta === 0 && r.lowestDelta === 0 && r.shortNow === r.shortAfter);
  return {
    rows, unchanged,
    closing: { now: last.closingNow, after: last.closingAfter, delta: last.closingAfter - last.closingNow },
    lowest: { now: lowestNow, after: lowestAfter, delta: lowestAfter - lowestNow },
    shortfalls: { now: shortNow, after: shortAfter, delta: shortAfter - shortNow },
    // "worse": the likely lowest point falls or more weeks fall short; "better" the opposite; otherwise "same".
    direction: unchanged ? "same" : sign(shortNow - shortAfter) || sign(lowestAfter - lowestNow) || sign(last.closingAfter - last.closingNow) || 0,
  };
}

/** One sentence on what the Scenario does, built only from the comparison's numbers. */
export function scenarioHeadline(cmp, fmt) {
  if (cmp.unchanged) return "This scenario does not change your Forecast. Check that its date falls inside the four weeks.";
  const verb = cmp.lowest.delta < 0 ? "lowers" : cmp.lowest.delta > 0 ? "raises" : "does not change";
  const low = cmp.lowest.delta === 0 ? "your lowest cash point" : `your lowest cash point by ${fmt(Math.abs(cmp.lowest.delta))}, to ${fmt(cmp.lowest.after)}`;
  const weeks = cmp.shortfalls.after === cmp.shortfalls.now
    ? `Weeks below your Safety Buffer stay at ${cmp.shortfalls.now} of 4.`
    : `Weeks below your Safety Buffer go from ${cmp.shortfalls.now} to ${cmp.shortfalls.after} of 4.`;
  return `It ${verb} ${low}. ${weeks}`;
}

/** How an actual Cash Position compares with the Forecast's likely figure (the check itself comes from the server). */
export function variance(check) {
  const amount = check.actual - check.expected.likely;
  return { amount, percent: check.expected.likely === 0 ? null : (amount / Math.abs(check.expected.likely)) * 100, side: check.verdict, by: check.by };
}

export function checkTally(checks) {
  const count = (v) => checks.filter((c) => c.verdict === v).length;
  return { total: checks.length, within: count("within"), above: count("above"), below: count("below") };
}

/** The number a Replay pass mark asks for, as a share: "at least 80%" gives 0.8, "at most 1 in 3" gives 1/3, anything else null. */
export function markValue(mark) {
  let m;
  if ((m = /(\d+(?:\.\d+)?)\s*%/.exec(mark))) return Number(m[1]) / 100;
  if ((m = /(\d+)\s+in\s+(\d+)/.exec(mark))) return Number(m[1]) / Number(m[2]);
  return null;
}
