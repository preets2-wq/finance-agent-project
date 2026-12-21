import assert from "node:assert/strict";
import { request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import { handleApi, newSession, type Session } from "../src/api.ts";
import { makeForecast, type Forecast } from "../src/forecast.ts";
import { loadShop } from "../src/records.ts";
import { replay } from "../src/replay.ts";
import { createAppServer } from "../src/server.ts";

const shopDir = () => join(import.meta.dirname, "..", "shops", "sample");
const SAMPLE = { cash: 45000, buffer: 5000, today: "2027-01-04" };

function api(session: Session, method: string, path: string, body: unknown = {}) {
  const r = handleApi(session, method, path, body);
  return { status: r.status, body: r.body as any };
}
function withSample(): Session {
  const session = newSession();
  assert.equal(api(session, "POST", "/api/shop/sample").status, 200);
  return session;
}

test("before a shop is loaded: health is fine, the shop is empty, forecasting is refused", () => {
  const session = newSession();
  assert.deepEqual(api(session, "GET", "/api/health").body, { ok: true });
  assert.deepEqual(api(session, "GET", "/api/shop").body, { loaded: false });
  const r = api(session, "POST", "/api/forecast", SAMPLE);
  assert.equal(r.status, 409);
  assert.match(r.body.error, /No shop is loaded/);
});

test("loading the sample shop describes it; the forecast equals the forecasting code's own answer", () => {
  const session = withSample();
  const shop = api(session, "GET", "/api/shop").body;
  assert.equal(shop.loaded, true);
  assert.equal(shop.sales.to, "2027-01-03");
  assert.equal(shop.hasRealCashPositions, false);

  const r = api(session, "POST", "/api/forecast", SAMPLE);
  assert.equal(r.status, 200);
  const direct = makeForecast(loadShop(shopDir()), { today: SAMPLE.today, openingCashPosition: SAMPLE.cash, safetyBuffer: SAMPLE.buffer });
  assert.deepEqual(r.body.forecast, direct);
  assert.deepEqual((r.body.forecast as Forecast).weeks.map((w) => w.shortfall), [null, null, "likely", "possible"]);
  assert.equal(r.body.forecastVsActual, null);
});

test("without a date, the forecast starts the day after the last recorded sale", () => {
  const r = api(withSample(), "POST", "/api/forecast", { cash: 45000, buffer: 5000 });
  assert.equal(r.body.forecast.madeOn, "2027-01-04");
});

test("Forecast vs Actual: a later forecast in the same session checks the earlier Range", () => {
  const session = withSample();
  api(session, "POST", "/api/forecast", SAMPLE);
  const day2 = (api(session, "POST", "/api/forecast", { ...SAMPLE, today: "2027-01-05" }).body);
  assert.equal(day2.forecastVsActual.madeOn, "2027-01-04");
  assert.equal(day2.forecastVsActual.actual, 45000);
  assert.ok(["within", "above", "below"].includes(day2.forecastVsActual.verdict));
  assert.equal(api(session, "GET", "/api/shop").body.forecastsThisSession, 2);
});

test("a Scenario returns the unchanged base forecast beside the changed one, and is not saved", () => {
  const session = withSample();
  const buy = { kind: "buy", amount: 30000, date: "2027-01-12", mode: "cash" }; // a credit purchase would fall due after the four weeks
  const r = api(session, "POST", "/api/scenario", { ...SAMPLE, scenario: buy });
  assert.equal(r.status, 200);
  const base = makeForecast(loadShop(shopDir()), { today: SAMPLE.today, openingCashPosition: SAMPLE.cash, safetyBuffer: SAMPLE.buffer });
  assert.deepEqual(r.body.base, base);
  assert.notDeepEqual(r.body.after.weeks.map((w: any) => w.closing.likely), base.weeks.map((w) => w.closing.likely));
  assert.equal(api(session, "GET", "/api/shop").body.forecastsThisSession, 0);

  const delay = api(session, "POST", "/api/scenario", { ...SAMPLE, scenario: { kind: "delay", supplier: "Shah Traders", days: 10 } });
  assert.equal(delay.status, 200);
  const unknown = api(session, "POST", "/api/scenario", { ...SAMPLE, scenario: { kind: "delay", supplier: "Nobody Ltd", days: 10 } });
  assert.equal(unknown.status, 422);
  assert.match(unknown.body.error, /No unpaid Supplier Dues/);
});

test("bad input is refused with a plain message, never guessed at", () => {
  const session = withSample();
  const refused = (body: unknown, message: RegExp, path = "/api/forecast") => {
    const r = api(session, "POST", path, body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.match(r.body.error, message);
  };
  refused({ buffer: 5000 }, /cash must be a number/);
  refused({ cash: "45000" }, /cash must be a number/);
  refused({ cash: 45000, buffer: -1 }, /buffer must be at least 0/);
  refused({ cash: 45000, today: "4 Jan 2027" }, /YYYY-MM-DD/);
  refused([], /JSON object/);
  refused({ ...SAMPLE, scenario: { kind: "buy", amount: 0, date: "2027-01-12", mode: "cash" } }, /amount must be at least 1/, "/api/scenario");
  refused({ ...SAMPLE, scenario: { kind: "buy", amount: 5, date: "2027-01-12", mode: "gift" } }, /cash" or "credit/, "/api/scenario");
  refused({ ...SAMPLE, scenario: { kind: "swap" } }, /buy" or "delay/, "/api/scenario");
  assert.equal(api(session, "POST", "/api/forecast", { cash: 45000, today: "2026-06-01" }).status, 422); // before any records: domain message
});

test("Replay needs real Cash Position readings; with them it equals the Replay code's own result", () => {
  const session = withSample();
  const none = api(session, "POST", "/api/replay", {});
  assert.equal(none.status, 422);
  assert.match(none.body.error, /no real Cash Position readings/);

  session.shop = loadShop("shops/patchy-records"); // made-up shop with readings
  const r = api(session, "POST", "/api/replay", {});
  assert.equal(r.status, 200);
  assert.equal(r.body.safetyBuffer, 5000);
  assert.deepEqual(r.body.result, replay(session.shop, 5000));
  assert.equal(r.body.verdicts.length, 6);
});

test("unknown routes are 404", () => {
  assert.equal(api(newSession(), "GET", "/api/nothing").status, 404);
  assert.equal(api(newSession(), "DELETE", "/api/shop").status, 404);
});

/** The real HTTP layer on a free port. */
async function withServer(run: (base: string, port: number) => Promise<void>) {
  const server: Server = createAppServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  try {
    await run(`http://127.0.0.1:${port}`, port);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

test("HTTP: JSON works end to end; other content types, bad JSON, huge bodies and foreign hosts are refused", async () => {
  await withServer(async (base, port) => {
    const get = await fetch(`${base}/api/health`);
    assert.equal(get.status, 200);
    assert.match(get.headers.get("content-type") ?? "", /application\/json/);
    assert.deepEqual(await get.json(), { ok: true });

    const post = (body: string, type = "application/json") => fetch(`${base}/api/shop/sample`, { method: "POST", headers: { "content-type": type }, body });
    assert.equal((await post("{}")).status, 200);
    assert.equal((await post("", "application/json")).status, 200); // an empty body counts as {}
    assert.equal((await post("{}", "text/plain")).status, 415);
    assert.equal((await post("{not json")).status, 400);
    assert.equal((await post(" ".repeat(5_000_001))).status, 413);

    const forecast = await fetch(`${base}/api/forecast`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(SAMPLE) });
    assert.equal(forecast.status, 200);
    assert.equal(((await forecast.json()) as any).forecast.weeks.length, 4);

    const status = await new Promise<number>((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port, path: "/api/health", headers: { host: "evil.example.com" } }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      req.on("error", reject);
      req.end();
    });
    assert.equal(status, 403);
  });
});

test("LAN opt-in: only the hosts handed to the server are added; anything else is still refused", async () => {
  const hostStatus = async (server: Server, host: string) => {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    try {
      return await new Promise<number>((resolve, reject) => {
        const req = request({ host: "127.0.0.1", port, path: "/api/health", headers: { host } }, (res) => { res.resume(); resolve(res.statusCode ?? 0); });
        req.on("error", reject);
        req.end();
      });
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  };
  assert.equal(await hostStatus(createAppServer(), "192.168.1.20:4000"), 403); // default: localhost only
  assert.equal(await hostStatus(createAppServer(newSession(), ["192.168.1.20"]), "192.168.1.20:4000"), 200);
  assert.equal(await hostStatus(createAppServer(newSession(), ["192.168.1.20"]), "evil.example.com"), 403);
  assert.equal(await hostStatus(createAppServer(newSession(), ["192.168.1.20"]), "localhost:4000"), 200);
});

test("the server serves the dashboard shell and only its own files", async () => {
  const server = createAppServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const home = await fetch(`${base}/`);
    assert.equal(home.status, 200);
    assert.match(home.headers.get("content-type") ?? "", /text\/html/);
    assert.match(await home.text(), /CashSight/);
    assert.equal((await fetch(`${base}/app.js`)).status, 200);
    assert.equal((await fetch(`${base}/style.css`)).status, 200);
    for (const page of ["overview", "upload", "forecast", "alerts", "scenarios", "actual"]) { // each dashboard page has its own address
      const r = await fetch(`${base}/${page}`);
      assert.equal(r.status, 200, page);
      assert.match(await r.text(), /app\.js/);
    }
    assert.equal((await fetch(`${base}/nothing-here`)).status, 404);
    assert.equal((await fetch(`${base}/package.json`)).status, 404);
    assert.equal((await fetch(`${base}/..%2fpackage.json`)).status, 404);
  } finally {
    server.close();
  }
});

// --- Explanations: Claude words the facts; the template is the fallback ---

import { handleApiAsync } from "../src/api.ts";
import type Anthropic from "@anthropic-ai/sdk";

const fakeClaude = (text: string, fail = false) =>
  ({ messages: { create: async () => { if (fail) throw new Error("not signed in"); return { stop_reason: "end_turn", content: [{ type: "text", text }] }; } } }) as unknown as Anthropic;
const explain = async (session: Session, body: object, client?: Anthropic) => {
  const r = await handleApiAsync(session, "POST", "/api/explain", body, client);
  return { status: r.status, body: r.body as any };
};

test("explain without ai: true uses the standard wording and never calls Claude", async () => {
  const r = await explain(withSample(), SAMPLE, fakeClaude("should not be used", true));
  assert.equal(r.status, 200);
  assert.equal(r.body.source, "template");
  assert.equal(r.body.note, undefined);
  assert.match(r.body.prompts.join(" "), /Week 3/);
});

test("explain with ai: true shows Claude's wording when every number is in the forecast", async () => {
  const session = withSample();
  const facts = await explain(session, SAMPLE); // template lines hold real figures to reuse
  const line = facts.body.prompts[0] as string;
  const r = await explain(session, { ...SAMPLE, ai: true }, fakeClaude(line));
  assert.equal(r.body.source, "claude");
  assert.deepEqual(r.body.prompts, [line]);
});

test("explain falls back to the standard wording, with a note, when Claude fails or invents a number", async () => {
  const session = withSample();
  const down = await explain(session, { ...SAMPLE, ai: true }, fakeClaude("", true));
  assert.equal(down.body.source, "template");
  assert.match(down.body.note, /not signed in/);
  const invented = await explain(session, { ...SAMPLE, ai: true }, fakeClaude("Week 3: about ₹99,999 short."));
  assert.equal(invented.body.source, "template");
  assert.match(invented.body.note, /numbers not in the forecast/);
});

test("explain needs a loaded shop and valid input, like the other routes", async () => {
  assert.equal((await explain(newSession(), SAMPLE)).status, 409);
  assert.equal((await explain(withSample(), { cash: "lots" })).status, 400);
});
