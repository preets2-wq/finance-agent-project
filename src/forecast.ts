import { addDays, dayOfMonth, daysBetween, lastDayOfMonth, weekdayOf } from "./dates.ts";
import { DEFAULT_CREDIT_DAYS, type Purchase, type Shop } from "./records.ts";

export const FORECAST_WEEKS = 4;
const HISTORY_WEEKS = 8;
const MIN_HISTORY_WEEKS = 4;
const CLOSED_DAYS_WARNING = 3;

/** Low = a slow day, likely = a typical day, high = a busy day, for the same weekday in recent weeks. */
const RANGE_PERCENTILES = { low: 0.2, likely: 0.5, high: 0.8 };

export type Range = { low: number; likely: number; high: number };

/** A known amount leaving the shop on a set day: a Supplier Due, a Fixed Expense or a Scenario purchase. */
export type Outflow = { date: string; amount: number; label: string; overdue?: boolean; expected?: boolean };

/** The Range of the Cash Position at the end of one forecast day; kept for Forecast vs Actual. */
export type ForecastDay = Range & { date: string };

/**
 * Where a week's cash came from and went, for the Overview and the charts. Shown beside the Cash Position, never used to
 * make it: closing is (the week's opening) + inflows.total - outflows.total, give or take ₹1-2 of rounding.
 * Each Range holds the three cases the Forecast already uses (low = a slow week with suppliers paid promptly).
 */
export type WeekFlows = {
  inflows: { takings: Range; repayments: Range; total: Range };
  /** cashStock: the steady daily cash buying; known: Supplier Dues, Fixed Expenses and Scenario purchases that fall in the week. */
  outflows: { cashStock: number; known: Range; total: Range };
};

export type ForecastWeek = {
  week: number;
  start: string;
  end: string;
  /** Cash Position at the end of the week. */
  closing: Range;
  /** Lowest Cash Position reached at any point in the week; Shortfalls are judged on this. */
  lowest: Range;
  shortfall: "likely" | "possible" | null;
  /** How far below the Safety Buffer the Cash Position goes (0 when there is no Shortfall). */
  shortBy: number;
  /** The week already starts below the Safety Buffer: the Shortfall is left over from before. */
  carriedOver: boolean;
  /** Known outflows due this week, biggest first. */
  outflows: Outflow[];
  flows: WeekFlows;
};

export type Forecast = {
  madeOn: string;
  openingCashPosition: number;
  safetyBuffer: number;
  weeks: ForecastWeek[];
  days: ForecastDay[];
  notes: string[];
};

export type Scenario =
  | { kind: "buy"; amount: number; date: string; mode: "cash" | "credit" }
  | { kind: "delay"; supplier: string; days: number };

export type ForecastInput = {
  today: string;
  openingCashPosition: number;
  safetyBuffer: number;
  scenario?: Scenario;
};

