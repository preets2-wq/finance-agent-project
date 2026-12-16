import { join } from "node:path";
import { addDays, isIsoDate, WEEKDAYS } from "./dates.ts";
import { makeForecast, type Forecast, type ForecastInput, type Scenario } from "./forecast.ts";
import { forecastVsActual } from "./history.ts";
import { FILE_LABELS, loadShop, parseShop, type FileKey, type Shop } from "./records.ts";
import { claudePrompts, templatePrompts } from "./prompts.ts";
import { replay, verdicts } from "./replay.ts";
import { workbookToCsv, XlsxError } from "./xlsx.ts";
import type Anthropic from "@anthropic-ai/sdk";

/**
 * The web API as plain functions: every number comes from the forecasting code (ADR 0001); nothing here
 * calls Claude. One shop at a time, kept in memory only, never written to disk.
 */
export type Session = { shop: Shop | null; shopName: string | null; history: Forecast[] };
export const newSession = (): Session => ({ shop: null, shopName: null, history: [] });

export type ApiResult = { status: number; body: unknown };

/** The made-up sample shop; the path is fixed so a request can never choose which folder to read. */
const SAMPLE_DIR = join(import.meta.dirname, "..", "shops", "sample");

class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function handleApi(session: Session, method: string, path: string, body: unknown): ApiResult {
  try {
    switch (`${method} ${path}`) {
      case "GET /api/health": return ok({ ok: true });
      case "GET /api/shop": return ok(describeShop(session));
      case "POST /api/shop/sample":
        session.shop = loadShop(SAMPLE_DIR);
        session.shopName = "Sample shop (made-up data)";
        session.history = [];
        return ok(describeShop(session));
      case "POST /api/shop/upload": return ok(upload(session, body));
      case "POST /api/shop/clear":
        session.shop = null;
        session.shopName = null;
        session.history = [];
        return ok(describeShop(session));
      case "POST /api/forecast": return ok(forecast(session, body));
      case "POST /api/scenario": return ok(scenario(session, body));
      case "POST /api/replay": return ok(replayShop(session, body));
      default: return { status: 404, body: { error: "Not found." } };
    }
  } catch (err) {
    if (err instanceof ApiError) return { status: err.status, body: { error: err.message } };
    console.error(err);
    return { status: 500, body: { error: "Something went wrong on the server." } };
  }
}

/**
 * Like handleApi, plus the one route that may call Claude. Claude only words facts the forecasting code already
 * produced (ADR 0001), and only when the request says ai: true; otherwise nothing leaves this computer.
 */
export async function handleApiAsync(session: Session, method: string, path: string, body: unknown, client?: Anthropic): Promise<ApiResult> {
  if (`${method} ${path}` !== "POST /api/explain") return handleApi(session, method, path, body);
  try {
    return ok(await explain(session, body, client));
  } catch (err) {
    if (err instanceof ApiError) return { status: err.status, body: { error: err.message } };
    console.error(err);
    return { status: 500, body: { error: "Something went wrong on the server." } };
  }
}

async function explain(session: Session, body: unknown, client?: Anthropic) {
  const shop = loadedShop(session);
  const input = parseInput(shop, body);
  const made = domain(() => makeForecast(shop, input));
  if (asObject(body).ai !== true) return { source: "template", prompts: templatePrompts(made) };
  try {
    return { source: "claude", prompts: await claudePrompts(made, client) };
  } catch (err) {
    // Not signed in, offline, refused, or a number that is not in the forecast: fall back to the standard wording.
    const message = (err as Error).message;
    const reason = /authentication|apiKey|authToken/i.test(message) ? "not signed in to Claude; run ant auth login in a terminal" : message.slice(0, 200);
    return { source: "template", prompts: templatePrompts(made), note: `Claude was not used (${reason}). Showing the standard wording.` };
  }
}

const ok = (body: unknown): ApiResult => ({ status: 200, body });

function loadedShop(session: Session): Shop {
  if (!session.shop) throw new ApiError(409, "No shop is loaded yet. Load the sample shop or upload records first.");
  return session.shop;
}

/** Messages from the forecasting code (too little history, unknown supplier, ...) are meant for the retailer. */
function domain<T>(run: () => T): T {
  try {
    return run();
  } catch (err) {
    throw new ApiError(422, (err as Error).message);
  }
}

