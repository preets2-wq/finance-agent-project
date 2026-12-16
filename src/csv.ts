import { readFileSync } from "node:fs";

/** Splits CSV text into rows of fields. Handles quoted fields ("Shah, Sons"), doubled quotes, CRLF and a BOM. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const src = text.replace(/^﻿/, "");

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += ch;
  }
  if (quoted) throw new Error("a quoted field is never closed");
  if (field !== "" || row.length > 0) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((f) => f.trim() !== ""));
}

export type Row = { line: number; get: (column: string) => string };

/** Reads a CSV file whose first row names the columns; every required column must be present. */
export function readTable(path: string, required: string[]): Row[] {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    throw new Error(`Missing file: ${path}`);
  }
  return tableFromText(text, path, required);
}

/** "Bill Date", "bill-date" and "bill_date" are the same column name. */
const normalizeHeader = (h: string) => h.trim().toLowerCase().replace(/[\s-]+/g, "_");

/**
 * Reads CSV text (a file's contents, or an upload) whose first row names the columns. `label` names the
 * source in error messages. `aliases` lists other headers accepted for a required column, in order of preference.
 */
export function tableFromText(text: string, label: string, required: string[], aliases: Record<string, string[]> = {}): Row[] {
  let rows: string[][];
  try {
    rows = parseCsv(text);
  } catch (err) {
    throw new Error(`${label}: ${(err as Error).message}`);
  }
  const header = (rows[0] ?? []).map(normalizeHeader);
  const index = new Map<string, number>();
  for (const column of required) {
    const found = [column, ...(aliases[column] ?? [])].map((name) => header.indexOf(name)).find((i) => i >= 0);
    if (found !== undefined) index.set(column, found);
  }
  const missing = required.filter((c) => !index.has(c));
  if (missing.length) throw new Error(`${label}: missing column(s) ${missing.join(", ")}`);

  return rows.slice(1).map((fields, i) => ({
    line: i + 2,
    get: (column: string) => (fields[index.get(column) ?? header.indexOf(column)] ?? "").trim(),
  }));
}
