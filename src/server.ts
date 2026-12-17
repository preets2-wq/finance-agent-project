#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { handleApiAsync, newSession, type Session } from "./api.ts";

const MAX_BODY_BYTES = 5_000_000; // room for the CSV uploads of the next stage

class BodyError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** The dashboard's own files, served from a fixed list so a request can never choose which file is read. */
const WEB_DIR = join(import.meta.dirname, "..", "web");
const PAGES: Record<string, { file: string; type: string }> = {
  "/": { file: "index.html", type: "text/html; charset=utf-8" },
  "/app.js": { file: "app.js", type: "text/javascript; charset=utf-8" },
  "/style.css": { file: "style.css", type: "text/css; charset=utf-8" },
};

/** This computer's own addresses on the local network (e.g. the Wi-Fi address a phone would use). */
export const lanAddresses = (): string[] =>
  Object.values(networkInterfaces()).flatMap((list) => list ?? []).filter((a) => a.family === "IPv4" && !a.internal).map((a) => a.address);

/**
 * The web server: JSON in, JSON out. By default it answers only as localhost. `extraHosts` (used only by the
 * CASHSIGHT_LAN=1 switch) adds this computer's own network addresses, so a phone on the same Wi-Fi can open it.
 * Any other Host name is still refused, which keeps the DNS-rebinding protection.
 */
export function createAppServer(session: Session = newSession(), extraHosts: string[] = []): Server {
  const allowedHosts = new Set(["localhost", "127.0.0.1", ...extraHosts]);
  return createServer(async (req, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      res.end(JSON.stringify(body));
    };
    try {
      // Refuse requests addressed to another name (DNS rebinding); we answer only to the allowed hosts.
      const host = (req.headers.host ?? "").replace(/:\d+$/, "");
      if (!allowedHosts.has(host)) return send(403, { error: "Only local access is allowed." });

      const url = new URL(req.url ?? "/", "http://localhost");
      const page = req.method === "GET" ? PAGES[url.pathname] : undefined;
      if (page) {
        res.writeHead(200, { "content-type": page.type, "cache-control": "no-store" });
        return res.end(readFileSync(join(WEB_DIR, page.file)));
      }
      let body: unknown = {};
      if (req.method === "POST") {
        // A web page on another site cannot send JSON without a permission check we never grant.
        if (!(req.headers["content-type"] ?? "").startsWith("application/json")) return send(415, { error: "Send JSON with content-type application/json." });
        body = await readJson(req);
      }
      const result = await handleApiAsync(session, req.method ?? "GET", url.pathname, body);
      send(result.status, result.body);
    } catch (err) {
      if (err instanceof BodyError) return send(err.status, { error: err.message });
      console.error(err);
      send(500, { error: "Something went wrong on the server." });
    }
  });
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new BodyError(413, "That request is too large.");
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  if (text.trim() === "") return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new BodyError(400, "The request body is not valid JSON.");
  }
}

if (import.meta.main) {
  const port = Number(process.env.PORT ?? 4000);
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