export function makeForecast(shop: Shop, input: ForecastInput): Forecast {
  const { today, openingCashPosition, safetyBuffer, scenario } = input;
  const notes: string[] = [];

  // --- How much history there is ---
  const pastSales = shop.sales.filter((s) => s.date < today);
  if (pastSales.length === 0) throw new Error("No sales recorded before the forecast date, so there is nothing to forecast from.");
  const firstDay = pastSales.reduce((min, s) => (s.date < min ? s.date : min), pastSales[0].date);
  const historyWeeks = Math.min(Math.floor(daysBetween(firstDay, today) / 7), HISTORY_WEEKS);
  if (historyWeeks < MIN_HISTORY_WEEKS) {
    throw new Error(`Only ${Math.floor(daysBetween(firstDay, today) / 7)} full week(s) of sales recorded; CashSight needs at least ${MIN_HISTORY_WEEKS}.`);
  }
  if (historyWeeks < HISTORY_WEEKS) notes.push(`Only ${historyWeeks} weeks of sales history (8 is better), so the Range is less reliable.`);

  const windowDays = historyWeeks * 7;
  const windowStart = addDays(today, -windowDays);
  const inWindow = (date: string) => date >= windowStart && date < today;

  // --- Daily takings: cash and UPI sales only; Udhaar brings no cash on the day ---
  const takings = new Map<string, number>();
  for (let i = 0; i < windowDays; i++) takings.set(addDays(windowStart, i), 0); // a day with no sales = shop closed
  for (const s of shop.sales) {
    if (s.mode !== "udhaar" && inWindow(s.date)) takings.set(s.date, takings.get(s.date)! + s.amount);
  }
  const closedRun = longestZeroRun([...takings.entries()]);
  if (closedRun.length >= CLOSED_DAYS_WARNING) {
    notes.push(`No sales recorded for ${closedRun.length} days in a row (from ${closedRun.from}). If the shop was open, check your records.`);
  }

  const byWeekday: number[][] = [[], [], [], [], [], [], []];
  for (const [date, amount] of takings) byWeekday[weekdayOf(date)].push(amount);
  const takingsRange = byWeekday.map((amounts): Range => ({
    low: percentile(amounts, RANGE_PERCENTILES.low),
    likely: percentile(amounts, RANGE_PERCENTILES.likely),
    high: percentile(amounts, RANGE_PERCENTILES.high),
  }));

  // --- Steady daily averages ---
  // Customer Repayments can arrive in rare large lumps, so their Range comes from the weekly totals, not one flat average.
  const weeklyRepayments: number[] = Array.from({ length: historyWeeks }, () => 0);
  for (const r of shop.customerRepayments) {
    if (inWindow(r.date)) weeklyRepayments[Math.floor(daysBetween(windowStart, r.date) / 7)] += r.amount;
  }
  const repaymentsPerDay: Range = {
    low: percentile(weeklyRepayments, RANGE_PERCENTILES.low) / 7,
    likely: percentile(weeklyRepayments, RANGE_PERCENTILES.likely) / 7,
    high: percentile(weeklyRepayments, RANGE_PERCENTILES.high) / 7,
  };
  const cashStockPerDay = sum(shop.purchases.filter((p) => p.mode === "cash" && inWindow(p.date)).map((p) => p.amount)) / windowDays;

  // --- Known outflows on set days ---
  const horizonEnd = addDays(today, FORECAST_WEEKS * 7 - 1);
  const purchases: Purchase[] = [...shop.purchases];
  if (scenario?.kind === "buy") {
    if (scenario.date < today || scenario.date > horizonEnd) notes.push(`The Scenario purchase date ${scenario.date} is outside the four Forecast Weeks.`);
    purchases.push({ date: scenario.date, supplier: "your extra stock order", amount: scenario.amount, mode: scenario.mode });
  }

  const unknownSuppliers = new Set(purchases.filter((p) => p.mode === "credit" && !shop.creditDays.has(p.supplier) && p.supplier !== "your extra stock order").map((p) => p.supplier));
  if (unknownSuppliers.size) notes.push(`Not in suppliers.csv, so ${DEFAULT_CREDIT_DAYS} Credit Days assumed: ${[...unknownSuppliers].join(", ")}.`);

  // When a supplier is paid is uncertain, so the Range uses three cases: paid promptly (20th percentile of how late
  // they have been), as usual (median), and slowly (80th percentile). Promptly gives the lowest cash, slowly the highest.
  const latenessAt = (q: number) => {
    const days = new Map<string, number>();
    for (const supplier of new Set(shop.purchases.map((p) => p.supplier))) {
      const d = usualLateness(shop.purchases, shop.supplierPayments, shop.creditDays, supplier, today, q);
      if (d > 0) days.set(supplier, d);
    }
    return days;
  };
  const late = latenessAt(0.5);
  const baseDues = [
    ...supplierDues(purchases, shop.supplierPayments, shop.creditDays, today),
    ...expectedPurchaseDues(shop, windowStart, today, horizonEnd),
  ];
  for (const [supplier, days] of late) notes.push(`${supplier} has usually been paid ${days} days after the due date, so the Forecast assumes the same.`);
  const steadyOutflows: Outflow[] = [
    ...fixedExpenseDates(shop, today, horizonEnd),
    // shortcut: only a Scenario can add a future cash purchase; real records stop before today.
    ...purchases.filter((p) => p.mode === "cash" && p.date >= today && p.date <= horizonEnd)
      .map((p) => ({ date: p.date, amount: p.amount, label: p.supplier })),
  ];
  const outflowsFor = (lateness: Map<string, number>): Outflow[] => {
    let dues = baseDues.map((d) => ({ ...d, date: addDays(d.date, lateness.get(d.supplier) ?? 0) }));
    if (scenario?.kind === "delay") {
      if (!dues.some((d) => d.supplier === scenario.supplier)) throw new Error(`No unpaid Supplier Dues for "${scenario.supplier}".`);
      dues = dues.map((d) => (d.supplier === scenario.supplier ? { ...d, date: addDays(d.date < today ? today : d.date, scenario.days) } : d));
    }
    return [
      ...dues.map((d) => (d.date < today
        ? { date: today, amount: d.amount, label: `${d.supplier} (overdue since ${d.date})`, overdue: true }
        : { date: d.date, amount: d.amount, label: d.supplier, expected: d.expected })),
      ...steadyOutflows,
    ].filter((o) => o.date <= horizonEnd);
  };
  const outflows = outflowsFor(late); // the usual case: what the owner is shown
  const outflowsByRange = { low: outflowsFor(latenessAt(0.2)), likely: outflows, high: outflowsFor(latenessAt(0.8)) };

  // --- Walk forward day by day ---
  const position: Range = { low: openingCashPosition, likely: openingCashPosition, high: openingCashPosition };
  const weeks: ForecastWeek[] = [];
  const days: ForecastDay[] = [];
  for (let w = 0; w < FORECAST_WEEKS; w++) {
    const start = addDays(today, w * 7);
    const end = addDays(start, 6);
    const lowest: Range = { low: Infinity, likely: Infinity, high: Infinity };
    const opening = roundRange(position);
    const takingsIn: Range = { low: 0, likely: 0, high: 0 };
    const repaymentsIn: Range = { low: 0, likely: 0, high: 0 };
    const knownOut: Range = { low: 0, likely: 0, high: 0 };
    for (let d = 0; d < 7; d++) {
      const date = addDays(start, d);
      for (const k of ["low", "likely", "high"] as const) {
        const known = sum(outflowsByRange[k].filter((o) => o.date === date).map((o) => o.amount));
        const out = cashStockPerDay + known;
        position[k] += takingsRange[weekdayOf(date)][k] + repaymentsPerDay[k] - out;
        lowest[k] = Math.min(lowest[k], position[k]);
        takingsIn[k] += takingsRange[weekdayOf(date)][k];
        repaymentsIn[k] += repaymentsPerDay[k];
        knownOut[k] += known;
      }
      days.push({ date, ...roundRange(position) });
    }
    const closing = roundRange(position);
    const lowestRounded = roundRange(lowest);
    const flows: WeekFlows = {
      inflows: { takings: roundRange(takingsIn), repayments: roundRange(repaymentsIn), total: roundRange(addRanges(takingsIn, repaymentsIn)) },
      outflows: { cashStock: Math.round(cashStockPerDay * 7), known: roundRange(knownOut), total: roundRange({ low: knownOut.low + cashStockPerDay * 7, likely: knownOut.likely + cashStockPerDay * 7, high: knownOut.high + cashStockPerDay * 7 }) },
    };
    const shortfall = lowestRounded.likely < safetyBuffer ? "likely" : lowestRounded.low < safetyBuffer ? "possible" : null;
    weeks.push({
      week: w + 1,
      start,
      end,
      closing,
      lowest: lowestRounded,
      shortfall,
      shortBy: shortfall === "likely" ? safetyBuffer - lowestRounded.likely : shortfall === "possible" ? safetyBuffer - lowestRounded.low : 0,
      carriedOver: shortfall === "likely" ? opening.likely < safetyBuffer : shortfall === "possible" ? opening.low < safetyBuffer : false,
      outflows: outflows.filter((o) => o.date >= start && o.date <= end).sort((a, b) => b.amount - a.amount),
      flows,
    });
  }

  notes.push("Festivals and seasons are not taken into account.");
  notes.push(`Expected Purchases on credit are estimated from your last ${historyWeeks} weeks of buying.`);
  return { madeOn: today, openingCashPosition, safetyBuffer, weeks, days, notes };
}