function describeShop(session: Session) {
  const shop = session.shop;
  if (!shop) return { loaded: false };
  const dates = shop.sales.map((s) => s.date).sort();
  return {
    loaded: true,
    name: session.shopName,
    sales: { rows: shop.sales.length, from: dates[0] ?? null, to: dates[dates.length - 1] ?? null },
    purchases: shop.purchases.length,
    supplierPayments: shop.supplierPayments.length,
    customerRepayments: shop.customerRepayments.length,
    suppliersWithCreditDays: shop.creditDays.size,
    fixedExpenses: shop.fixedExpenses.length,
    hasRealCashPositions: shop.cashPositions.size > 0,
    forecastsThisSession: session.history.length,
  };
}

/** Sheet names (lower case, letters only) that mean one of the shop files. */
const SHEET_KEYS: Record<string, FileKey> = {
  sales: "sales", purchases: "purchases", supplierpayments: "supplierPayments", customerrepayments: "customerRepayments",
  suppliers: "suppliers", fixedexpenses: "fixedExpenses", cashpositions: "cashPositions",
};

/** Shop records uploaded as CSV text, or as an Excel workbook whose sheets are named like the files. Only sales, purchases and supplier payments are required. */
function upload(session: Session, body: unknown) {
  const b = asObject(body);
  const given = b.files === undefined && b.workbook !== undefined ? {} : asObject(b.files, "files");
  const files: Partial<Record<FileKey, string>> = {};
  for (const [key, value] of Object.entries(given)) {
    if (!(key in FILE_LABELS)) throw new ApiError(400, `Unknown file "${key}". Allowed: ${Object.keys(FILE_LABELS).join(", ")}.`);
    if (typeof value !== "string") throw new ApiError(400, `files.${key} must be the CSV text.`);
    files[key as FileKey] = checkedText(FILE_LABELS[key as FileKey], value);
  }

  const ignoredSheets: string[] = [];
  if (b.workbook !== undefined) {
    if (typeof b.workbook !== "string") throw new ApiError(400, "workbook must be the Excel file as base64 text.");
    let sheets: Map<string, string>;
    try {
      sheets = workbookToCsv(Buffer.from(b.workbook, "base64"));
    } catch (err) {
      if (err instanceof XlsxError) throw new ApiError(400, err.message);
      throw new ApiError(400, "That Excel file could not be read.");
    }
    for (const [sheet, csv] of sheets) {
      const key = SHEET_KEYS[sheet.toLowerCase().replace(/[^a-z]/g, "")];
      if (!key) { ignoredSheets.push(sheet); continue; }
      if (files[key] !== undefined) throw new ApiError(400, `The ${FILE_LABELS[key]} was sent twice: as a file and as a sheet.`);
      files[key] = csv;
    }
  }

  if (b.fixedExpenses !== undefined) {
    if (files.fixedExpenses?.trim()) throw new ApiError(400, "Send fixed expenses either as a file or as a list, not both.");
    files.fixedExpenses = fixedExpensesCsv(b.fixedExpenses);
  }

  let name = "Uploaded shop";
  if (b.name !== undefined) {
    if (typeof b.name !== "string" || b.name.trim() === "") throw new ApiError(400, "name must be a non-empty string.");
    name = b.name.trim().slice(0, 60);
  }

  let shop: Shop;
  try {
    shop = parseShop(files);
  } catch (err) {
    throw new ApiError(400, (err as Error).message);
  }

  const present = (key: FileKey) => !!files[key]?.trim();
  const defaults: string[] = [];
  if (!present("suppliers")) defaults.push("No suppliers file: every supplier is assumed to give 30 Credit Days.");
  if (!present("customerRepayments")) defaults.push("No customer repayments file: no Customer Repayments are expected.");
  if (!present("fixedExpenses")) defaults.push("No fixed expenses: rent, wages and loan payments are not in the forecast.");
  if (!present("cashPositions")) defaults.push("No real cash readings: Replay is unavailable.");

  session.shop = shop;
  session.shopName = name;
  session.history = [];
  return { ...describeShop(session), defaults, ...(ignoredSheets.length ? { ignoredSheets } : {}) };
}

/** Uploads must be CSV text: an Excel file (a zip, starting "PK") or other binary is refused with a clear message. */
function checkedText(label: string, text: string): string {
  if (text.startsWith("PK") || text.includes("\0")) {
    throw new ApiError(400, `The ${label} is not CSV text (it looks like an Excel or other binary file). Save it as CSV, or send the whole Excel file as a workbook.`);
  }
  return text;
}

