#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { handleApiAsync, newSession, type Session } from "./api.ts";
import { clearedCookie, LoginLimiter, passwordMatches, readCookie, SESSION_COOKIE, sessionCookie, SessionStore } from "./access.ts";

const MAX_BODY_BYTES = 5_000_000; // room for the CSV uploads of the next stage

class BodyError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** The dashboard's own files (each page address serves the same shell, which draws the page named in the address), served from a fixed list so a request can never choose which file is read. */
const WEB_DIR = join(import.meta.dirname, "..", "web");
const PAGES: Record<string, { file: string; type: string }> = {
  "/": { file: "index.html", type: "text/html; charset=utf-8" },
  "/overview": { file: "index.html", type: "text/html; charset=utf-8" },
  "/upload": { file: "index.html", type: "text/html; charset=utf-8" },
  "/forecast": { file: "index.html", type: "text/html; charset=utf-8" },
  "/alerts": { file: "index.html", type: "text/html; charset=utf-8" },
  "/scenarios": { file: "index.html", type: "text/html; charset=utf-8" },
  "/actual": { file: "index.html", type: "text/html; charset=utf-8" },
  "/app.js": { file: "app.js", type: "text/javascript; charset=utf-8" },
  "/shell.js": { file: "shell.js", type: "text/javascript; charset=utf-8" },
  "/summary.js": { file: "summary.js", type: "text/javascript; charset=utf-8" },
  "/charts.js": { file: "charts.js", type: "text/javascript; charset=utf-8" },
  "/records.js": { file: "records.js", type: "text/javascript; charset=utf-8" },
  "/compare.js": { file: "compare.js", type: "text/javascript; charset=utf-8" },
  "/style.css": { file: "style.css", type: "text/css; charset=utf-8" },
  "/favicon.svg": { file: "favicon.svg", type: "image/svg+xml" },
};

/** Public site (CASHSIGHT_PUBLIC=1): a password, and a separate in-memory shop for each logged-in visitor. */
export type PublicOptions = { password: string; store?: SessionStore; limiter?: LoginLimiter; secureCookies?: boolean };

