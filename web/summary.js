// Headline figures for the Overview, picked from the server's Forecast (ADR 0001). The only arithmetic here is adding up
// figures the server already worked out (four weekly totals) and counting or choosing among them. Nothing is estimated.

const sum = (values) => values.reduce((a, b) => a + b, 0);
const sumRange = (ranges) => ({ low: sum(ranges.map((r) => r.low)), likely: sum(ranges.map((r) => r.likely)), high: sum(ranges.map((r) => r.high)) });

/** The weeks whose Lowest Point is below the Safety Buffer, each with what the Alerts page needs to explain it. */
export function risksOf(forecast) {
  return forecast.weeks.filter((w) => w.shortfall).map((w) => ({
    week: w.week,
    start: w.start,
    end: w.end,
    severity: w.shortfall, // "likely" is the serious one (red), "possible" the warning (amber)
    shortBy: w.shortBy,
    carriedOver: w.carriedOver,
    lowest: w.lowest,
    biggest: w.outflows.slice(0, 3),
  }));
}

/** Everything the Overview cards show. `flows` is null for a Forecast made without weekly flows (an older saved one). */
export function summarize(forecast) {
  const weeks = forecast.weeks;
  const last = weeks[weeks.length - 1];
  const lowestWeek = weeks.reduce((a, w) => (w.lowest.likely < a.lowest.likely ? w : a));
  const risks = risksOf(forecast);
  const likelyCount = risks.filter((r) => r.severity === "likely").length;
  const possibleCount = risks.length - likelyCount;
  const hasFlows = weeks.every((w) => w.flows);
  return {
    opening: forecast.openingCashPosition,
    buffer: forecast.safetyBuffer,
    closing: last.closing,
    netChange: last.closing.likely - forecast.openingCashPosition,
    lowestWeek: lowestWeek.week,
    lowest: lowestWeek.lowest,
    lowestBelowBuffer: lowestWeek.lowest.likely < forecast.safetyBuffer,
    inflows: hasFlows ? sumRange(weeks.map((w) => w.flows.inflows.total)) : null,
    outflows: hasFlows ? sumRange(weeks.map((w) => w.flows.outflows.total)) : null,
    risks,
    likelyCount,
    possibleCount,
    // "risk": at least one Likely Shortfall; "watch": only Possible ones; "safe": none.
    status: likelyCount ? "risk" : possibleCount ? "watch" : "safe",
  };
}

/** One plain sentence about the whole Forecast, built only from the counts above. */
export function statusSentence(s) {
  if (s.status === "safe") return "Cash stays above your Safety Buffer in all four weeks, even in a slow week.";
  const n = s.risks.length;
  const weeks = `${n} of 4 weeks`;
  return s.status === "risk"
    ? `Cash is expected to fall below your Safety Buffer in ${weeks}.`
    : `Cash stays above your Safety Buffer in a typical week, but could fall below it in ${weeks} if sales are slow.`;
}

/**
 * Why a week is short, from the server's own flags and payment list (no guessing): "carried" when the week starts already
 * below the Safety Buffer, "payment" with the biggest payment due that week, or "spending" when no known payment stands out.
 */
export function reasonOf(risk) {
  if (risk.carriedOver) return { kind: "carried", payment: null };
  const top = risk.biggest[0] ?? null;
  return top ? { kind: "payment", payment: top } : { kind: "spending", payment: null };
}
