#!/usr/bin/env node
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { isIsoDate, shortDate } from "./dates.ts";
import { makeForecast, type Forecast, type Scenario } from "./forecast.ts";
import { forecastVsActual, readHistory, saveForecast } from "./history.ts";
import { rupees } from "./money.ts";
import { claudePrompts, templatePrompts } from "./prompts.ts";
import { loadShop } from "./records.ts";
import { pct, replay, verdicts } from "./replay.ts";

const USAGE = `Usage: cashsight forecast <shop-folder> --cash <rupees> [options]

  --cash <rupees>        Opening Cash Position: till cash plus bank balance today (required)
  --buffer <rupees>      Safety Buffer (default 0)
  --today <YYYY-MM-DD>   Forecast date (default: today)
  --buy <amount>@<YYYY-MM-DD>:<cash|credit>
                         Scenario: an extra stock purchase, e.g. --buy 30000@2027-01-12:credit
  --delay "<supplier>":<days>
                         Scenario: pay a supplier's dues later, e.g. --delay "Shah Traders":10
  --no-ai                Word the prompts with the fixed pattern instead of Claude

       cashsight replay [<shop-folder> ...] [--buffer <rupees>]

  Replay: a Forecast every Monday from the records known that morning, scored against the real
  Cash Positions in cash_positions.csv. With no folder, replays every shop in shops/ that has one.
  --buffer <rupees>      Safety Buffer (default 5000)`;

async function main(argv: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      cash: { type: "string" },
      buffer: { type: "string" },
      today: { type: "string", default: new Date().toISOString().slice(0, 10) },
      buy: { type: "string" },
      delay: { type: "string" },
      "no-ai": { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });

  const [command, shopDir] = positionals;
  if (values.help || (command !== "forecast" && command !== "replay")) throw new UsageError(USAGE);
  if (command === "replay") return replayShops(positionals.slice(1), rupeeArg("--buffer", values.buffer ?? "5000"));
  if (!shopDir) throw new UsageError(USAGE);
  if (values.cash === undefined) throw new UsageError("--cash is required: today's till cash plus bank balance.");
  if (!isIsoDate(values.today)) throw new UsageError(`--today "${values.today}" must be a date in YYYY-MM-DD form.`);
  if (values.buy && values.delay) throw new UsageError("Try one Scenario at a time: --buy or --delay.");

  const input = {
    today: values.today,
    openingCashPosition: rupeeArg("--cash", values.cash),
    safetyBuffer: rupeeArg("--buffer", values.buffer ?? "0"),
  };
  const scenario = values.buy ? parseBuy(values.buy) : values.delay ? parseDelay(values.delay) : undefined;

  const shop = loadShop(shopDir);
  const forecast = makeForecast(shop, input);

  console.log(`CashSight Forecast for ${shopDir}, made ${shortDate(forecast.madeOn)} ${forecast.madeOn.slice(0, 4)}`);
  console.log(`Opening Cash Position ${rupees(forecast.openingCashPosition)} · Safety Buffer ${rupees(forecast.safetyBuffer)}\n`);

  const historyPath = join(shopDir, "forecasts.jsonl");
  const check = forecastVsActual(readHistory(historyPath), input.today, input.openingCashPosition);
  if (check) {
    const { low, likely, high } = check.expected;
    const verdict = check.verdict === "within" ? "within the Range" : `${rupees(check.by)} ${check.verdict} the Range`;
    console.log(`Forecast vs Actual: the Forecast made on ${shortDate(check.madeOn)} expected ${rupees(low)} – ${rupees(high)} today (likely ${rupees(likely)}). You have ${rupees(check.actual)}: ${verdict}.\n`);
  }

  printWeeks(forecast);

  console.log("\nPrompts");
  for (const line of await prompts(forecast, values["no-ai"])) console.log(`  • ${line}`);

  if (scenario) {
    const after = makeForecast(shop, { ...input, scenario });
    console.log(`\nScenario: ${describe(scenario)}`);
    printComparison(forecast, after);
    console.log("\nPrompts with this Scenario");
    for (const line of await prompts(after, values["no-ai"])) console.log(`  • ${line}`);
  }

  console.log("\nNotes");
  for (const note of forecast.notes) console.log(`  • ${note}`);

  saveForecast(historyPath, forecast);
}

