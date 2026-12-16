#!/usr/bin/env node
import { appendFileSync, existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { addDays, isIsoDate } from "./dates.ts";
import { makeForecast, type Forecast, type Scenario } from "./forecast.ts";
import { loadShop, type Shop } from "./records.ts";

/**
 * CashSight as an MCP server (Model Context Protocol over stdio), so Claude Code can look at a shop.
 * Every number comes from the forecasting code (ADR 0001); Claude only reads and words them.
 * Written without a library: the protocol is JSON-RPC, one JSON message per line.
 *
 * Power given to the AI, least first:
 *   list_shops, forecast, what_if   read only
 *   request_supplier_delay          can only ADD a line to a requests file, inside a ceiling; a person decides
 */
const SHOPS_DIR = join(import.meta.dirname, "..", "shops");
const MAX_DELAY_DAYS = 30; // the ceiling for a requested delay
const requestsFile = () => process.env.CASHSIGHT_REQUESTS_FILE ?? join(import.meta.dirname, "..", "mcp-requests.csv");

class ToolError extends Error {}

type Args = Record<string, unknown>;
type Tool = { name: string; description: string; inputSchema: object; run: (args: Args) => unknown };

// --- Gate 1: what the AI may ask for ---

/** Only shop folders that exist under shops/; the name is looked up in a list, never used as a path. */
function shopNames(): string[] {
  return readdirSync(SHOPS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(SHOPS_DIR, d.name, "sales.csv")))
    .map((d) => d.name)
    .sort();
}

function shopFrom(args: Args): Shop {
  const name = args.shop;
  if (typeof name !== "string" || !shopNames().includes(name)) throw new ToolError(`shop must be one of: ${shopNames().join(", ")}.`);
  return loadShop(join(SHOPS_DIR, name));
}

function number(args: Args, key: string, min = -1e9, max = 1e9): number {
  const v = args[key];
  if (typeof v !== "number" || !Number.isFinite(v)) throw new ToolError(`${key} must be a number of rupees.`);
  if (v < min || v > max) throw new ToolError(`${key} must be between ${min} and ${max}.`);
  return Math.round(v);
}

function inputFor(shop: Shop, args: Args) {
  const last = shop.sales.map((s) => s.date).sort().at(-1);
  const today = args.today ?? (last ? addDays(last, 1) : undefined);
  if (typeof today !== "string" || !isIsoDate(today)) throw new ToolError("today must be a date in YYYY-MM-DD form.");
  return { today, openingCashPosition: number(args, "cash"), safetyBuffer: args.buffer === undefined ? 0 : number(args, "buffer", 0) };
}

// --- Gate 2: does what comes out make sense? ---

function sensible(forecast: Forecast): Forecast {
  const numbers = forecast.weeks.flatMap((w) => [w.closing.low, w.closing.likely, w.closing.high, w.lowest.low, w.lowest.likely, w.lowest.high, w.shortBy]);
  if (numbers.some((n) => !Number.isFinite(n))) throw new ToolError("Refusing to answer: the forecast contains an impossible number. The records are probably wrong.");
  return forecast;
}

function summary(f: Forecast) {
  return {
    madeOn: f.madeOn,
    openingCashPosition: f.openingCashPosition,
    safetyBuffer: f.safetyBuffer,
    weeks: f.weeks.map((w) => ({
      week: w.week, start: w.start, end: w.end, closing: w.closing, lowest: w.lowest,
      shortfall: w.shortfall, shortBy: w.shortBy, carriedOver: w.carriedOver,
      biggestOutflows: w.outflows.slice(0, 3),
    })),
    notes: f.notes,
  };
}

const forecastOf = (shop: Shop, args: Args, scenario?: Scenario) =>
  sensible((() => { try { return makeForecast(shop, { ...inputFor(shop, args), scenario }); } catch (e) { if (e instanceof ToolError) throw e; throw new ToolError((e as Error).message); } })());

function scenarioFrom(value: unknown): Scenario {
  if (typeof value !== "object" || value === null) throw new ToolError("scenario must be an object.");
  const s = value as Args;
  if (s.kind === "buy") {
    if (s.mode !== "cash" && s.mode !== "credit") throw new ToolError('scenario.mode must be "cash" or "credit".');
    if (typeof s.date !== "string" || !isIsoDate(s.date)) throw new ToolError("scenario.date must be a date in YYYY-MM-DD form.");
    return { kind: "buy", amount: number(s, "amount", 1), date: s.date, mode: s.mode };
  }
  if (s.kind === "delay") {
    if (typeof s.supplier !== "string" || s.supplier.trim() === "") throw new ToolError("scenario.supplier must be a supplier name.");
    return { kind: "delay", supplier: s.supplier.trim(), days: number(s, "days", 1, 365) };
  }
  throw new ToolError('scenario.kind must be "buy" or "delay".');
}

/** One CSV cell, safe against quotes, line breaks and spreadsheet formulas (a leading = + - @). */
const cell = (v: string) => `"${(/^[=+\-@]/.test(v) ? `'${v}` : v).replace(/[\r\n]+/g, " ").replace(/"/g, '""')}"`;

