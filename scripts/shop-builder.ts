// Builds a made-up shop folder from a spec: what really happened day by day, the records the
// owner wrote down (which may miss some days), and the real Cash Position for every day.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { addDays, dayOfMonth, lastDayOfMonth, weekdayOf } from "../src/dates.ts";
import { fixedExpenseDates } from "../src/forecast.ts";
import { loadShop, type Shop } from "../src/records.ts";

export type SupplierSpec = { name: string; creditDays: number; every: "weekly" | "monthly"; day: number; amount: number };

export type ShopSpec = {
  dir: string;
  seed: number;
  firstDay: string;
  lastDay: string;
  openingCash: number;
  /** Typical takings, Sunday … Saturday. */
  takings: number[];
  udhaarShare: number;
  /** Chance of a Customer Repayment on any day; lower means rarer, bigger lumps. */
  repaymentChance: number;
  suppliers: SupplierSpec[];
  extraPurchases?: { date: string; supplier: string; amount: number }[];
  /** Multiplies a day's takings, e.g. 1.8 in festival week. */
  salesBoost?: (date: string) => number;
  /** Days late each supplier payment is made. */
  paymentDelay?: (random: () => number) => number;
  /** Days whose sales happened but were never written down. */
  unrecordedDays?: string[];
  fixedExpenses: string[];
};

const WARM_UP_DAYS = 42;

export function seededRandom(seed: number): () => number {
  let s = seed;
  return () => { // mulberry32
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Writes the shop folder and returns its real daily Cash Positions. */
export function buildShop(spec: ShopSpec): Map<string, number> {
  const random = seededRandom(spec.seed);
  const around = (amount: number, spread: number) => Math.round(amount * (1 - spread + 2 * spread * random()) / 10) * 10;
  const avgTakings = spec.takings.reduce((a, b) => a + b, 0) / 7;

  const sales: string[] = [];
  const repayments: string[] = [];
  const purchases: string[][] = [];
  // Supplier buying starts before the sales records, so bills are already falling due on day one,
  // as in a real shop's books; otherwise cash piles up unrealistically in the first month.
  let owedByCustomers = avgTakings * spec.udhaarShare * 14; // Udhaar given before the records start
  for (let date = addDays(spec.firstDay, -WARM_UP_DAYS); date <= spec.lastDay; date = addDays(date, 1)) {
    for (const s of spec.suppliers) {
      const buys = s.every === "weekly" ? weekdayOf(date) === s.day : dayOfMonth(date) === Math.min(s.day, lastDayOfMonth(date));
      if (buys) purchases.push([date, s.name, String(around(s.amount, 0.1)), "credit"]);
    }
    if (date < spec.firstDay) continue;

    const takings = around(spec.takings[weekdayOf(date)] * (spec.salesBoost?.(date) ?? 1), 0.15);
    const udhaar = Math.round(takings * spec.udhaarShare);
    const cash = Math.round((takings - udhaar) / 2);
    sales.push(`${date},${cash},cash`, `${date},${takings - udhaar - cash},upi`, `${date},${udhaar},udhaar`);
    owedByCustomers += udhaar;
    if (random() < spec.repaymentChance) {
      // A repayment clears part of what customers owe, so repayments can never drift away from Udhaar given.
      const paid = Math.round((owedByCustomers * (0.4 + 0.6 * random())) / 10) * 10;
      if (paid > 0) { repayments.push(`${date},${paid}`); owedByCustomers -= paid; }
    }
    purchases.push([date, "Local market", String(around(1500, 0.2)), "cash"]);
  }
  for (const p of spec.extraPurchases ?? []) purchases.push([p.date, p.supplier, String(p.amount), "credit"]);
  purchases.sort((a, b) => a[0].localeCompare(b[0]));

  const creditDays = new Map(spec.suppliers.map((s) => [s.name, s.creditDays]));
  const payments = purchases
    .filter(([, , , mode]) => mode === "credit")
    .map(([date, supplier, amount]) => [addDays(date, (creditDays.get(supplier) ?? 30) + (spec.paymentDelay?.(random) ?? 0)), supplier, amount])
    .filter(([paid]) => paid <= spec.lastDay)
    .sort((a, b) => a[0].localeCompare(b[0]));

  const files: Record<string, string[]> = {
    "sales.csv": ["date,amount,mode", ...sales],
    "customer_repayments.csv": ["date,amount", ...repayments],
    "purchases.csv": ["date,supplier,amount,mode", ...purchases.map((p) => p.join(","))],
    "supplier_payments.csv": ["date,supplier,amount", ...payments.map((p) => p.join(","))],
    "suppliers.csv": ["supplier,credit_days", ...spec.suppliers.map((s) => `${s.name},${s.creditDays}`)],
    "fixed_expenses.csv": ["name,amount,every,day", ...spec.fixedExpenses],
  };
  writeFiles(spec.dir, files);

  // The real Cash Position counts every rupee that moved, written down or not.
  const real = dailyCashPositions(loadShop(spec.dir), spec.firstDay, spec.lastDay, spec.openingCash);
  writeFiles(spec.dir, {
    "cash_positions.csv": ["date,amount", ...[...real].map(([date, amount]) => `${date},${amount}`)],
    "sales.csv": ["date,amount,mode", ...sales.filter((row) => !spec.unrecordedDays?.includes(row.slice(0, 10)))],
  });
  return real;
}

/** End-of-day Cash Position: cash and UPI sales and repayments in; cash stock, supplier payments and Fixed Expenses out. */
export function dailyCashPositions(shop: Shop, from: string, to: string, opening: number): Map<string, number> {
  const net = new Map<string, number>();
  const add = (date: string, amount: number) => net.set(date, (net.get(date) ?? 0) + amount);
  for (const s of shop.sales) if (s.mode !== "udhaar") add(s.date, s.amount);
  for (const r of shop.customerRepayments) add(r.date, r.amount);
  for (const p of shop.purchases) if (p.mode === "cash") add(p.date, -p.amount);
  for (const p of shop.supplierPayments) add(p.date, -p.amount);
  for (const e of fixedExpenseDates(shop, from, to)) add(e.date, -e.amount);

  const positions = new Map<string, number>();
  let cash = opening;
  for (let date = from; date <= to; date = addDays(date, 1)) {
    cash += net.get(date) ?? 0;
    positions.set(date, cash);
  }
  return positions;
}

export function writeFiles(dir: string, files: Record<string, string[]>): void {
  mkdirSync(dir, { recursive: true });
  for (const [name, lines] of Object.entries(files)) writeFileSync(join(dir, name), lines.join("\n") + "\n");
}