type SupplierDue = { supplier: string; date: string; amount: number; expected?: boolean };

/**
 * Dues from Expected Purchases: each supplier is bought from again at their typical (median) amount,
 * weekly on their usual weekday if they appear in at least half the history weeks, otherwise monthly
 * on their usual day of the month. Only dues landing inside the Forecast count.
 */
export function expectedPurchaseDues(shop: Shop, windowStart: string, today: string, horizonEnd: string): SupplierDue[] {
  const historyWeeks = daysBetween(windowStart, today) / 7;
  const recent = shop.purchases.filter((p) => p.mode === "credit" && p.date >= windowStart && p.date < today);
  const dues: SupplierDue[] = [];
  for (const supplier of new Set(recent.map((p) => p.supplier))) {
    const buys = recent.filter((p) => p.supplier === supplier);
    const weeksBought = new Set(buys.map((p) => Math.floor(daysBetween(windowStart, p.date) / 7))).size;
    const weekly = weeksBought >= historyWeeks / 2;
    const usualDay = mostCommon(buys.map((p) => (weekly ? weekdayOf(p.date) : dayOfMonth(p.date))));
    const amount = Math.round(percentile(buys.map((p) => p.amount), 0.5));
    const credit = shop.creditDays.get(supplier) ?? DEFAULT_CREDIT_DAYS;
    for (let date = today; date <= horizonEnd; date = addDays(date, 1)) {
      const buysToday = weekly ? weekdayOf(date) === usualDay : dayOfMonth(date) === Math.min(usualDay, lastDayOfMonth(date));
      const due = addDays(date, credit);
      if (buysToday && due <= horizonEnd) dues.push({ supplier, date: due, amount, expected: true });
    }
  }
  return dues;
}

