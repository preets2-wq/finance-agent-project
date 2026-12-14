import type { YearFigures } from "./inputs.ts";

/** Odd when money owed grows this many percentage points faster than sales… */
export const GROWTH_GAP_TRIGGER = 10;
/** …or when Days Owed rise by this many days or more. */
export const DAYS_OWED_TRIGGER = 5;

export type Indicators = {
  salesGrowth: number;
  owedGrowth: number;
  daysOwedLastYear: number;
  daysOwedThisYear: number;
  reasonsOdd: string[];
};

const daysOwed = (y: YearFigures) => Math.round((y.owed / y.sales) * 365);
const growth = (from: number, to: number) => Math.round(((to - from) / from) * 100);

/** Every figure the review uses, computed by code (Credit Review ADR 0001). */
export function indicators(lastYear: YearFigures, thisYear: YearFigures): Indicators {
  const salesGrowth = growth(lastYear.sales, thisYear.sales);
  const owedGrowth = growth(lastYear.owed, thisYear.owed);
  const daysOwedLastYear = daysOwed(lastYear);
  const daysOwedThisYear = daysOwed(thisYear);
  const reasonsOdd: string[] = [];
  if (owedGrowth - salesGrowth >= GROWTH_GAP_TRIGGER) {
    reasonsOdd.push(`Money owed by customers grew ${owedGrowth}% while sales grew ${salesGrowth}%.`);
  }
  if (daysOwedThisYear - daysOwedLastYear >= DAYS_OWED_TRIGGER) {
    reasonsOdd.push(`Days Owed rose from ${daysOwedLastYear} to ${daysOwedThisYear}.`);
  }
  return { salesGrowth, owedGrowth, daysOwedLastYear, daysOwedThisYear, reasonsOdd };
}
