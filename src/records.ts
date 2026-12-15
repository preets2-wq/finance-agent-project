import { existsSync } from "node:fs";
import { join } from "node:path";
import { readTable, tableFromText, type Row } from "./csv.ts";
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

export type FileKey = "sales" | "customerRepayments" | "purchases" | "supplierPayments" | "suppliers" | "fixedExpenses" | "cashPositions";

// Other headers an upload may use for a column, in order of preference (common billing-app names).
const DATE_ALIASES = ["bill_date", "invoice_date", "transaction_date", "txn_date", "voucher_date", "payment_date", "entry_date"];
const AMOUNT_ALIASES = ["total", "total_amount", "net_amount", "bill_amount", "invoice_amount", "payment_amount", "value", "amt"];
const MODE_ALIASES = ["payment_mode", "payment_type", "mode_of_payment", "type"];
const SUPPLIER_ALIASES = ["supplier_name", "party", "party_name", "vendor", "vendor_name", "seller"];

/** The files of a shop: its name in a shop folder, its name in messages, its columns, and other headers an upload may use. */
const FILES: Record<FileKey, { file: string; label: string; columns: string[]; aliases: Record<string, string[]> }> = {
  sales: {
    file: "sales.csv", label: "sales file", columns: ["date", "amount", "mode"],
    aliases: { date: DATE_ALIASES, amount: AMOUNT_ALIASES, mode: MODE_ALIASES },
  },
  customerRepayments: {
    file: "customer_repayments.csv", label: "customer repayments file", columns: ["date", "amount"],
    aliases: { date: DATE_ALIASES, amount: AMOUNT_ALIASES },
  },
  purchases: {
    file: "purchases.csv", label: "purchases file", columns: ["date", "supplier", "amount", "mode"],
    aliases: { date: DATE_ALIASES, supplier: SUPPLIER_ALIASES, amount: AMOUNT_ALIASES, mode: MODE_ALIASES },
  },
  supplierPayments: {
    file: "supplier_payments.csv", label: "supplier payments file", columns: ["date", "supplier", "amount"],
    aliases: { date: DATE_ALIASES, supplier: SUPPLIER_ALIASES, amount: AMOUNT_ALIASES },
  },
  suppliers: {
    file: "suppliers.csv", label: "suppliers file", columns: ["supplier", "credit_days"],
    aliases: { supplier: SUPPLIER_ALIASES, credit_days: ["credit_period", "credit_period_days", "payment_terms_days"] },
  },
  fixedExpenses: {
    file: "fixed_expenses.csv", label: "fixed expenses file", columns: ["name", "amount", "every", "day"],
    aliases: { name: ["expense", "expense_name", "particulars", "description"], amount: AMOUNT_ALIASES, every: ["frequency", "repeat"], day: ["due_day", "day_of_month", "weekday"] },
  },
  cashPositions: {
    file: "cash_positions.csv", label: "cash positions file", columns: ["date", "amount"],
    aliases: { date: DATE_ALIASES, amount: ["closing_balance", "balance", "cash_balance", "total"] },
  },
};

export const FILE_LABELS = Object.fromEntries(Object.entries(FILES).map(([key, f]) => [key, f.label])) as Record<FileKey, string>;

type Source = { label: string; rows: Row[] } | null; // null: this file was not given

/** The one place a shop's records are turned into numbers and checked; a folder and an upload both go through it. */
function buildShop(read: (key: FileKey) => Source, required: FileKey[], indianDates: boolean): Shop {
  const table = <T>(key: FileKey, parse: (row: Row, at: string) => T): T[] => {
    const source = read(key);
    if (!source) {
      if (required.includes(key)) throw new Error(`Missing file: ${FILES[key].label}`);
      return [];
    }
    return source.rows.map((row) => parse(row, `${source.label} row ${row.line}`));
  };
  const day = (r: Row, at: string) => date(r, at, indianDates);

  return {
    sales: table("sales", (r, at) => ({ date: day(r, at), amount: amount(r, at), mode: oneOf(r, "mode", ["cash", "upi", "udhaar"], at) })),
    customerRepayments: table("customerRepayments", (r, at) => ({ date: day(r, at), amount: amount(r, at) })),
    purchases: table("purchases", (r, at) => ({ date: day(r, at), supplier: text(r, "supplier", at), amount: amount(r, at), mode: oneOf(r, "mode", ["cash", "credit"], at) })),
    supplierPayments: table("supplierPayments", (r, at) => ({ date: day(r, at), supplier: text(r, "supplier", at), amount: amount(r, at) })),
    creditDays: new Map(
      table("suppliers", (r, at): [string, number] => [text(r, "supplier", at), wholeNumber(r, "credit_days", 0, 365, at)]),
    ),
    fixedExpenses: table("fixedExpenses", (r, at) => {
      const every = oneOf(r, "every", ["monthly", "weekly"], at);
      const dayOf = every === "monthly"
        ? wholeNumber(r, "day", 1, 31, at)
        : WEEKDAYS.indexOf(oneOf(r, "day", WEEKDAYS, at));
      return { name: text(r, "name", at), amount: amount(r, at), every, day: dayOf };
    }),
    cashPositions: new Map(table("cashPositions", (r, at): [string, number] => [day(r, at), signedAmount(r, at)])),
  };
}

/** Loads and checks the six CSV files in a shop folder. Throws an Error naming the file and row of the first problem. */
export function loadShop(dir: string): Shop {
  const read = (key: FileKey): Source => {
    const path = join(dir, FILES[key].file);
    if (key === "cashPositions" && !existsSync(path)) return null;
    return { label: path, rows: readTable(path, FILES[key].columns) };
  };
  return buildShop(read, ["sales", "customerRepayments", "purchases", "supplierPayments", "suppliers", "fixedExpenses"], false);
}

/**
 * Builds a shop from the text of uploaded CSV files. Only sales, purchases and supplier payments are required.
 * Unlike a shop folder, an upload also accepts common billing-app column names and DD/MM/YYYY dates.
 */
export function parseShop(files: Partial<Record<FileKey, string>>): Shop {
  const read = (key: FileKey): Source => {
    const text = files[key];
    if (text === undefined || text.trim() === "") return null;
    const { label, columns, aliases } = FILES[key];
    return { label, rows: tableFromText(text, label, columns, aliases) };
  };
  return buildShop(read, ["sales", "purchases", "supplierPayments"], true);
}

/** In an upload, DD/MM/YYYY and DD-MM-YYYY (day first, four-digit year) are read as Indian billing apps write them. */
function date(row: Row, at: string, indianDates = false): string {
  const value = row.get("date");
  const m = indianDates ? value.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/) : null;
  const iso = m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : value;
  if (!isIsoDate(iso)) {
    throw new Error(`${at}: date "${value}" is not a real date in ${indianDates ? "YYYY-MM-DD or DD/MM/YYYY" : "YYYY-MM-DD"} form`);
  }
  return iso;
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
