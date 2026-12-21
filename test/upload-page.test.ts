import assert from "node:assert/strict";
import { test } from "node:test";
import { describeUploadError, guessRecordType, readiness, countRows, formatBytes, isWorkbook, isCsvName, RECORD_TYPES, REQUIRED_KEYS } from "../web/records.js";
import { FILE_LABELS } from "../src/records.ts";
import { handleApi, newSession } from "../src/api.ts";

test("the upload page lists exactly the record types the upload API accepts, with the server's own names for them", () => {
  assert.deepEqual(RECORD_TYPES.map((t: { key: string }) => t.key).sort(), Object.keys(FILE_LABELS).sort());
  for (const t of RECORD_TYPES as { key: keyof typeof FILE_LABELS; label: string }[]) assert.equal(t.label, FILE_LABELS[t.key], t.key);
  assert.deepEqual([...REQUIRED_KEYS].sort(), ["purchases", "sales", "supplierPayments"]);
});

test("files are matched to a record type by name, and unclear names are left for the user", () => {
  const cases: [string, string | null][] = [
    ["sales.csv", "sales"], ["Sales_Jan_2027.csv", "sales"], ["purchases.csv", "purchases"], ["Purchase Register (2).csv", "purchases"],
    ["supplier_payments.csv", "supplierPayments"], ["Supplier Payments.CSV", "supplierPayments"], ["suppliers.csv", "suppliers"],
    ["customer_repayments.csv", "customerRepayments"], ["fixed_expenses.csv", "fixedExpenses"], ["cash_positions.csv", "cashPositions"],
    ["export (3).csv", null], ["data.csv", null],
  ];
  for (const [name, key] of cases) assert.equal(guessRecordType(name), key, name);
});

test("three required files, or a workbook, are enough to upload", () => {
  assert.deepEqual(readiness([], false), { ready: false, missing: ["Sales", "Purchases", "Supplier payments"] });
  assert.deepEqual(readiness(["sales", "purchases"], false).missing, ["Supplier payments"]);
  assert.equal(readiness(["sales", "purchases", "supplierPayments"], false).ready, true);
  assert.equal(readiness([], true).ready, true);
});

test("small helpers: file kinds, sizes and row counts", () => {
  assert.equal(isWorkbook("Shop.XLSX"), true);
  assert.equal(isWorkbook("shop.csv"), false);
  assert.equal(isCsvName("a.csv"), true);
  assert.equal(isCsvName("a.pdf"), false);
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(2048), "2.0 KB");
  assert.equal(countRows("date,amount\n2027-01-01,5\n2027-01-02,6\n"), 2);
  assert.equal(countRows(""), 0);
  assert.equal(countRows("date,amount\r\n\r\n"), 0);
});

// The wording is checked against the messages the real server sends, so a change to either side is caught.
const MINIMAL = { sales: "date,amount,mode\n2027-01-01,1000,cash\n", purchases: "date,supplier,amount,mode\n2027-01-01,A,500,credit\n", supplierPayments: "date,supplier,amount\n2027-01-02,A,100\n" };
const serverError = (files: object) => (handleApi(newSession(), "POST", "/api/shop/upload", { files }).body as { error: string }).error;

test("a bad row is traced to its file and row, with a fix for dates, amounts and values", () => {
  const date = describeUploadError(serverError({ ...MINIMAL, sales: "date,amount,mode\n2027-01-01,1000,cash\n31/02/2027,5,cash\n" }));
  assert.equal(date.key, "sales");
  assert.match(date.title, /Row 3 of your sales/);
  assert.match(date.fix, /YYYY-MM-DD/);
  assert.match(date.detail, /31\/02\/2027/);
  const amount = describeUploadError(serverError({ ...MINIMAL, purchases: "date,supplier,amount,mode\n2027-01-01,A,lots,credit\n" }));
  assert.equal(amount.key, "purchases");
  assert.match(amount.fix, /plain numbers/);
  const mode = describeUploadError(serverError({ ...MINIMAL, sales: "date,amount,mode\n2027-01-01,1000,cheque\n" }));
  assert.match(mode.fix, /one of the values/);
});

test("a missing column, a missing file and an Excel file sent as CSV each get their own explanation", () => {
  const column = describeUploadError(serverError({ ...MINIMAL, sales: "date,mode\n2027-01-01,cash\n" }));
  assert.equal(column.key, "sales");
  assert.match(column.title, /missing a column/);
  assert.match(column.fix, /date, amount, mode/);
  const missing = describeUploadError(serverError({ sales: MINIMAL.sales, supplierPayments: MINIMAL.supplierPayments }));
  assert.equal(missing.key, "purchases");
  assert.match(missing.title, /^Add your purchases/);
  const excel = describeUploadError(serverError({ ...MINIMAL, sales: "PK\u0003\u0004binary" }));
  assert.equal(excel.key, "sales");
  assert.match(excel.title, /Excel file/);
});

test("unknown errors still come out readable and keep the server's words", () => {
  const e = describeUploadError("That request is too large.");
  assert.match(e.title, /too big/);
  assert.equal(e.detail, "That request is too large.");
  const other = describeUploadError("something odd");
  assert.equal(other.detail, "something odd");
  assert.equal(other.key, null);
});
