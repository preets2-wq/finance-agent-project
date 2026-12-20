import assert from "node:assert/strict";
import { request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { LoginLimiter, SessionStore } from "../src/access.ts";
import { newSession } from "../src/api.ts";
import { createAppServer } from "../src/server.ts";

const PASSWORD = "correct-horse-battery";

async function withPublicServer(run: (base: string, port: number) => Promise<void>, store = new SessionStore(), limiter = new LoginLimiter(), hosts: string[] = []) {
  const server: Server = createAppServer(newSession(), hosts, { password: PASSWORD, store, limiter });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  try {
    await run(`http://127.0.0.1:${port}`, port);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

const login = (base: string, password = PASSWORD, headers: Record<string, string> = {}) =>
  fetch(`${base}/login`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", ...headers }, body: new URLSearchParams({ password }) });
const cookieOf = (res: Response) => (res.headers.get("set-cookie") ?? "").split(";")[0];
const api = (base: string, cookie: string, method: string, path: string, body?: object) =>
  fetch(`${base}${path}`, { method, headers: { cookie, "content-type": "application/json" }, body: method === "POST" ? JSON.stringify(body ?? {}) : undefined });

test("public site: nothing but the login page and the health check is reachable without logging in", async () => {
  await withPublicServer(async (base) => {
    const home = await fetch(`${base}/`, { redirect: "manual" });
    assert.equal(home.status, 302);
    assert.equal(home.headers.get("location"), "/login");
    assert.equal((await fetch(`${base}/api/shop`)).status, 401);
    const forecast = await fetch(`${base}/forecast`, { redirect: "manual" }); // the other dashboard pages need a login too
    assert.equal(forecast.status, 302);
    assert.equal(forecast.headers.get("location"), "/login");
    assert.equal((await fetch(`${base}/app.js`, { redirect: "manual" })).status, 302);
    assert.equal((await fetch(`${base}/healthz`)).status, 200);
    const css = await fetch(`${base}/style.css`);
    assert.equal(css.status, 200); // the login page needs its look
    assert.match(css.headers.get("content-type") ?? "", /text\/css/);
    const page = await fetch(`${base}/login`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /kept in memory only/);
  });
});

test("public site: a wrong code is refused; the right one sets an HttpOnly, SameSite=Strict cookie and opens the dashboard", async () => {
  await withPublicServer(async (base) => {
    assert.equal((await login(base, "wrong")).status, 401);
    const ok = await login(base);
    assert.equal(ok.status, 302);
    const setCookie = ok.headers.get("set-cookie") ?? "";
    assert.match(setCookie, /HttpOnly/);
    assert.match(setCookie, /SameSite=Strict/);
    assert.doesNotMatch(setCookie, /Secure/); // plain http on localhost
    const cookie = cookieOf(ok);
    assert.equal((await api(base, cookie, "GET", "/")).status, 200);
    assert.equal(((await (await api(base, cookie, "GET", "/api/mode")).json()) as any).public, true);
  });
});

test("public site: behind https the cookie is Secure, and every response carries the security headers", async () => {
  await withPublicServer(async (base) => {
    const ok = await login(base, PASSWORD, { "x-forwarded-proto": "https" });
    assert.match(ok.headers.get("set-cookie") ?? "", /Secure/);
    assert.match(ok.headers.get("strict-transport-security") ?? "", /max-age/);
    const page = await fetch(`${base}/login`);
    assert.equal(page.headers.get("x-content-type-options"), "nosniff");
    assert.equal(page.headers.get("x-frame-options"), "DENY");
    assert.match(page.headers.get("content-security-policy") ?? "", /default-src 'self'/);
  });
});

test("public site: every visitor gets their own shop, and logging out deletes it", async () => {
  await withPublicServer(async (base) => {
    const a = cookieOf(await login(base));
    const b = cookieOf(await login(base));
    assert.notEqual(a, b);
    assert.equal(((await (await api(base, a, "POST", "/api/shop/sample")).json()) as any).loaded, true);
    assert.equal(((await (await api(base, a, "GET", "/api/shop")).json()) as any).loaded, true);
    assert.equal(((await (await api(base, b, "GET", "/api/shop")).json()) as any).loaded, false); // B cannot see A's shop
    const out = await fetch(`${base}/logout`, { method: "POST", redirect: "manual", headers: { cookie: a } });
    assert.equal(out.status, 302);
    assert.match(out.headers.get("set-cookie") ?? "", /Max-Age=0/);
    assert.equal((await api(base, a, "GET", "/api/shop")).status, 401); // the old cookie no longer works
  });
});

test("public site: a visitor's shop is dropped after 30 minutes without use, and using the site keeps it alive", async () => {
  let t = 0;
  const store = new SessionStore(30 * 60_000, 25, () => t);
  await withPublicServer(async (base) => {
    const cookie = cookieOf(await login(base));
    await api(base, cookie, "POST", "/api/shop/sample");
    t = 20 * 60_000;
    assert.equal(((await (await api(base, cookie, "GET", "/api/shop")).json()) as any).loaded, true); // used at 20 min: still alive
    t = 45 * 60_000;
    assert.equal(((await (await api(base, cookie, "GET", "/api/shop")).json()) as any).loaded, true); // 25 min since last use
    t = 80 * 60_000;
    assert.equal((await api(base, cookie, "GET", "/api/shop")).status, 401); // 35 min idle: gone
  }, store);
});

test("public site: after 10 wrong codes logins are refused even with the right code, until the window passes", async () => {
  let t = 0;
  const limiter = new LoginLimiter(10, 10 * 60_000, () => t);
  await withPublicServer(async (base) => {
    for (let i = 0; i < 10; i++) assert.equal((await login(base, "nope")).status, 401);
    assert.equal((await login(base)).status, 429);
    t = 11 * 60_000;
    assert.equal((await login(base)).status, 302);
  }, new SessionStore(), limiter);
});

test("public site: when it is full, new logins are told to wait; a finished visit frees a place", async () => {
  await withPublicServer(async (base) => {
    const first = cookieOf(await login(base));
    assert.equal((await login(base)).status, 503);
    await fetch(`${base}/logout`, { method: "POST", redirect: "manual", headers: { cookie: first } });
    assert.equal((await login(base)).status, 302);
  }, new SessionStore(30 * 60_000, 1));
});

test("public site: answers only to its own host names; any other Host is refused", async () => {
  const statusFor = (port: number, host: string, path = "/healthz") =>
    new Promise<number>((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port, path, headers: { host } }, (res) => { res.resume(); resolve(res.statusCode ?? 0); });
      req.on("error", reject);
      req.end();
    });
  await withPublicServer(async (_base, port) => {
    assert.equal(await statusFor(port, "cashsight.onrender.com"), 200);
    assert.equal(await statusFor(port, "evil.example.com", "/login"), 403); // only /healthz is exempt (see the next test)
  }, new SessionStore(), new LoginLimiter(), ["cashsight.onrender.com"]);
});

test("the local server is unchanged: no login, and the same Session for every request", async () => {
  const server = createAppServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    assert.equal((await fetch(`${base}/`)).status, 200);
    assert.equal(((await (await fetch(`${base}/api/mode`)).json()) as any).public, false);
    assert.equal((await fetch(`${base}/login`)).status, 404);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("public site: the chat route needs a login, and the assistant shows as switched on only once an API key is set", async () => {
  const saved = process.env.ANTHROPIC_API_KEY;
  try {
    delete process.env.ANTHROPIC_API_KEY;
    await withPublicServer(async (base) => {
      const post = () => fetch(`${base}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ messages: [{ role: "user", content: "hi" }] }) });
      assert.equal((await post()).status, 401); // not logged in: no assistant messages, no spend
      const cookie = cookieOf(await login(base));
      assert.equal(((await (await api(base, cookie, "GET", "/api/mode")).json()) as any).chat, false); // no key: button shows as off
      process.env.ANTHROPIC_API_KEY = "sk-test-not-real";
      assert.equal(((await (await api(base, cookie, "GET", "/api/mode")).json()) as any).chat, true);
    });
  } finally {
    if (saved === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = saved;
  }
});

test("local server: with no key or sign-in the assistant answers 503 'not switched on', never a crash", async () => {
  const saved = [process.env.ANTHROPIC_API_KEY, process.env.ANTHROPIC_AUTH_TOKEN];
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_AUTH_TOKEN;
  const server = createAppServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const res = await fetch(`${base}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ messages: [{ role: "user", content: "hi" }] }) });
    assert.ok([503, 502].includes(res.status), `status ${res.status}`);
    const body = (await res.json()) as any;
    assert.equal(typeof body.error, "string");
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    if (saved[0] !== undefined) process.env.ANTHROPIC_API_KEY = saved[0];
    if (saved[1] !== undefined) process.env.ANTHROPIC_AUTH_TOKEN = saved[1];
  }
});

test("public site: the health check answers on any address, but nothing else does", async () => {
  await withPublicServer(async (_base, port) => {
    const get = (path: string, host: string) => new Promise<number>((resolve, reject) => {
      request({ host: "127.0.0.1", port, path, headers: { host } }, (res) => { res.resume(); resolve(res.statusCode ?? 0); }).on("error", reject).end();
    });
    assert.equal(await get("/healthz", "10.20.30.40:10000"), 200); // Render calls the service by its private address
    assert.equal(await get("/login", "10.20.30.40:10000"), 403); // every other page still refuses an unknown address
    assert.equal(await get("/api/shop", "evil.example"), 403);
  });
});
