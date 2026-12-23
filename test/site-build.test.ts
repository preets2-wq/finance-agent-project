import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { deflateRawSync, inflateRawSync as nodeInflate } from "node:zlib";
import { handleApi, newSession } from "../src/api.ts";
import { buildSite } from "../scripts/build-site.ts";
import { inflateRawSync } from "../landing/engine/shims/zlib.js";
import { BufferLike } from "../landing/engine/shims/bytes.js";

const ROOT = join(import.meta.dirname, "..");
const WORKBOOK = join(ROOT, "Shree Ganesh Kirana Store.xlsx");

describe("browser build of the dashboard (landing/)", () => {
  it("is up to date: every generated file matches src/ and web/ (run: node scripts/build-site.ts)", () => {
    for (const [path, text] of buildSite()) {
      const onDisk = readFileSync(join(ROOT, "landing", path), "utf8").replace(/\r\n/g, "\n");
      assert.equal(onDisk, text, `landing/${path} is out of date`);
    }
    assert.deepEqual(readFileSync(join(ROOT, "landing", "engine", "shree-ganesh-kirana-store.xlsx")), readFileSync(WORKBOOK));
  });

  it("the browser's inflate gives the same bytes as Node's, for stored, fixed and dynamic blocks", () => {
    const text = Buffer.from(Array.from({ length: 4000 }, (_, i) => `row ${i % 37},${(i * 7919) % 1000},cash\n`).join(""));
    const noise = Buffer.from(Array.from({ length: 3000 }, (_, i) => (i * 2654435761) % 251));
    for (const data of [Buffer.alloc(0), Buffer.from("a"), Buffer.from("hello hello hello hello"), text, noise]) {
      for (const level of [0, 1, 6, 9]) {
        const packed = deflateRawSync(data, { level });
        assert.deepEqual(Buffer.from(inflateRawSync(packed)), nodeInflate(packed), `level ${level}, ${data.length} bytes`);
      }
    }
  });

  it("refuses damaged data and output over the limit", () => {
    assert.throws(() => inflateRawSync(Buffer.from([0xff, 0xff, 0xff])));
    assert.throws(() => inflateRawSync(deflateRawSync(Buffer.alloc(100_000)), { maxOutputLength: 1000 }), /too large/);
  });

  it("gives the same forecast as the server code, from the same Excel workbook", async () => {
    const lib = await import("../landing/engine/lib/api.js");
    const workbook = readFileSync(WORKBOOK).toString("base64");
    const ask = (api: { handleApi: typeof handleApi; newSession: typeof newSession }, body: unknown) => {
      const session = api.newSession();
      assert.equal(api.handleApi(session, "POST", "/api/shop/upload", { name: "Shree Ganesh Kirana Store", workbook }).status, 200);
      return api.handleApi(session, "POST", "/api/forecast", body).body;
    };
    for (const cash of [20000, 45000, 90000]) {
      const body = { cash, buffer: 8000 };
      assert.deepEqual(JSON.parse(JSON.stringify(ask(lib, body))), JSON.parse(JSON.stringify(ask({ handleApi, newSession }, body))), `cash ${cash}`);
    }
  });

  it("reads the workbook from base64 text the way the browser does (no Node Buffer)", async () => {
    const { workbookToCsv } = await import("../landing/engine/lib/xlsx.js");
    const sheets = workbookToCsv(BufferLike.from(readFileSync(WORKBOOK).toString("base64"), "base64"));
    assert.deepEqual([...sheets.keys()], ["Sales", "Purchases", "Supplier Payments", "Suppliers", "Customer Repayments", "Fixed Expenses"]);
    assert.equal(sheets.get("Sales")!.split("\n").length, 253);
  });
});
