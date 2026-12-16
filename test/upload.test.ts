import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { handleApi, newSession, type Session } from "../src/api.ts";
import { loadShop, parseShop, type FileKey } from "../src/records.ts";

const dir = join(import.meta.dirname, "..", "shops", "sample");
const read = (f: string) => readFileSync(join(dir, f), "utf8");
const SAMPLE_FILES: Partial<Record<FileKey, string>> = {
  sales: read("sales.csv"),
  customerRepayments: read("customer_repayments.csv"),
  purchases: read("purchases.csv"),
  supplierPayments: read("supplier_payments.csv"),
  suppliers: read("suppliers.csv"),
  fixedExpenses: read("fixed_expenses.csv"),
};
const MINIMAL = {
  sales: "date,amount,mode\n2027-01-01,1000,cash\n2027-01-02,2000,upi\n",
  purchases: "date,supplier,amount,mode\n2027-01-01,Acme,500,cash\n",
  supplierPayments: "date,supplier,amount\n2027-01-02,Acme,500\n",
};

function api(session: Session, path: string, body: unknown = {}) {
  const r = handleApi(session, "POST", path, body);
  return { status: r.status, body: r.body as any };
}
const upload = (files: object, extra: object = {}, session = newSession()) => ({ session, ...api(session, "/api/shop/upload", { files, ...extra }) });

test("an upload of the sample files builds exactly the shop the folder loader builds", () => {
  assert.deepEqual(parseShop(SAMPLE_FILES), loadShop(dir));
});

test("the forecast of an uploaded shop equals the forecast of the same shop loaded from its folder", () => {
  const body = { cash: 45000, buffer: 5000, today: "2027-01-04" };
  const up = upload(SAMPLE_FILES);
  assert.equal(up.status, 200);
  const folder = newSession();
  api(folder, "/api/shop/sample");
  assert.deepEqual(api(up.session, "/api/forecast", body).body.forecast, api(folder, "/api/forecast", body).body.forecast);
});

test("three files are enough; what was assumed is reported", () => {
  const r = upload(MINIMAL, { name: "Corner store" });
  assert.equal(r.status, 200);
  assert.equal(r.body.name, "Corner store");
  assert.equal(r.body.sales.rows, 2);
  assert.equal(r.body.defaults.length, 4);
  assert.match(r.body.defaults.join(" "), /30 Credit Days/);
  assert.match(r.body.defaults.join(" "), /rent, wages and loan payments are not in the forecast/);
  assert.match(r.body.defaults.join(" "), /Replay is unavailable/);
});

test("billing-app headers, DD/MM/YYYY dates and ₹ amounts are accepted in an upload", () => {
  const r = upload({
    ...MINIMAL,
    sales: "Bill Date,Total Amount,Payment Mode\n04/01/2027,\"₹1,200\",UPI\n05-01-2027,800,Cash\n",
    purchases: "Date,Party Name,Amount,Mode\n04/01/2027,Acme,500,cash\n",
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.sales.from, "2027-01-04");
  assert.equal(r.body.sales.to, "2027-01-05");
});

test("problems name the file, the row and what is wrong", () => {
  const badDate = upload({ ...MINIMAL, sales: "date,amount,mode\n2027-01-01,1000,cash\n31/02/2027,5,cash\n" });
  assert.equal(badDate.status, 400);
  assert.match(badDate.body.error, /sales file row 3: date "31\/02\/2027"/);

  const noColumn = upload({ ...MINIMAL, sales: "date,mode\n2027-01-01,cash\n" });
  assert.match(noColumn.body.error, /sales file: missing column\(s\).*amount/);

  const missing = upload({ sales: MINIMAL.sales, supplierPayments: MINIMAL.supplierPayments });
  assert.equal(missing.status, 400);
  assert.match(missing.body.error, /Missing file: purchases file/);

  const badMode = upload({ ...MINIMAL, sales: "date,amount,mode\n2027-01-01,1000,cheque\n" });
  assert.match(badMode.body.error, /sales file row 2/);
});

test("a failed upload leaves the previous shop alone", () => {
  const session = upload(MINIMAL).session;
  assert.equal(upload({ sales: "nope" }, {}, session).status, 400);
  assert.equal(handleApi(session, "GET", "/api/shop", {}).body && (handleApi(session, "GET", "/api/shop", {}).body as any).sales.rows, 2);
});

test("Excel and binary files, unknown file names and non-text values are refused", () => {
  const excel = upload({ ...MINIMAL, sales: "PK\u0003\u0004binary" });
  assert.equal(excel.status, 400);
  assert.match(excel.body.error, /Excel or other binary/);
  assert.equal(upload({ ...MINIMAL, sales: "date,amount,mode\n\0" }).status, 400);
  assert.match(upload({ ...MINIMAL, secrets: "x" }).body.error, /Unknown file "secrets"/);
  assert.match(upload({ ...MINIMAL, sales: 5 }).body.error, /must be the CSV text/);
  assert.equal(api(newSession(), "/api/shop/upload", { files: "x" }).status, 400);
});

test("fixed expenses typed into a form are accepted and checked like the file", () => {
  const ok = upload(MINIMAL, { fixedExpenses: [{ name: 'Rent, "main" shop', amount: 25000, every: "monthly", day: 5 }, { name: "Helper", amount: 800, every: "weekly", day: 6 }] });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.fixedExpenses, 2);
  assert.equal(ok.body.defaults.some((d: string) => /fixed expenses/.test(d)), false);

  assert.equal(upload(MINIMAL, { fixedExpenses: [{ name: "Rent", amount: 1, every: "yearly", day: 1 }] }).status, 400);
  assert.match(upload(MINIMAL, { fixedExpenses: [{ name: "Rent", every: "monthly", day: 1 }] }).body.error, /fixedExpenses\[0\]\.amount is missing/);
  assert.match(upload({ ...MINIMAL, fixedExpenses: SAMPLE_FILES.fixedExpenses }, { fixedExpenses: [] }).body.error, /either as a file or as a list/);
});

test("clearing discards the shop; a new upload resets the forecast history", () => {
  const { session } = upload(SAMPLE_FILES);
  const body = { cash: 45000, today: "2027-01-04" };
  assert.equal(api(session, "/api/forecast", body).status, 200);
  assert.equal((handleApi(session, "GET", "/api/shop", {}).body as any).forecastsThisSession, 1);

  assert.equal(upload(SAMPLE_FILES, {}, session).body.forecastsThisSession, 0);

  assert.deepEqual(api(session, "/api/shop/clear").body, { loaded: false });
  assert.equal(api(session, "/api/forecast", body).status, 409);
});
