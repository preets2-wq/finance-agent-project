// Builds shops/sample: a made-up Ahmedabad kirana with 12 weeks of records up to 3 Jan 2027.
// Run a Forecast on 4 Jan 2027 (₹45,000 in hand, ₹5,000 Safety Buffer): Week 3 shows a Likely Shortfall
// when the big Uttarayan stock order from Shah Traders falls due on 20 Jan, and Week 4 a Possible Shortfall.
// The seed is fixed, so every run writes the same files.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { addDays, dayOfMonth, weekdayOf } from "../src/dates.ts";

export const SAMPLE_DIR = join(import.meta.dirname, "..", "shops", "sample");
export const SAMPLE_FORECAST_DATE = "2027-01-04";
const FIRST_DAY = "2026-10-12";

const CREDIT_DAYS: Record<string, number> = { "Patel Distributors": 21, "Mehta FMCG Agency": 15, "Shah Traders": 30 };
// Sunday … Saturday: weekends are busiest.
const TYPICAL_TAKINGS = [14000, 9000, 8500, 8500, 9000, 10000, 13000];

let seed = 20270104;
const random = () => { // mulberry32
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const around = (amount: number, spread: number) => Math.round(amount * (1 - spread + 2 * spread * random()) / 10) * 10;

const sales: string[] = [];
const repayments: string[] = [];
const purchases: string[][] = [];

for (let date = FIRST_DAY; date < SAMPLE_FORECAST_DATE; date = addDays(date, 1)) {
  const takings = around(TYPICAL_TAKINGS[weekdayOf(date)], 0.15);
  const cash = Math.round(takings * 0.45);
  const upi = Math.round(takings * 0.45);
  sales.push(`${date},${cash},cash`, `${date},${upi},upi`, `${date},${takings - cash - upi},udhaar`);
  if (random() < 0.45) repayments.push(`${date},${around(2000, 0.25)}`);

  purchases.push([date, "Local market", String(around(1500, 0.2)), "cash"]);
  if (weekdayOf(date) === 1) purchases.push([date, "Patel Distributors", String(around(20000, 0.1)), "credit"]);
  if (weekdayOf(date) === 4) purchases.push([date, "Mehta FMCG Agency", String(around(10000, 0.1)), "credit"]);
  if (dayOfMonth(date) === 15) purchases.push([date, "Shah Traders", String(around(20000, 0.1)), "credit"]);
}
purchases.push(["2026-12-21", "Shah Traders", "55000", "credit"]); // Uttarayan (14 Jan) kite and sweets stock
purchases.sort((a, b) => a[0].localeCompare(b[0]));

// The shop pays every due on time, so nothing is overdue on the forecast date.
const payments = purchases
  .filter(([, , , mode]) => mode === "credit")
  .map(([date, supplier, amount]) => [addDays(date, CREDIT_DAYS[supplier]), supplier, amount])
  .filter(([due]) => due < SAMPLE_FORECAST_DATE)
  .sort((a, b) => a[0].localeCompare(b[0]));

const files: Record<string, string[]> = {
  "sales.csv": ["date,amount,mode", ...sales],
  "customer_repayments.csv": ["date,amount", ...repayments],
  "purchases.csv": ["date,supplier,amount,mode", ...purchases.map((p) => p.join(","))],
  "supplier_payments.csv": ["date,supplier,amount", ...payments.map((p) => p.join(","))],
  "suppliers.csv": ["supplier,credit_days", ...Object.entries(CREDIT_DAYS).map(([s, d]) => `${s},${d}`)],
  "fixed_expenses.csv": [
    "name,amount,every,day",
    "Staff wages,12000,monthly,1",
    "Shop rent,25000,monthly,5",
    "Loan EMI,8000,monthly,7",
    "Electricity,4000,monthly,10",
    "Home expenses,3000,weekly,sun",
  ],
};

mkdirSync(SAMPLE_DIR, { recursive: true });
for (const [name, lines] of Object.entries(files)) writeFileSync(join(SAMPLE_DIR, name), lines.join("\n") + "\n");
console.log(`Sample shop written to ${SAMPLE_DIR}`);
