import type { IncomingMessage, ServerResponse } from "node:http";
import { createAppServer, newSession } from "../src/server.ts";

// Vercel invokes this function per request. Keep one in-memory session store per warm
// function instance; the app still expires idle sessions and never writes shop data to disk.
const password = process.env.SITE_PASSWORD ?? "";
if (password.length < 12) {
  throw new Error("Set SITE_PASSWORD in Vercel to an access code of at least 12 characters.");
}

const hosts = [
  process.env.VERCEL_URL,
  process.env.VERCEL_PROJECT_PRODUCTION_URL,
  ...(process.env.ALLOWED_HOSTS ?? "").split(","),
].map((host) => host?.trim()).filter((host): host is string => Boolean(host));

const app = createAppServer(newSession(), hosts, { password });

export default function handler(req: IncomingMessage, res: ServerResponse): void {
  // Vercel's routes pass the original path in __path so the existing HTTP router
  // can continue to handle /api/*, /login, /logout and /healthz unchanged.
  const incoming = new URL(req.url ?? "/", "http://localhost");
  const originalPath = incoming.searchParams.get("__path");
  if (originalPath) {
    incoming.searchParams.delete("__path");
    req.url = originalPath + (incoming.search ? incoming.search : "");
  }
  app.emit("request", req, res);
}