function replayShops(dirs: string[], safetyBuffer: number): void {
  if (dirs.length === 0) {
    dirs = readdirSync("shops", { withFileTypes: true })
      .filter((d) => d.isDirectory() && existsSync(join("shops", d.name, "cash_positions.csv")))
      .map((d) => join("shops", d.name));
    if (dirs.length === 0) throw new UsageError("No shop in shops/ has a cash_positions.csv to replay against.");
  }
  let passed = 0;
  for (const dir of dirs) {
    const r = replay(loadShop(dir), safetyBuffer);
    console.log(`Replay of ${dir}: ${r.forecasts} Forecasts, Safety Buffer ${rupees(safetyBuffer)}`);
    const rows = verdicts(r).map((v) => [v.label, v.value === null ? "—" : pct(v.value), v.mark, v.pass === null ? "nothing to score" : v.pass ? "pass" : "FAIL"]);
    table(["", "Measured", "Pass mark", ""], rows, [false, true, false, false]);
    console.log(`  Forecast Weeks where real cash fell below the Safety Buffer: ${r.realDips}. Caught as Likely ${r.dipsCaughtLikely}, as Possible ${r.dipsCaughtPossible}.`);
    console.log(`  Warnings: ${r.likelyWarnings} Likely (${r.likelyFalseAlarms} False Alarms), ${r.possibleWarnings} Possible (${r.possibleFalseAlarms} False Alarms).\n`);
    if (verdicts(r).every((v) => v.pass !== false)) passed++;
  }
  console.log(`${passed} of ${dirs.length} shops met every pass mark.`);
}

async function prompts(forecast: Forecast, noAi: boolean): Promise<string[]> {
  if (noAi) return templatePrompts(forecast);
  try {
    return await claudePrompts(forecast);
  } catch (err) {
    console.log(`  (Claude unavailable, so using the fixed wording. Reason: ${(err as Error).message.split(". ")[0]}.)`);
    return templatePrompts(forecast);
  }
}

function printWeeks(f: Forecast): void {
  const rows = f.weeks.map((w) => [
    `Week ${w.week}`, `${shortDate(w.start)} – ${shortDate(w.end)}`,
    rupees(w.closing.low), rupees(w.closing.likely), rupees(w.closing.high), rupees(w.lowest.likely),
    w.shortfall === "likely" ? "Likely Shortfall" : w.shortfall === "possible" ? "Possible Shortfall" : "",
  ]);
  table(["", "Dates", "Low", "Likely", "High", "Lowest", ""], rows, [false, false, true, true, true, true, false]);
  console.log("  Low / Likely / High: Cash Position at the end of the week. Lowest: the likely low point during the week.");
}

function printComparison(before: Forecast, after: Forecast): void {
  const label = (s: string | null) => (s === "likely" ? "Likely Shortfall" : s === "possible" ? "Possible Shortfall" : "—");
  const rows = before.weeks.map((b, i) => {
    const a = after.weeks[i];
    return [`Week ${b.week}`, rupees(b.closing.likely), rupees(a.closing.likely), label(b.shortfall), label(a.shortfall)];
  });
  table(["", "Likely before", "Likely after", "Before", "After"], rows, [false, true, true, false, false]);
}

function table(header: string[], rows: string[][], rightAlign: boolean[]): void {
  const widths = header.map((h, c) => Math.max(h.length, ...rows.map((r) => r[c].length)));
  const line = (cells: string[]) => "  " + cells.map((cell, c) => (rightAlign[c] ? cell.padStart(widths[c]) : cell.padEnd(widths[c]))).join("  ").trimEnd();
  console.log(line(header));
  for (const r of rows) console.log(line(r));
}

function describe(s: Scenario): string {
  return s.kind === "buy"
    ? `extra purchase of ${rupees(s.amount)} on ${shortDate(s.date)}, paid ${s.mode === "cash" ? "in cash" : "on credit"}`
    : `pay ${s.supplier} ${s.days} days later`;
}

function rupeeArg(name: string, text: string): number {
  const value = Number(text.replace(/[₹,\s]/g, ""));
  if (!Number.isFinite(value) || text.trim() === "") throw new UsageError(`${name} "${text}" must be a number of rupees.`);
  return Math.round(value);
}

function parseBuy(text: string): Scenario {
  const m = text.match(/^([\d,₹]+)@(\d{4}-\d{2}-\d{2}):(cash|credit)$/i);
  if (!m || !isIsoDate(m[2])) throw new UsageError(`--buy "${text}" must look like 30000@2027-01-12:credit`);
  return { kind: "buy", amount: rupeeArg("--buy", m[1]), date: m[2], mode: m[3].toLowerCase() as "cash" | "credit" };
}

function parseDelay(text: string): Scenario {
  const at = text.lastIndexOf(":");
  const supplier = text.slice(0, at).trim().replace(/^"|"$/g, "");
  const days = Number(text.slice(at + 1));
  if (at < 1 || !supplier || !Number.isInteger(days) || days < 1) throw new UsageError(`--delay "${text}" must look like "Shah Traders":10`);
  return { kind: "delay", supplier, days };
}

class UsageError extends Error {}

main(process.argv.slice(2)).catch((err: Error) => {
  console.error(err instanceof UsageError ? err.message : `Error: ${err.message}`);
  process.exitCode = 1;
});
