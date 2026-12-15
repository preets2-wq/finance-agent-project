import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseCsv } from "../src/csv.ts";
import { lastDayOfMonth, shortDate } from "../src/dates.ts";
import { rupees } from "../src/money.ts";
import { loadShop } from "../src/records.ts";

test("parseCsv: quotes, doubled quotes, CRLF, BOM and blank lines", () => {
  assert.deepEqual(parseCsv('﻿a,b\r\n"Shah, Sons","say ""hi"""\r\n\r\n1,2'), [["a", "b"], ["Shah, Sons", 'say "hi"'], ["1", "2"]]);
  assert.throws(() => parseCsv('a,"open'), /never closed/);
});

test("rupees: whole rupees with Indian grouping", () => {
  assert.equal(rupees(123456.4), "₹1,23,456");
  assert.equal(rupees(-5000), "-₹5,000");
  assert.equal(rupees(0), "₹0");
});

test("dates: month ends and short labels", () => {
  assert.equal(lastDayOfMonth("2027-02-10"), 28);
  assert.equal(lastDayOfMonth("2028-02-10"), 29);
  assert.equal(lastDayOfMonth("2027-12-31"), 31);
  assert.equal(shortDate("2027-01-04"), "4 Jan");
});

function shopFolder(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "cashsight-"));
  const all = {
    "sales.csv": "date,amount,mode\n2027-01-01,1000,cash\n",
    "customer_repayments.csv": "date,amount\n",
    "purchases.csv": "date,supplier,amount,mode\n",
    "supplier_payments.csv": "date,supplier,amount\n",
    "suppliers.csv": "supplier,credit_days\n",
    "fixed_expenses.csv": "name,amount,every,day\n",
    ...files,
  };
  for (const [name, text] of Object.entries(all)) writeFileSync(join(dir, name), text);
  return dir;
}

test("loadShop reads all six files and rounds paise away", () => {
  const shop = loadShop(shopFolder({
    "sales.csv": "date,amount,mode\n2027-01-01,\"1,000.60\",UPI\n",
    "suppliers.csv": "supplier,credit_days\nShah Traders,45\n",
    "fixed_expenses.csv": "name,amount,every,day\nRent,9000,monthly,5\nHome,500,weekly,sun\n",
  }));
  assert.deepEqual(shop.sales, [{ date: "2027-01-01", amount: 1001, mode: "upi" }]);
  assert.equal(shop.creditDays.get("Shah Traders"), 45);
  assert.deepEqual(shop.fixedExpenses.map((e) => e.day), [5, 0]);
});

test("loadShop names the file and row of a bad record", () => {
  assert.throws(() => loadShop(shopFolder({ "sales.csv": "date,amount,mode\n2027-02-30,100,cash\n" })), /sales\.csv row 2: date "2027-02-30"/);
  assert.throws(() => loadShop(shopFolder({ "sales.csv": "date,amount,mode\n2027-01-01,-5,cash\n" })), /amount "-5"/);
  assert.throws(() => loadShop(shopFolder({ "purchases.csv": "date,supplier,amount,mode\n2027-01-01,A,5,cheque\n" })), /mode "cheque" must be one of cash, credit/);
  assert.throws(() => loadShop(shopFolder({ "suppliers.csv": "supplier\nA\n" })), /missing column\(s\) credit_days/);
  assert.throws(() => loadShop(shopFolder({ "fixed_expenses.csv": "name,amount,every,day\nRent,9000,monthly,32\n" })), /day "32"/);
});

test("loadShop reads the optional real Cash Positions, negatives allowed", () => {
  assert.equal(loadShop(shopFolder({})).cashPositions.size, 0);
  const shop = loadShop(shopFolder({ "cash_positions.csv": "date,amount\n2027-01-01,-2500\n2027-01-02,4000.6\n" }));
  assert.deepEqual([...shop.cashPositions], [["2027-01-01", -2500], ["2027-01-02", 4001]]);
});