const loginPage = (error = "") => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>CashSight: log in</title><link rel="stylesheet" href="/style.css"></head>
<body class="login"><div class="login-wrap">
<div class="login-brand"><span class="logo-mark" aria-hidden="true"><i></i><i></i><i></i></span><h1>Cash<b>Sight</b></h1></div>
<p class="muted">Four-week cash forecast for small shops &middot; <a href="https://finance-agent-project.vercel.app/" rel="noopener">About CashSight</a></p>
<main><section><h2>Log in</h2>
<p>Enter the access code you were given. Each visit gets its own empty shop.</p>
${error ? `<div class="error" role="alert">${error}</div>` : ""}
<form method="post" action="/login"><label for="p">Access code</label>
<input id="p" name="password" type="password" autocomplete="current-password" required autofocus>
<p><button type="submit">Log in</button></p></form></section>
<section><h2>How your data is handled</h2>
<ul><li>Records you upload are kept in memory only, never saved to disk or a database.</li>
<li>They are deleted after 30 minutes without use, when you log out, or when the site restarts.</li>
<li>No bank or Aadhaar data is needed. Please upload made-up or test data unless you have the shop owner's permission.</li>
<li>Forecast numbers are computed by code on this server; nothing is sent to an AI service unless you press &ldquo;Ask Claude&rdquo; or write to the helper.</li></ul></section></main></div></body></html>`;

/** This computer's own addresses on the local network (e.g. the Wi-Fi address a phone would use). */
export const lanAddresses = (): string[] =>
  Object.values(networkInterfaces()).flatMap((list) => list ?? []).filter((a) => a.family === "IPv4" && !a.internal).map((a) => a.address);

/**
 * The web server: JSON in, JSON out. By default it answers only as localhost. `extraHosts` (used only by the
 * CASHSIGHT_LAN=1 switch) adds this computer's own network addresses, so a phone on the same Wi-Fi can open it.
 * Any other Host name is still refused, which keeps the DNS-rebinding protection.
 */
export function createAppServer(session: Session = newSession(), extraHosts: string[] = [], pub?: PublicOptions): Server {
  const allowedHosts = new Set(["localhost", "127.0.0.1", ...extraHosts]);
  const store = pub ? (pub.store ?? new SessionStore()) : undefined;
  const limiter = pub ? (pub.limiter ?? new LoginLimiter()) : undefined;
  return createServer(async (req, res) => {
    const secure = pub?.secureCookies ?? req.headers["x-forwarded-proto"] === "https";
    const safe: Record<string, string> = {
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
      "referrer-policy": "no-referrer",
      "content-security-policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      ...(secure ? { "strict-transport-security": "max-age=31536000" } : {}),
    };
    const send = (status: number, body: unknown, extra: Record<string, string> = {}) => {
      res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...safe, ...extra });
      res.end(JSON.stringify(body));
    };
    const html = (status: number, text: string, extra: Record<string, string> = {}) => {
      res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", ...safe, ...extra });
      res.end(text);
    };
    const redirect = (to: string, extra: Record<string, string> = {}) => {
      res.writeHead(302, { location: to, "cache-control": "no-store", ...safe, ...extra });
      res.end();
    };
    try {
      // Refuse requests addressed to another name (DNS rebinding); we answer only to the allowed hosts.
      // /healthz is exempt: Render's health check calls the service by its private address, and the reply holds no data.
      const host = (req.headers.host ?? "").replace(/:\d+$/, "");
      const healthCheck = req.method === "GET" && (req.url ?? "").split("?")[0] === "/healthz";
      if (!healthCheck && !allowedHosts.has(host)) return send(403, { error: "Only local access is allowed." });

      const url = new URL(req.url ?? "/", "http://localhost");
      let current = session;
      if (store && pub) {
        const token = readCookie(req.headers.cookie, SESSION_COOKIE);
        if (req.method === "GET" && url.pathname === "/healthz") return send(200, { ok: true });
        if (req.method === "GET" && url.pathname === "/style.css") { // the login page needs its look; the file holds no data
          res.writeHead(200, { "content-type": PAGES["/style.css"]!.type, "cache-control": "no-store", ...safe });
          return res.end(readFileSync(join(WEB_DIR, PAGES["/style.css"]!.file)));
        }
        if (url.pathname === "/login") {
          if (req.method === "GET") return html(200, loginPage());
          if (req.method !== "POST") return send(405, { error: "Use the login form." });
          if (limiter!.blocked()) return html(429, loginPage("Too many wrong attempts. Please wait ten minutes and try again."));
          const typed = new URLSearchParams(await readText(req)).get("password") ?? "";
          if (!passwordMatches(typed, pub.password)) {
            limiter!.fail();
            return html(401, loginPage("That access code is not right."));
          }
          store.destroy(token); // a new login always starts with an empty shop
          const visitor = store.create();
          if (!visitor) return html(503, loginPage("The site is full right now. Please try again in a few minutes."));
          return redirect("/", { "set-cookie": sessionCookie(visitor.token, secure, 2 * 3600) });
        }
        if (url.pathname === "/logout" && req.method === "POST") {
          store.destroy(token);
          return redirect("/login", { "set-cookie": clearedCookie(secure) });
        }
        const visitorSession = store.get(token);
        if (!visitorSession) return req.method === "GET" && !url.pathname.startsWith("/api/") ? redirect("/login") : send(401, { error: "Please log in again." });
        current = visitorSession;
      }
      if (req.method === "GET" && url.pathname === "/api/mode") // The public site shows the assistant only once an Anthropic API key has been added there; locally it uses ant auth login.
      return send(200, { public: Boolean(pub), chat: pub ? Boolean(process.env.ANTHROPIC_API_KEY) : true });
      const page = req.method === "GET" ? PAGES[url.pathname] : undefined;
      if (page) {
        res.writeHead(200, { "content-type": page.type, "cache-control": "no-store", ...safe });
        return res.end(readFileSync(join(WEB_DIR, page.file)));
      }
      let body: unknown = {};
      if (req.method === "POST") {
        // A web page on another site cannot send JSON without a permission check we never grant.
        if (!(req.headers["content-type"] ?? "").startsWith("application/json")) return send(415, { error: "Send JSON with content-type application/json." });
        body = await readJson(req);
      }
      const result = await handleApiAsync(current, req.method ?? "GET", url.pathname, body);
      send(result.status, result.body);
    } catch (err) {
      if (err instanceof BodyError) return send(err.status, { error: err.message });
      console.error(err);
      send(500, { error: "Something went wrong on the server." });
    }
  });
}

async function readText(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new BodyError(413, "That request is too large.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const text = await readText(req);
  if (text.trim() === "") return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new BodyError(400, "The request body is not valid JSON.");
  }
}

if (import.meta.main) {
  const port = Number(process.env.PORT ?? 4000);
  if (process.env.CASHSIGHT_PUBLIC === "1") {
    // The public site: needs an access code, gives each visitor their own in-memory shop, answers only to its own host names.
    const password = process.env.SITE_PASSWORD ?? "";
    if (password.length < 12) {
      console.error("Refusing to start the public site: set SITE_PASSWORD to an access code of at least 12 characters.");
      process.exit(1);
    }
    const hosts = [process.env.RENDER_EXTERNAL_HOSTNAME, ...(process.env.ALLOWED_HOSTS ?? "").split(",")].map((h) => h?.trim()).filter((h): h is string => Boolean(h));
    createAppServer(newSession(), hosts, { password }).listen(port, "0.0.0.0", () => console.log(`CashSight public site on port ${port}; hosts: ${hosts.join(", ") || "(localhost only)"}`));
  } else {
    // Opt-in only: CASHSIGHT_LAN=1 lets other devices on the same network open the dashboard. There is no login.
    const lan = process.env.CASHSIGHT_LAN === "1";
    const addresses = lan ? lanAddresses() : [];
    createAppServer(newSession(), addresses).listen(port, lan ? "0.0.0.0" : "127.0.0.1", () => {
      console.log(`CashSight on http://localhost:${port}`);
      if (lan) {
        console.log("LAN mode is ON: anyone on this network can open the dashboard and there is no login. Use made-up data only, and stop the server when you are done.");
        for (const a of addresses) console.log(`  Phone on the same Wi-Fi: http://${a}:${port}`);
      }
    });
  }
}
