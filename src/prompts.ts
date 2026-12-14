import Anthropic from "@anthropic-ai/sdk";
import { shortDate } from "./dates.ts";
import type { Forecast, ForecastWeek } from "./forecast.ts";
import { rupees } from "./money.ts";

export const PROMPT_MODEL = "claude-haiku-5-5";

/** The figures a prompt may mention, already formatted. Claude sees only these (ADR 0001). */
export function promptFacts(forecast: Forecast) {
  const weekFacts = (w: ForecastWeek) => ({
    week: w.week,
    dates: `${shortDate(w.start)} – ${shortDate(w.end)}`,
    shortfall: w.shortfall,
    shortBy: rupees(w.shortBy),
    leftOverFromEarlierWeek: w.carriedOver,
    lowestLikelyCashPosition: rupees(w.lowest.likely),
    lowestLowCashPosition: rupees(w.lowest.low),
    biggestPayments: w.outflows.slice(0, 2).map((o) => ({
      to: o.label, amount: rupees(o.amount), on: shortDate(o.date), overdue: o.overdue ?? false,
      expectedNotYetBought: o.expected ?? false,
    })),
  });
  return {
    safetyBuffer: rupees(forecast.safetyBuffer),
    shortfallWeeks: forecast.weeks.filter((w) => w.shortfall).map(weekFacts),
    tightestWeek: weekFacts(forecast.weeks.reduce((a, b) => (b.lowest.likely < a.lowest.likely ? b : a))),
  };
}

/** Fixed-pattern prompts, used when Claude is unavailable. Same facts, no model call. */
export function templatePrompts(forecast: Forecast): string[] {
  const facts = promptFacts(forecast);
  if (facts.shortfallWeeks.length === 0) {
    const t = facts.tightestWeek;
    return [`No Shortfall expected in the next four weeks. Tightest is Week ${t.week} (${t.dates}), when cash may fall to ${t.lowestLikelyCashPosition}.`];
  }
  return facts.shortfallWeeks.map((w) => {
    const level = w.shortfall === "likely" ? `likely short by ${w.shortBy}` : `could be short by ${w.shortBy} in a slow week`;
    const pay = w.biggestPayments[0];
    const reason = w.leftOverFromEarlierWeek
      ? " — cash is still short from the week before."
      : pay ? ` — ${pay.amount} ${pay.overdue ? "overdue" : pay.expectedNotYetBought ? "expected due" : "due"} to ${pay.to}${pay.overdue ? "" : ` on ${pay.on}`}.` : ".";
    return `Week ${w.week} (${w.dates}): ${level}${reason}`;
  });
}

const SYSTEM = `You write short cash warnings for the owner of a small Indian kirana store.
You get JSON facts about the next four weeks. Write one line per week listed in "shortfallWeeks", in simple English a shopkeeper understands, saying how short they may be and the main payment causing it (or, when "leftOverFromEarlierWeek" is true, that the shortage carries over from the week before). "likely" means expected in a typical week; "possible" means only in a slow week. A payment with "expectedNotYetBought" true is for stock the owner usually buys but has not bought yet; say so. If "shortfallWeeks" is empty, write one line saying no shortfall is expected and naming the tightest week.
Copy every amount and date exactly as written in the facts. Do not calculate, round or invent any number.
You may suggest timing changes, like spreading a stock order or asking a supplier for more days. Never suggest loans, credit lines or borrowing.
Output only the lines, one per line, with no bullets, headings or extra text.`;

/**
 * Prompts worded by Claude. Throws if Claude cannot be reached, refuses, or writes any number
 * that is not in the facts, so the caller can fall back to templatePrompts.
 */
export async function claudePrompts(forecast: Forecast, client = new Anthropic()): Promise<string[]> {
  const facts = JSON.stringify(promptFacts(forecast), null, 2);
  const response = await client.messages.create({
    model: PROMPT_MODEL,
    max_tokens: 4000,
    output_config: { effort: "low" },
    system: SYSTEM,
    messages: [{ role: "user", content: facts }],
  });
  if (response.stop_reason === "refusal") throw new Error("Claude declined to write the prompts.");

  const text = response.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n");
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) throw new Error("Claude returned no prompts.");
  const invented = numbersIn(text).filter((n) => !numbersIn(facts).includes(n));
  if (invented.length) throw new Error(`Claude wrote numbers not in the forecast (${invented.join(", ")}).`);
  return lines;
}

/** Every number in a text, with digit-grouping commas removed: "₹1,23,456 on 4 Jan" → ["123456", "4"]. */
export const numbersIn = (text: string): string[] => (text.match(/\d[\d,]*/g) ?? []).map((n) => n.replace(/,/g, "")).filter(Boolean);
