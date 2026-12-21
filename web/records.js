// Pure helpers for the Data Upload page: which record types exist, which file is which, and plain-words versions of the
// server's upload errors. The server stays the only judge of whether records are valid; nothing here re-checks them.

/** The seven record types the upload API accepts (its keys), in the order shown. `label` is the server's name for the file in its messages. */
export const RECORD_TYPES = [
  { key: "sales", title: "Sales", label: "sales file", required: true, columns: "date, amount, mode (cash / upi / udhaar)", sheet: "Sales" },
  { key: "purchases", title: "Purchases", label: "purchases file", required: true, columns: "date, supplier, amount, mode (cash / credit)", sheet: "Purchases" },
  { key: "supplierPayments", title: "Supplier payments", label: "supplier payments file", required: true, columns: "date, supplier, amount", sheet: "Supplier Payments" },
  { key: "suppliers", title: "Suppliers", label: "suppliers file", required: false, columns: "supplier, credit_days (otherwise 30 Credit Days)", sheet: "Suppliers" },
  { key: "customerRepayments", title: "Customer repayments", label: "customer repayments file", required: false, columns: "date, amount", sheet: "Customer Repayments" },
  { key: "fixedExpenses", title: "Fixed expenses", label: "fixed expenses file", required: false, columns: "name, amount, every (monthly / weekly), day", sheet: "Fixed Expenses" },
  { key: "cashPositions", title: "Cash positions", label: "cash positions file", required: false, columns: "date, amount (real cash readings, for Replay)", sheet: "Cash Positions" },
];

export const REQUIRED_KEYS = RECORD_TYPES.filter((t) => t.required).map((t) => t.key);
export const typeOf = (key) => RECORD_TYPES.find((t) => t.key === key);

/** The upload API's limit is about 5 MB for everything sent together. */
export const MAX_TOTAL_BYTES = 4_500_000;

export const isWorkbook = (name) => /\.xlsx$/i.test(String(name));
export const isCsvName = (name) => /\.(csv|txt)$/i.test(String(name));

export const formatBytes = (n) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

/** Data rows in CSV text: the non-empty lines after the header. Only a count for display, not a validity check. */
export const countRows = (text) => Math.max(0, String(text).split(/\r?\n/).filter((l) => l.trim() !== "").length - 1);

/** Which record type a file name most likely is ("Supplier_Payments (Jan).csv" gives supplierPayments), or null when it is unclear. */
export function guessRecordType(filename) {
  const n = String(filename).toLowerCase().replace(/\.[a-z0-9]+$/, "").replace(/[^a-z]/g, "");
  const rules = [
    ["supplierPayments", /supplierpayment|paymentstosupplier|supplierpaid/],
    ["customerRepayments", /customerrepayment|repayment|udhaarpaid/],
    ["fixedExpenses", /fixedexpense|expense|overhead/],
    ["cashPositions", /cashposition|cashreading|cashbalance|balance/],
    ["purchases", /purchase|stockbought/],
    ["sales", /sale|takings/],
    ["suppliers", /supplier|creditday/],
  ];
  return rules.find(([, re]) => re.test(n))?.[0] ?? null;
}

/** True when the pieces chosen are enough to upload: a workbook, or the three required CSV files. */
export function readiness(slotKeys, hasWorkbook) {
  if (hasWorkbook) return { ready: true, missing: [] };
  const missing = REQUIRED_KEYS.filter((k) => !slotKeys.includes(k)).map((k) => typeOf(k).title);
  return { ready: missing.length === 0, missing };
}

const keyForLabel = (label) => RECORD_TYPES.find((t) => label.toLowerCase().includes(t.label))?.key ?? null;

/**
 * Turns the server's upload error text into { title, detail, fix, key }: what went wrong in plain words, the server's own
 * message kept as `detail`, a way to fix it, and the record type it is about (or null).
 */
export function describeUploadError(message) {
  const text = String(message ?? "Something went wrong.");
  let m;
  if ((m = /^(.+ file) row (\d+): (.*)$/.exec(text))) {
    const key = keyForLabel(m[1]);
    const what = m[3];
    const fix = /date/.test(what) ? "Write dates as YYYY-MM-DD (2027-01-31) or DD/MM/YYYY (31/01/2027)."
      : /amount/.test(what) ? "Amounts must be plain numbers of rupees (1250), not text. A \u20b9 sign and commas are fine."
      : /must be one of/.test(what) ? "Use one of the values the message lists, spelled exactly like that."
      : /empty/.test(what) ? "Fill in that cell, or delete the row if it is not a real record."
      : "Fix that row in your file and add it again.";
    return { title: `Row ${m[2]} of your ${typeOf(key)?.title.toLowerCase() ?? m[1]} needs a fix`, detail: text, fix, key };
  }
  if ((m = /^(.+ file): missing column\(s\)(.*)$/.exec(text))) {
    const key = keyForLabel(m[1]);
    return { title: `Your ${typeOf(key)?.title.toLowerCase() ?? m[1]} are missing a column`, detail: text, fix: `The first row must name the columns: ${typeOf(key)?.columns ?? "see the list on this page"}.`, key };
  }
  if ((m = /^Missing file: (.+ file)$/.exec(text))) {
    const key = keyForLabel(m[1]);
    return { title: `Add your ${typeOf(key)?.title.toLowerCase() ?? m[1]}`, detail: text, fix: "Sales, purchases and supplier payments are all needed to make a forecast.", key };
  }
  if ((m = /^The (.+ file) is not CSV text/.exec(text))) {
    const key = keyForLabel(m[1]);
    return { title: "That looks like an Excel file, not a CSV", detail: text, fix: "Save it as CSV from Excel, or drop the whole .xlsx workbook instead.", key };
  }
  if ((m = /^(.+ file): (.*)$/.exec(text)) && keyForLabel(m[1])) {
    const key = keyForLabel(m[1]);
    return { title: `We could not read your ${typeOf(key).title.toLowerCase()}`, detail: text, fix: "Check the file opens normally as a CSV and try again.", key };
  }
  if (/too large/i.test(text)) return { title: "Those files are too big to send together", detail: text, fix: "Upload fewer files at once, or trim old rows (eight weeks of history is plenty).", key: null };
  if (/excel|workbook|sheet/i.test(text)) return { title: "We could not use that Excel file", detail: text, fix: "Name each sheet like a record type (Sales, Purchases, Supplier Payments) and save as .xlsx.", key: null };
  return { title: "We could not load those records", detail: text, fix: "Check the files and try again.", key: null };
}
