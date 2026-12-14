import { appendFileSync, readFileSync } from "node:fs";
import type { Forecast, ForecastDay } from "./forecast.ts";

/** Every Forecast saved for a shop, oldest first. Lines that cannot be read are skipped. */
export function readHistory(path: string): Forecast[] {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return [];
  }
  return text.split("\n").flatMap((line) => {
    try {
      return line.trim() ? [JSON.parse(line) as Forecast] : [];
    } catch {
      return [];
    }
  });
}

export const saveForecast = (path: string, forecast: Forecast): void => appendFileSync(path, JSON.stringify(forecast) + "\n");

export type ForecastVsActual = {
  madeOn: string;
  expected: ForecastDay;
  actual: number;
  verdict: "within" | "above" | "below";
  /** How far outside the Range the actual figure is (0 when within). */
  by: number;
};

/** Compares today's Opening Cash Position with the Range the latest earlier Forecast gave for today. */
export function forecastVsActual(history: Forecast[], today: string, actual: number): ForecastVsActual | null {
  const earlier = history
    .filter((f) => f.madeOn < today && Array.isArray(f.days))
    .flatMap((f) => {
      const day = f.days.find((d) => d.date === today);
      return day ? [{ madeOn: f.madeOn, expected: day }] : [];
    })
    .sort((a, b) => b.madeOn.localeCompare(a.madeOn))[0];
  if (!earlier) return null;
  const { low, high } = earlier.expected;
  const verdict = actual < low ? "below" : actual > high ? "above" : "within";
  return { ...earlier, actual, verdict, by: verdict === "below" ? low - actual : verdict === "above" ? actual - high : 0 };
}
