import { existsSync } from "node:fs";
import { join } from "node:path";
import { readTable, type Row } from "./csv.ts";
import { isIsoDate, WEEKDAYS } from "./dates.ts";

export type Sale = { date: string; amount: number; mode: "cash" | "upi" | "udhaar" };
export type CustomerRepayment = { date: string; amount: number };
export type Purchase = { date: string; supplier: string; amount: number; mode: "cash" | "credit" };
export type SupplierPayment = { date: string; supplier: string; amount: number };
/** day: 1–31 for monthly, 0 (Sunday) – 6 (Saturday) for weekly */
export type FixedExpense = { name: string; amount: number; every: "monthly" | "weekly"; day: number };

export type Shop = {
  sales: Sale[];
  customerRepayments: CustomerRepayment[];
  purchases: Purchase[];
  supplierPayments: SupplierPayment[];
  creditDays: Map<string, number>;
  fixedExpenses: FixedExpense[];
  /** Real end-of-day Cash Position readings from the optional cash_positions.csv; used only by Replay. */
  cashPositions: Map<string, number>;
};

export const DEFAULT_CREDIT_DAYS = 30;

/** Loads and checks the six CSV files in a shop folder. Throws an Error naming the file and row of the first problem. */
export function loadShop(dir: string): Shop {
  const table = (file: string, columns: string[], parse: (row: Row, where: string) => any) => {
    const path = join(dir, file);
    return readTable(path, columns).map((row) => parse(row, `${path} row ${row.line}`));
  };

  return {
    sales: table("sales.csv", ["date", "amount", "mode"], (r, at) => ({
      date: date(r, at), amount: amount(r, at), mode: oneOf(r, "mode", ["cash", "upi", "udhaar"], at),
    })),
    customerRepayments: table("customer_repayments.csv", ["date", "amount"], (r, at) => ({
      date: date(r, at), amount: amount(r, at),
    })),
    purchases: table("purchases.csv", ["date", "supplier", "amount", "mode"], (r, at) => ({
      date: date(r, at), supplier: text(r, "supplier", at), amount: amount(r, at), mode: oneOf(r, "mode", ["cash", "credit"], at),
    })),
    supplierPayments: table("supplier_payments.csv", ["date", "supplier", "amount"], (r, at) => ({
      date: date(r, at), supplier: text(r, "supplier", at), amount: amount(r, at),
    })),
    creditDays: new Map(
      table("suppliers.csv", ["supplier", "credit_days"], (r, at) => [text(r, "supplier", at), wholeNumber(r, "credit_days", 0, 365, at)]),
    ),
    fixedExpenses: table("fixed_expenses.csv", ["name", "amount", "every", "day"], (r, at) => {
      const every = oneOf(r, "every", ["monthly", "weekly"], at);
      const day = every === "monthly"
        ? wholeNumber(r, "day", 1, 31, at)
        : WEEKDAYS.indexOf(oneOf(r, "day", WEEKDAYS, at));
      return { name: text(r, "name", at), amount: amount(r, at), every, day };
    }),
    cashPositions: new Map(
      existsSync(join(dir, "cash_positions.csv"))
        ? table("cash_positions.csv", ["date", "amount"], (r, at) => [date(r, at), signedAmount(r, at)])
        : [],
    ),
  };
}

function date(row: Row, at: string): string {
  const value = row.get("date");
  if (!isIsoDate(value)) throw new Error(`${at}: date "${value}" is not a real date in YYYY-MM-DD form`);
  return value;
}

/** Whole rupees; paise are rounded away. */
function amount(row: Row, at: string): number {
  const value = Number(row.get("amount").replace(/[₹,\s]/g, ""));
  if (!Number.isFinite(value) || value < 0 || row.get("amount") === "") {
    throw new Error(`${at}: amount "${row.get("amount")}" must be a number of rupees, 0 or more`);
  }
  return Math.round(value);
}

/** A Cash Position can be negative (an overdraft), so only this reading allows a minus sign. */
function signedAmount(row: Row, at: string): number {
  const value = Number(row.get("amount").replace(/[₹,\s]/g, ""));
  if (!Number.isFinite(value) || row.get("amount") === "") throw new Error(`${at}: amount "${row.get("amount")}" must be a number of rupees`);
  return Math.round(value);
}

function text(row: Row, column: string, at: string): string {
  const value = row.get(column);
  if (!value) throw new Error(`${at}: ${column} is empty`);
  return value;
}

function oneOf<T extends string>(row: Row, column: string, allowed: readonly T[], at: string): T {
  const value = row.get(column).toLowerCase() as T;
  if (!allowed.includes(value)) throw new Error(`${at}: ${column} "${row.get(column)}" must be one of ${allowed.join(", ")}`);
  return value;
}

function wholeNumber(row: Row, column: string, min: number, max: number, at: string): number {
  const value = Number(row.get(column));
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${at}: ${column} "${row.get(column)}" must be a whole number from ${min} to ${max}`);
  }
  return value;
}