/** Fixed expenses typed into a form, turned into the same CSV the file would hold so one set of checks applies. */
function fixedExpensesCsv(list: unknown): string {
  if (!Array.isArray(list)) throw new ApiError(400, "fixedExpenses must be a list.");
  const cell = (v: unknown) => `"${String(v).replace(/"/g, '""')}"`;
  const rows = list.map((item, i) => {
    const e = asObject(item, `fixedExpenses[${i}]`);
    for (const key of ["name", "amount", "every", "day"]) {
      if (e[key] === undefined || e[key] === "") throw new ApiError(400, `fixedExpenses[${i}].${key} is missing.`);
    }
    // A weekly expense may give its day as 0-6 (Sunday = 0) instead of a name.
    const day = e.every === "weekly" && typeof e.day === "number" ? WEEKDAYS[e.day] ?? e.day : e.day;
    return [e.name, e.amount, e.every, day].map(cell).join(",");
  });
  return ["name,amount,every,day", ...rows].join("\n");
}

function forecast(session: Session, body: unknown) {
  const shop = loadedShop(session);
  const input = parseInput(shop, body);
  const made = domain(() => makeForecast(shop, input));
  const check = forecastVsActual(session.history, input.today, input.openingCashPosition);
  session.history.push(made);
  return { forecast: made, forecastVsActual: check };
}

function scenario(session: Session, body: unknown) {
  const shop = loadedShop(session);
  const input = parseInput(shop, body);
  const chosen = parseScenario(asObject(body).scenario);
  return domain(() => ({ scenario: chosen, base: makeForecast(shop, input), after: makeForecast(shop, { ...input, scenario: chosen }) }));
}

function replayShop(session: Session, body: unknown) {
  const shop = loadedShop(session);
  if (shop.cashPositions.size === 0) {
    throw new ApiError(422, "This shop has no real Cash Position readings (cash_positions.csv), so Replay cannot score anything.");
  }
  const b = asObject(body);
  const safetyBuffer = b.buffer === undefined ? 5000 : rupees(b, "buffer", 0);
  const result = domain(() => replay(shop, safetyBuffer));
  return { safetyBuffer, result, verdicts: verdicts(result) };
}

// --- Checking what arrives from the browser ---

function asObject(value: unknown, name = "The request body"): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new ApiError(400, `${name} must be a JSON object.`);
  return value as Record<string, unknown>;
}

/** A whole number of rupees; JSON numbers only, so "45000" or "abc" are rejected rather than guessed at. */
function rupees(source: Record<string, unknown>, key: string, min = -Infinity): number {
  const value = source[key];
  if (typeof value !== "number" || !Number.isFinite(value)) throw new ApiError(400, `${key} must be a number of rupees.`);
  if (value < min) throw new ApiError(400, `${key} must be at least ${min}.`);
  return Math.round(value);
}

function parseInput(shop: Shop, body: unknown): ForecastInput {
  const b = asObject(body);
  const lastSale = shop.sales.map((s) => s.date).sort().at(-1);
  // Without a date, forecast from the day after the last recorded sale.
  const today = b.today === undefined && lastSale ? addDays(lastSale, 1) : b.today;
  if (typeof today !== "string" || !isIsoDate(today)) throw new ApiError(400, "today must be a date in YYYY-MM-DD form.");
  return {
    today,
    openingCashPosition: rupees(b, "cash"),
    safetyBuffer: b.buffer === undefined ? 0 : rupees(b, "buffer", 0),
  };
}

function parseScenario(value: unknown): Scenario {
  const s = asObject(value, "scenario");
  if (s.kind === "buy") {
    if (s.mode !== "cash" && s.mode !== "credit") throw new ApiError(400, 'scenario.mode must be "cash" or "credit".');
    if (typeof s.date !== "string" || !isIsoDate(s.date)) throw new ApiError(400, "scenario.date must be a date in YYYY-MM-DD form.");
    return { kind: "buy", amount: rupees(s, "amount", 1), date: s.date, mode: s.mode };
  }
  if (s.kind === "delay") {
    if (typeof s.supplier !== "string" || s.supplier.trim() === "") throw new ApiError(400, "scenario.supplier must be a supplier name.");
    const days = rupees(s, "days", 1);
    return { kind: "delay", supplier: s.supplier.trim(), days };
  }
  throw new ApiError(400, 'scenario.kind must be "buy" or "delay".');
}
