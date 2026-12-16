import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { crc32, deflateRawSync } from "node:zlib";
import { join } from "node:path";
import { test } from "node:test";
import { handleApi, newSession } from "../src/api.ts";
import { loadShop } from "../src/records.ts";
import { workbookToCsv } from "../src/xlsx.ts";

// A tiny zip writer, so the tests can build workbooks without any library.
function zip(files: Record<string, string>, deflate = false): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text);
    const data = deflate ? deflateRawSync(raw) : raw;
    const n = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(deflate ? 8 : 0, 8);
    local.writeUInt32LE(crc32(raw), 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(n.length, 26);
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(20, 6); head.writeUInt16LE(deflate ? 8 : 0, 10);
    head.writeUInt32LE(crc32(raw), 16); head.writeUInt32LE(data.length, 20); head.writeUInt32LE(raw.length, 24); head.writeUInt16LE(n.length, 28); head.writeUInt32LE(offset, 42);
    parts.push(local, n, data);
    central.push(head, n);
    offset += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length / 2, 8); end.writeUInt16LE(central.length / 2, 10);
  end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, dir, end]);
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
const colName = (i: number) => String.fromCharCode(65 + i);

/** sheets: name -> rows; a number is a numeric cell, a string an inline-string cell. */
function workbook(sheets: Record<string, (string | number)[][]>, opts: { deflate?: boolean; shared?: boolean; date1904?: boolean } = {}): Buffer {
  const names = Object.keys(sheets);
  const strings: string[] = [];
  const sheetXml = (rows: (string | number)[][]) =>
    `<worksheet><sheetData>${rows.map((r, y) => `<row r="${y + 1}">${r.map((v, x) => {
      const ref = `${colName(x)}${y + 1}`;
      if (typeof v === "number") return `<c r="${ref}"><v>${v}</v></c>`;
      if (opts.shared) { strings.push(v); return `<c r="${ref}" t="s"><v>${strings.length - 1}</v></c>`; }
      return `<c r="${ref}" t="inlineStr"><is><t>${esc(v)}</t></is></c>`;
    }).join("")}</row>`).join("")}</sheetData></worksheet>`;
  const files: Record<string, string> = {
    "xl/workbook.xml": `<workbook><workbookPr${opts.date1904 ? ' date1904="1"' : ""}/><sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships>${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="x" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}</Relationships>`,
  };
  names.forEach((n, i) => (files[`xl/worksheets/sheet${i + 1}.xml`] = sheetXml(sheets[n])));
  if (opts.shared) files["xl/sharedStrings.xml"] = `<sst>${strings.map((s) => `<si><t>${esc(s)}</t></si>`).join("")}</sst>`;
  return zip(files, opts.deflate);
}

const b64 = (b: Buffer) => b.toString("base64");
const upload = (body: object) => { const r = handleApi(newSession(), "POST", "/api/shop/upload", body); return { status: r.status, body: r.body as any }; };
const serial = (iso: string) => Date.parse(iso) / 86_400_000 + 25569;

const SALES = [["Bill Date", "Total Amount", "Payment Mode"], [serial("2027-01-01"), 1200, "UPI"], [serial("2027-01-02"), 800.5, "Cash"]];
const PURCHASES = [["date", "supplier", "amount", "mode"], ["2027-01-01", "Shah & Sons", 500, "cash"]];
const PAYMENTS = [["date", "supplier", "amount"], ["2027-01-02", "Shah & Sons", 500]];

test("sheets become CSV; date serials become ISO dates; & and quotes survive", () => {
  const sheets = workbookToCsv(workbook({ Sales: SALES, Purchases: [["date", "supplier", "amount", "mode"], ["2027-01-01", 'A, "B"', 5, "cash"]] }));
  assert.equal(sheets.get("Sales"), "Bill Date,Total Amount,Payment Mode\n2027-01-01,1200,UPI\n2027-01-02,800.5,Cash");
  assert.match(sheets.get("Purchases")!, /"A, ""B"""/);
});

test("shared strings, deflate compression and the 1904 date system are read", () => {
  const a = workbookToCsv(workbook({ Sales: SALES }, { shared: true, deflate: true })).get("Sales");
  assert.match(a!, /^Bill Date,Total Amount,Payment Mode\n2027-01-01,1200,UPI/);
  const b = workbookToCsv(workbook({ Sales: [["date"], [serial("2027-01-01") - 1462]] }, { date1904: true })).get("Sales");
  assert.equal(b, "date\n2027-01-01");
});

test("an Excel upload builds the same shop as the sample folder", () => {
  const dir = join(import.meta.dirname, "..", "shops", "sample");
  const table = (f: string) => readFileSync(join(dir, f), "utf8").trim().split("\n").map((l) => l.split(",").map((v) => (v !== "" && !Number.isNaN(Number(v)) ? Number(v) : v)));
  const wb = workbook({
    Sales: table("sales.csv"), Purchases: table("purchases.csv"), "Supplier Payments": table("supplier_payments.csv"),
    "Customer Repayments": table("customer_repayments.csv"), Suppliers: table("suppliers.csv"), "Fixed Expenses": table("fixed_expenses.csv"),
  }, { shared: true, deflate: true });
  const session = newSession();
  const r = handleApi(session, "POST", "/api/shop/upload", { workbook: b64(wb) }) as any;
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(session.shop, loadShop(dir));
});

test("an upload accepts Excel with billing-app headers; unrelated sheets are reported, not used", () => {
  const r = upload({ workbook: b64(workbook({ Sales: SALES, Purchases: PURCHASES, "Supplier payments": PAYMENTS, Notes: [["hello"]] })) });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.sales.from, "2027-01-01");
  assert.deepEqual(r.body.ignoredSheets, ["Notes"]);
});

test("problems in a workbook name the sheet as a file; non-Excel and damaged files are refused", () => {
  const noPurchases = upload({ workbook: b64(workbook({ Sales: SALES, "Supplier payments": PAYMENTS })) });
  assert.match(noPurchases.body.error, /Missing file: purchases file/);
  const badDate = upload({ workbook: b64(workbook({ Sales: [["date", "amount", "mode"], ["31/02/2027", 5, "cash"]], Purchases: PURCHASES, "Supplier payments": PAYMENTS })) });
  assert.match(badDate.body.error, /sales file row 2: date "31\/02\/2027"/);
  assert.match(upload({ workbook: b64(Buffer.from("just some text")) }).body.error, /not an Excel/);
  const cut = workbook({ Sales: SALES });
  assert.equal(upload({ workbook: b64(cut.subarray(0, cut.length - 30)) }).status, 400);
  assert.match(upload({ workbook: 5 }).body.error, /base64/);
});

test("the same file sent as CSV and as a sheet is refused; a decompression bomb is refused", () => {
  const twice = upload({ files: { sales: "date,amount,mode\n" }, workbook: b64(workbook({ Sales: SALES, Purchases: PURCHASES, "Supplier payments": PAYMENTS })) });
  assert.match(twice.body.error, /sent twice/);
  const bomb = zip({ "xl/workbook.xml": "<workbook><sheets/></workbook>".padEnd(30_000_000, " ") }, true);
  assert.ok(bomb.length < 100_000);
  const r = upload({ workbook: b64(bomb) });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /damaged or too large/);
});