const shopProp = { type: "string", description: "Which shop's records to use; call list_shops first." };
const cashProp = { type: "number", description: "Cash Position today in whole rupees." };
const bufferProp = { type: "number", description: "Safety Buffer in rupees (default 0). A Shortfall is when cash goes below it." };

const TOOLS: Tool[] = [
  {
    name: "list_shops",
    description: "List the shops whose records can be forecast (made-up sample shops).",
    inputSchema: { type: "object", properties: {} },
    run: () => ({ shops: shopNames() }),
  },
  {
    name: "forecast",
    description: "Four-week Forecast for a shop: weekly Range of the Cash Position, the Lowest Point, and any Likely or Possible Shortfall. All amounts in rupees.",
    inputSchema: { type: "object", properties: { shop: shopProp, cash: cashProp, buffer: bufferProp, today: { type: "string", description: "YYYY-MM-DD; default the day after the last sale." } }, required: ["shop", "cash"] },
    run: (a) => summary(forecastOf(shopFrom(a), a)),
  },
  {
    name: "what_if",
    description: "Compare the Forecast with and without a Scenario: buying stock {kind:'buy', amount, date, mode:'cash'|'credit'} or paying a supplier later {kind:'delay', supplier, days}. Changes nothing.",
    inputSchema: { type: "object", properties: { shop: shopProp, cash: cashProp, buffer: bufferProp, today: { type: "string" }, scenario: { type: "object" } }, required: ["shop", "cash", "scenario"] },
    run: (a) => {
      const shop = shopFrom(a);
      const scenario = scenarioFrom(a.scenario);
      return { scenario, base: summary(forecastOf(shop, a)), after: summary(forecastOf(shop, a, scenario)) };
    },
  },
  {
    name: "request_supplier_delay",
    description: `Ask a person to approve paying a supplier later, by 1 to ${MAX_DELAY_DAYS} days. This only records a request marked "waiting for a person"; it never changes any record or payment.`,
    inputSchema: { type: "object", properties: { shop: shopProp, supplier: { type: "string" }, days: { type: "number", description: `1 to ${MAX_DELAY_DAYS}` }, reason: { type: "string", description: "Up to 200 characters." } }, required: ["shop", "supplier", "days", "reason"] },
    run: (a) => {
      const shop = shopFrom(a);
      const days = number(a, "days", 1, MAX_DELAY_DAYS);
      const known = new Set([...shop.creditDays.keys(), ...shop.purchases.map((p) => p.supplier)]);
      if (typeof a.supplier !== "string" || !known.has(a.supplier)) throw new ToolError(`Unknown supplier. Known: ${[...known].sort().join(", ")}.`);
      if (typeof a.reason !== "string" || a.reason.trim() === "" || a.reason.length > 200) throw new ToolError("reason must be 1 to 200 characters.");
      const file = requestsFile();
      if (!existsSync(file)) writeFileSync(file, "shop,supplier,delay_days,reason,status\n");
      appendFileSync(file, [a.shop as string, a.supplier, String(days), a.reason.trim(), "waiting for a person"].map(cell).join(",") + "\n");
      return { saved: true, status: "waiting for a person", note: "No payment or record was changed." };
    },
  },
];

// --- The protocol ---

type Rpc = { jsonrpc: "2.0"; id?: number | string | null; method?: string; params?: any };

/** Answers one JSON-RPC message; returns null for a notification, which gets no reply. */
export function handleRpc(msg: Rpc): object | null {
  const reply = (result: unknown) => ({ jsonrpc: "2.0", id: msg.id ?? null, result });
  const fail = (code: number, message: string) => ({ jsonrpc: "2.0", id: msg.id ?? null, error: { code, message } });
  if (msg.id === undefined) return null;
  switch (msg.method) {
    case "initialize":
      return reply({ protocolVersion: msg.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "cashsight", version: "0.1.0" } });
    case "ping": return reply({});
    case "tools/list":
      return reply({ tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
    case "tools/call": {
      const tool = TOOLS.find((t) => t.name === msg.params?.name);
      if (!tool) return fail(-32602, `Unknown tool: ${msg.params?.name}`);
      try {
        return reply({ content: [{ type: "text", text: JSON.stringify(tool.run(msg.params?.arguments ?? {})) }] });
      } catch (err) {
        if (!(err instanceof ToolError) && !(err instanceof Error)) throw err;
        // A refusal is an answer, not a crash: the AI reads the reason.
        return reply({ isError: true, content: [{ type: "text", text: err.message }] });
      }
    }
    default: return fail(-32601, `Method not found: ${msg.method}`);
  }
}

if (import.meta.main) {
  // stdout carries only protocol messages; anything else would break the client.
  createInterface({ input: process.stdin }).on("line", (line) => {
    if (line.trim() === "") return;
    let out: object | null;
    try {
      out = handleRpc(JSON.parse(line));
    } catch {
      out = { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } };
    }
    if (out) process.stdout.write(JSON.stringify(out) + "\n");
  });
}
