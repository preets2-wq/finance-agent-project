#!/usr/bin/env node
import { createServer, type IncomingMessage, type Server } from "node:http";
import { handleApi, newSession, type Session } from "./api.ts";

const MAX_BODY_BYTES = 5_000_000; // room for the CSV uploads of the next stage

class BodyError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** The local web server: JSON in, JSON out, reachable only from this computer. */
export function createAppServer(session: Session = newSession()): Server {
  return createServer(async (req, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      res.end(JSON.stringify(body));
    };
    try {
      // Refuse requests addressed to another name (DNS rebinding); we only answer on localhost.
      const host = (req.headers.host ?? "").replace(/:\d+$/, "");
      if (host !== "localhost" && host !== "127.0.0.1") return send(403, { error: "Only local access is allowed." });

      const url = new URL(req.url ?? "/", "http://localhost");
      let body: unknown = {};
      if (req.method === "POST") {
        // A web page on another site cannot send JSON without a permission check we never grant.
        if (!(req.headers["content-type"] ?? "").startsWith("application/json")) return send(415, { error: "Send JSON with content-type application/json." });
        body = await readJson(req);
      }
      const result = handleApi(session, req.method ?? "GET", url.pathname, body);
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
  createAppServer().listen(port, "127.0.0.1", () => console.log(`CashSight API on http://localhost:${port}`));
}
