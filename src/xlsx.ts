import { inflateRawSync } from "node:zlib";

/**
 * Reads the sheets of an Excel workbook (.xlsx) as CSV text, using only Node. An .xlsx file is a zip of XML files.
 * It reads values, not formulas' logic: a formula cell gives the value Excel last saved. Dates stored as Excel
 * serial numbers are converted to YYYY-MM-DD in columns whose header contains "date".
 */
const MAX_ENTRY_BYTES = 20_000_000; // a zip bomb must not fill memory
const MAX_ENTRIES = 500;
const MAX_ROWS = 200_000;

export class XlsxError extends Error {}

type Entry = { method: number; compressedSize: number; offset: number };

function entries(zip: Buffer): Map<string, Entry> {
  let end = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 65_535); i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw new XlsxError("That is not an Excel (.xlsx) file.");
  const count = zip.readUInt16LE(end + 10);
  if (count > MAX_ENTRIES) throw new XlsxError("That workbook has too many parts.");
  let p = zip.readUInt32LE(end + 16);
  const found = new Map<string, Entry>();
  for (let n = 0; n < count; n++) {
    if (zip.readUInt32LE(p) !== 0x02014b50) throw new XlsxError("That Excel file is damaged.");
    const nameLength = zip.readUInt16LE(p + 28);
    const extraLength = zip.readUInt16LE(p + 30);
    const commentLength = zip.readUInt16LE(p + 32);
    found.set(zip.toString("utf8", p + 46, p + 46 + nameLength), {
      method: zip.readUInt16LE(p + 10), compressedSize: zip.readUInt32LE(p + 20), offset: zip.readUInt32LE(p + 42),
    });
    p += 46 + nameLength + extraLength + commentLength;
  }
  return found;
}

function read(zip: Buffer, all: Map<string, Entry>, name: string): string | null {
  const e = all.get(name);
  if (!e) return null;
  if (zip.readUInt32LE(e.offset) !== 0x04034b50) throw new XlsxError("That Excel file is damaged.");
  const start = e.offset + 30 + zip.readUInt16LE(e.offset + 26) + zip.readUInt16LE(e.offset + 28);
  const data = zip.subarray(start, start + e.compressedSize);
  if (e.method === 0) return data.toString("utf8");
  if (e.method !== 8) throw new XlsxError("That Excel file uses a compression this reader does not support.");
  try {
    return inflateRawSync(data, { maxOutputLength: MAX_ENTRY_BYTES }).toString("utf8");
  } catch {
    throw new XlsxError("That Excel file is damaged or too large.");
  }
}

const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|amp|quot|apos);/gi, (_, e: string) => {
    if (e[0] === "#") return String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
    return ({ lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" } as Record<string, string>)[e.toLowerCase()];
  });

const textOf = (xml: string) => decode([...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join(""));
const attr = (tag: string, name: string) => tag.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1];

/** "AB12" -> column index 27 (0-based). */
const columnIndex = (ref: string) => [...ref.replace(/\d+/g, "")].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

/** Excel serial day number -> YYYY-MM-DD. 25569 is 1970-01-01 in the usual 1900 system; 1904 workbooks are 1462 days behind. */
function serialToIso(serial: number, system1904: boolean): string {
  const days = Math.floor(serial) + (system1904 ? 1462 : 0);
  return new Date((days - 25569) * 86_400_000).toISOString().slice(0, 10);
}

const csvCell = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** Every worksheet of the workbook as CSV text, keyed by the sheet's name. */
export function workbookToCsv(zip: Buffer): Map<string, string> {
  const all = entries(zip);
  const workbook = read(zip, all, "xl/workbook.xml");
  if (workbook === null) throw new XlsxError("That is not an Excel (.xlsx) file.");
  const system1904 = /<workbookPr[^>]*date1904="(1|true)"/.test(workbook);
  const rels = read(zip, all, "xl/_rels/workbook.xml.rels") ?? "";
  const target = new Map([...rels.matchAll(/<Relationship\b[^>]*>/g)].map((m) => [attr(m[0], "Id")!, attr(m[0], "Target")!]));
  const shared = [...(read(zip, all, "xl/sharedStrings.xml") ?? "").matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]));

  const sheets = new Map<string, string>();
  for (const m of workbook.matchAll(/<sheet\b[^>]*>/g)) {
    const name = decode(attr(m[0], "name") ?? "");
    const path = target.get(attr(m[0], "r:id") ?? "");
    if (!name || !path) continue;
    const xml = read(zip, all, path.startsWith("/") ? path.slice(1) : `xl/${path}`);
    if (xml === null) continue;

    const rows: string[][] = [];
    let dateColumns: boolean[] = [];
    for (const row of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      if (rows.length >= MAX_ROWS) throw new XlsxError("That sheet has too many rows.");
      const cells: string[] = [];
      for (const c of row[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const at = columnIndex(attr(c[1], "r") ?? "A1");
        const type = attr(c[1], "t");
        const body = c[2] ?? "";
        const v = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
        let value = "";
        if (type === "s") value = shared[Number(v)] ?? "";
        else if (type === "inlineStr") value = textOf(body);
        else if (type === "b") value = v === "1" ? "TRUE" : "FALSE";
        else if (v !== undefined) {
          value = decode(v);
          if (type !== "str" && type !== "e" && dateColumns[at] && Number.isFinite(Number(value))) value = serialToIso(Number(value), system1904);
        }
        cells[at] = value;
      }
      if (rows.length === 0) dateColumns = Array.from(cells, (h) => /date/i.test(h ?? ""));
      rows.push(Array.from(cells, (v) => v ?? ""));
    }
    sheets.set(name, rows.filter((r) => r.some((v) => v !== "")).map((r) => r.map(csvCell).join(",")).join("\n"));
  }
  return sheets;
}
