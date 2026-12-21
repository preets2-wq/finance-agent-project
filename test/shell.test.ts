import { test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import { NAV, pageIdFor, rupees, range, isDemoShop, shortDate, periodLabel } from "../web/shell.js";
import { createAppServer } from "../src/server.ts";

test("the menu has the six sections in order, each with its own page address", () => {
  assert.deepEqual(NAV.map((p: { id: string }) => p.id), ["overview", "forecast", "upload", "alerts", "scenarios", "actual"]);
  assert.deepEqual(NAV.map((p: { label: string }) => p.label), ["Overview", "Cash Flow Forecast", "Data Upload", "Shortfall Alerts", "Scenarios", "Forecast vs Actual"]);
});

test("a web address names its page; the bare address and unknown ones open the Overview", () => {
  for (const id of ["overview", "forecast", "upload", "alerts", "scenarios", "actual"]) assert.equal(pageIdFor(`/${id}`), id);
  assert.equal(pageIdFor("/forecast/"), "forecast");
  assert.equal(pageIdFor("/"), "overview");
  assert.equal(pageIdFor("/nothing"), "overview");
  assert.equal(pageIdFor(undefined), "overview");
});

test("rupees and ranges are written the Indian way and keep the sign", () => {
  assert.equal(rupees(1234567), "₹12,34,567");
  assert.equal(rupees(-5000), "-₹5,000");
  assert.equal(range({ low: -1000, likely: 2000, high: 30000 }), "-₹1,000 / ₹2,000 / ₹30,000");
});

test("only the built-in made-up shop is flagged as demo data", () => {
  assert.equal(isDemoShop({ loaded: true, name: "Sample shop (made-up data)" }), true);
  assert.equal(isDemoShop({ loaded: true, name: "Uploaded shop" }), false);
  assert.equal(isDemoShop({ loaded: true, name: "Ramesh Kirana" }), false);
  assert.equal(isDemoShop({ loaded: false }), false);
  assert.equal(isDemoShop(undefined), false);
});

test("dates and the Forecast window read as words, and are empty before a Forecast", () => {
  assert.equal(shortDate("2027-01-04"), "4 Jan 2027");
  assert.equal(shortDate("not a date"), "not a date");
  assert.equal(periodLabel(undefined), null);
  assert.equal(periodLabel({ weeks: [] }), null);
  assert.equal(periodLabel({ weeks: [{ start: "2027-01-04", end: "2027-01-10" }, { start: "2027-01-25", end: "2027-01-31" }] }), "4 Jan 2027 to 31 Jan 2027");
});

test("every address in the menu serves the shell, and the shell's script and helper module are served", async () => {
  const server = createAppServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    for (const p of NAV as { id: string }[]) {
      const r = await fetch(`${base}/${p.id}`);
      assert.equal(r.status, 200, p.id);
      const html = await r.text();
      assert.match(html, /id="nav"/);
      assert.match(html, /app\.js/);
    }
    for (const file of ["summary.js", "charts.js", "records.js", "compare.js", "favicon.svg"]) assert.equal((await fetch(`${base}/${file}`)).status, 200, file);
    const helper = await fetch(`${base}/shell.js`);
    assert.equal(helper.status, 200);
    assert.match(helper.headers.get("content-type") ?? "", /javascript/);
    assert.equal(await helper.text(), readFileSync(new URL("../web/shell.js", import.meta.url), "utf8"));
  } finally {
    server.close();
  }
});

test("the page script uses no page address that the menu does not list", () => {
  const app = readFileSync(new URL("../web/app.js", import.meta.url), "utf8");
  const ids = new Set((NAV as { id: string }[]).map((p) => p.id));
  for (const m of app.matchAll(/href: "\/([a-z]+)"/g)) assert.ok(ids.has(m[1]!), `link to /${m[1]} has no page`);
});