function mostCommon(values: number[]): number {
  const counts = new Map<number, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
}

/**
 * How many days after the due date a supplier is usually paid: payments clear the oldest credit purchases first,
 * and this is the median over purchases already cleared. 0 (assume on time) with fewer than 3 to go on.
 */
export function usualLateness(
  purchases: Purchase[],
  payments: { date: string; supplier: string; amount: number }[],
  creditDays: Map<string, number>,
  supplier: string,
  today: string,
  q = 0.5,
): number {
  const byDate = (a: { date: string }, b: { date: string }) => a.date.localeCompare(b.date);
  const credit = purchases.filter((p) => p.supplier === supplier && p.mode === "credit" && p.date < today).sort(byDate);
  const paid = payments.filter((p) => p.supplier === supplier && p.date < today).sort(byDate);
  const late: number[] = [];
  let bought = 0;
  for (const p of credit) {
    bought += p.amount;
    let running = 0;
    const clearedOn = paid.find((pay) => (running += pay.amount) >= bought)?.date;
    if (!clearedOn) break;
    late.push(daysBetween(addDays(p.date, creditDays.get(supplier) ?? DEFAULT_CREDIT_DAYS), clearedOn));
  }
  return late.length < 3 ? 0 : Math.max(0, Math.round(percentile(late, q)));
}

/** Unpaid Supplier Dues: each credit purchase falls due after the supplier's Credit Days; payments clear the oldest first. */
export function supplierDues(
  purchases: Purchase[],
  payments: { date: string; supplier: string; amount: number }[],
  creditDays: Map<string, number>,
  today: string,
): SupplierDue[] {
  const dues: SupplierDue[] = [];
  const suppliers = new Set(purchases.filter((p) => p.mode === "credit").map((p) => p.supplier));
  for (const supplier of suppliers) {
    let paid = sum(payments.filter((p) => p.supplier === supplier && p.date < today).map((p) => p.amount));
    const credit = purchases.filter((p) => p.supplier === supplier && p.mode === "credit").sort((a, b) => a.date.localeCompare(b.date));
    for (const p of credit) {
      const cleared = Math.min(paid, p.amount);
      paid -= cleared;
      if (p.amount > cleared) {
        dues.push({ supplier, date: addDays(p.date, creditDays.get(supplier) ?? DEFAULT_CREDIT_DAYS), amount: p.amount - cleared });
      }
    }
  }
  return dues;
}

export function fixedExpenseDates(shop: Shop, from: string, to: string): Outflow[] {
  const result: Outflow[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    for (const e of shop.fixedExpenses) {
      const hits = e.every === "weekly"
        ? weekdayOf(date) === e.day
        : dayOfMonth(date) === Math.min(e.day, lastDayOfMonth(date)); // the 31st falls on the 30th in a 30-day month
      if (hits) result.push({ date, amount: e.amount, label: e.name });
    }
  }
  return result;
}

function percentile(values: number[], q: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const at = q * (sorted.length - 1);
  const below = Math.floor(at);
  return sorted[below] + (sorted[Math.ceil(at)] - sorted[below]) * (at - below);
}

function longestZeroRun(days: [string, number][]): { from: string; length: number } {
  let best = { from: "", length: 0 };
  let run = { from: "", length: 0 };
  for (const [date, amount] of days) {
    run = amount === 0 ? { from: run.length ? run.from : date, length: run.length + 1 } : { from: "", length: 0 };
    if (run.length > best.length) best = run;
  }
  return best;
}

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const addRanges = (a: Range, b: Range): Range => ({ low: a.low + b.low, likely: a.likely + b.likely, high: a.high + b.high });
const roundRange = (r: Range): Range => ({ low: Math.round(r.low), likely: Math.round(r.likely), high: Math.round(r.high) });
