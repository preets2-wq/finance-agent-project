import { join } from "node:path";
import { addDays, isIsoDate } from "./dates.ts";
import { makeForecast, type Forecast, type ForecastInput, type Scenario } from "./forecast.ts";
import { forecastVsActual } from "./history.ts";
import { loadShop, type Shop } from "./records.ts";
import { replay, verdicts } from "./replay.ts";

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
