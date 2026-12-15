import { addDays, weekdayOf } from "./dates.ts";
import { FORECAST_WEEKS, makeForecast } from "./forecast.ts";
import type { Shop } from "./records.ts";

/** Pass marks fixed before any results were seen (grilling round 4, Q10). */
export const PASS_MARKS = {
  hitRateByWeek: [0.7, 0.7, 0.6, 0.6],
  dipsCaught: 0.8,
  likelyFalseAlarms: 1 / 3,
};

export type ReplayResult = {
  forecasts: number;
  /** Per week ahead (index 0 = Week 1): days scored and days inside the Range. */
  hits: { days: number; inRange: number }[];
  realDips: number;
  dipsCaughtLikely: number;
  dipsCaughtPossible: number;
  likelyWarnings: number;
  likelyFalseAlarms: number;
  possibleWarnings: number;
  possibleFalseAlarms: number;
};

/** The shop as it looked on the morning of `date`: only records dated before it. */
export function recordsBefore(shop: Shop, date: string): Shop {
  const before = <T extends { date: string }>(rows: T[]) => rows.filter((r) => r.date < date);
  return {
    ...shop,
    sales: before(shop.sales),
    customerRepayments: before(shop.customerRepayments),
    purchases: before(shop.purchases),
    supplierPayments: before(shop.supplierPayments),
  };
}

/**
 * Replay: a Forecast every Monday, each from the records known that morning and starting from the
 * real Cash Position at the end of the day before, scored against the real Cash Position readings.
 */
export function replay(shop: Shop, safetyBuffer: number): ReplayResult {
  const readings = shop.cashPositions;
  if (readings.size === 0) throw new Error("Replay needs real Cash Position readings in cash_positions.csv.");

  const result: ReplayResult = {
    forecasts: 0,
    hits: Array.from({ length: FORECAST_WEEKS }, () => ({ days: 0, inRange: 0 })),
    realDips: 0, dipsCaughtLikely: 0, dipsCaughtPossible: 0,
    likelyWarnings: 0, likelyFalseAlarms: 0, possibleWarnings: 0, possibleFalseAlarms: 0,
  };

  const dates = [...readings.keys()].sort();
  for (let monday = dates[0]; monday <= dates[dates.length - 1]; monday = addDays(monday, 1)) {
    const opening = readings.get(addDays(monday, -1));
    if (weekdayOf(monday) !== 1 || opening === undefined) continue;

    let forecast;
    try {
      forecast = makeForecast(recordsBefore(shop, monday), { today: monday, openingCashPosition: opening, safetyBuffer });
    } catch {
      continue; // not enough history yet on this Monday
    }
    result.forecasts++;

    forecast.days.forEach((day, i) => {
      const real = readings.get(day.date);
      if (real === undefined) return;
      const h = result.hits[Math.floor(i / 7)];
      h.days++;
      if (real >= day.low && real <= day.high) h.inRange++;
    });

    for (const week of forecast.weeks) {
      const real = forecast.days.slice((week.week - 1) * 7, week.week * 7).flatMap((d) => readings.get(d.date) ?? []);
      if (real.length === 0) continue; // nothing known about this week
      const dipped = Math.min(...real) < safetyBuffer;
      if (dipped) result.realDips++;
      if (week.shortfall === "likely") {
        result.likelyWarnings++;
        if (dipped) result.dipsCaughtLikely++; else result.likelyFalseAlarms++;
      } else if (week.shortfall === "possible") {
        result.possibleWarnings++;
        if (dipped) result.dipsCaughtPossible++; else result.possibleFalseAlarms++;
      }
    }
  }
  return result;
}

export type Verdict = { label: string; value: number | null; mark: string; pass: boolean | null };

/** Each pass mark with its measured value; null when there was nothing to measure. */
export function verdicts(r: ReplayResult): Verdict[] {
  const share = (part: number, whole: number) => (whole === 0 ? null : part / whole);
  return [
    ...r.hits.map((h, i) => {
      const value = share(h.inRange, h.days);
      const mark = PASS_MARKS.hitRateByWeek[i];
      return { label: `Hit Rate, Week ${i + 1}`, value, mark: `at least ${pct(mark)}`, pass: value === null ? null : value >= mark };
    }),
    (() => {
      const value = share(r.dipsCaughtLikely + r.dipsCaughtPossible, r.realDips);
      return { label: "Real dips caught", value, mark: `at least ${pct(PASS_MARKS.dipsCaught)}`, pass: value === null ? null : value >= PASS_MARKS.dipsCaught };
    })(),
    (() => {
      const value = share(r.likelyFalseAlarms, r.likelyWarnings);
      return { label: "Likely Shortfalls that were False Alarms", value, mark: "at most 1 in 3", pass: value === null ? null : value <= PASS_MARKS.likelyFalseAlarms };
    })(),
  ];
}

export const pct = (share: number) => `${Math.round(share * 100)}%`;
