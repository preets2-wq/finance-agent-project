import { join } from "node:path";
import { readTable } from "../../src/csv.ts"; // the generic CSV reader only; no CashSight logic (ADR 0002)

export type YearFigures = { sales: number; owed: number };
export type Evidence = { id: string; source: string; finding: string };

/** The Borrower's figures, in ₹ lakh, for last year and this year. */
export function readFigures(dir: string): { lastYear: YearFigures; thisYear: YearFigures } {
  const path = join(dir, "figures.csv");
  const rows = readTable(path, ["year", "sales", "owed_by_customers"]);
  const year = (label: string): YearFigures => {
    const row = rows.find((r) => r.get("year").toLowerCase() === label);
    if (!row) throw new Error(`${path}: no row for "${label}"`);
    const sales = Number(row.get("sales"));
    const owed = Number(row.get("owed_by_customers"));
    if (!(sales > 0) || !(owed >= 0)) throw new Error(`${path} row ${row.line}: sales must be above 0 and owed_by_customers 0 or more`);
    return { sales, owed };
  };
  return { lastYear: year("last year"), thisYear: year("this year") };
}

export function readEvidence(dir: string): Evidence[] {
  const path = join(dir, "evidence.csv");
  const evidence = readTable(path, ["id", "source", "finding"]).map((r) => {
    const item = { id: r.get("id"), source: r.get("source"), finding: r.get("finding") };
    if (!item.id || !item.finding) throw new Error(`${path} row ${r.line}: id and finding are required`);
    return item;
  });
  const ids = evidence.map((e) => e.id);
  const repeated = ids.find((id, i) => ids.indexOf(id) !== i);
  if (repeated) throw new Error(`${path}: Evidence id ${repeated} is used twice`);
  return evidence;
}
