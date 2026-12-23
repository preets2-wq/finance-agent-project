// CashSight dashboard shell. Plain JavaScript; every number on screen comes from the server (ADR 0001).
import { NAV, pageIdFor, rupees, isDemoShop, periodLabel, shortDate, addDaysIso } from "/shell.js";
import { compareScenario, scenarioLabel, scenarioHeadline, variance, checkTally, markValue } from "/compare.js";
import { summarize, statusSentence, reasonOf } from "/summary.js";
import { RECORD_TYPES, MAX_TOTAL_BYTES, typeOf, isWorkbook, isCsvName, formatBytes, countRows, guessRecordType, readiness, describeUploadError } from "/records.js";
import { cashChart, flowChart, sparkline, deltaChart, rangeChart, cashDomain } from "/charts.js";

const RENDERERS = { overview: renderOverview, forecast: renderForecast, upload: renderUpload, alerts: renderAlerts, scenarios: renderScenarios, actual: renderActual };
const PAGES = NAV.map((p) => ({ ...p, render: RENDERERS[p.id] }));
const HEADINGS = {
  overview: ["Overview", "Where your cash stands and what the next four weeks may bring."],
  forecast: ["Cash Flow Forecast", "Four weeks ahead, each shown as a low, likely and high figure."],
  upload: ["Data Upload", "Load the sample shop or your own records. Everything stays in memory."],
  alerts: ["Shortfall Alerts", "Weeks in which cash may fall below your Safety Buffer, and why."],
  scenarios: ["Scenarios", "Try a purchase or a later supplier payment against your Forecast."],
  actual: ["Forecast vs Actual", "Check what you really have against what an earlier Forecast expected."],
};
const ICONS = {
  overview: '<path d="M4 13h6V4H4v9Zm0 7h6v-5H4v5Zm10 0h6V11h-6v9Zm0-16v5h6V4h-6Z"/>',
  forecast: '<path d="M3 17l5-6 4 3 8-9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M3 21h18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  upload: '<path d="M12 16V4m0 0L7 9m5-5 5 5M5 20h14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  alerts: '<path d="M12 3 2.5 20h19L12 3Zm0 6v5m0 3v.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  scenarios: '<path d="M4 7h10m4 0h2M4 17h2m4 0h10M14 7a2 2 0 1 0 4 0 2 2 0 0 0-4 0ZM6 17a2 2 0 1 0 4 0 2 2 0 0 0-4 0Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  actual: '<path d="M4 20V10m6 10V4m6 16v-7m4 7H3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  cash: '<path d="M3 7h18v10H3V7Zm9 7.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM6 10v.01M18 14v.01" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  low: '<path d="M12 4v14m0 0-5-5m5 5 5-5M5 21h14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  in: '<path d="M12 4v11m0 0-4-4m4 4 4-4M5 20h14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  out: '<path d="M12 16V5m0 0-4 4m4-4 4 4M5 20h14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
};
const icon = (name) => {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("aria-hidden", "true"); svg.setAttribute("fill", "currentColor");
  svg.innerHTML = ICONS[name] ?? ""; // fixed strings above, never user text
  return svg;
};
const toBase64 = (buffer) => {
  let binary = "";
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
};

const el = (tag, attrs = {}, ...kids) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node[k] = v;
  node.append(...kids);
  return node;
};

async function call(method, path, body) {
  const res = await fetch(path, { method, headers: { "content-type": "application/json" }, body: method === "POST" ? JSON.stringify(body ?? {}) : undefined });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? "Something went wrong.");
  return data;
}

let shop = { loaded: false };
let lastForecast = null; // the most recent answer, shared by the pages
let lastInputs = null; // the cash in hand and Safety Buffer the visitor last typed, kept so a new upload can refresh the Forecast

// The top bar: shop name, demo badge, today's date and the Forecast window. Every value comes from the server's answers.
const paintTopbar = () => {
  document.getElementById("shop-name").textContent = shop.loaded ? shop.name : "No shop loaded";
  document.getElementById("demo-badge").hidden = !isDemoShop(shop);
  document.getElementById("today-chip").textContent = new Date().toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
  const period = periodLabel(lastForecast);
  document.getElementById("period-chip").textContent = period ? `Forecast: ${period}` : "No Forecast yet";
};
const refreshShop = async () => {
  shop = await call("GET", "/api/shop");
  paintTopbar();
};

function renderNav(current) {
  const nav = document.getElementById("nav");
  nav.replaceChildren(...PAGES.map((p) => {
    const a = el("a", { href: `/${p.id}`, title: p.label }, icon(p.icon), el("span", {}, p.label));
    if (p.id === current) a.setAttribute("aria-current", "page");
    return a;
  }));
}

// Sidebar: collapses to icons on a laptop (remembered), slides in as a drawer on a phone.
const app = document.getElementById("app");
const scrim = document.getElementById("scrim");
const menuBtn = document.getElementById("menu-btn");
const narrow = matchMedia("(max-width: 860px)");
const savedCollapse = localStorage.getItem("cashsight.sidebar");
app.classList.toggle("collapsed", savedCollapse ? savedCollapse === "collapsed" : innerWidth < 1100);
const syncMenu = () => menuBtn.setAttribute("aria-expanded", String(narrow.matches ? app.classList.contains("drawer-open") : !app.classList.contains("collapsed")));
const closeDrawer = () => { app.classList.remove("drawer-open"); scrim.hidden = true; syncMenu(); };
menuBtn.addEventListener("click", () => {
  if (narrow.matches) {
    const open = app.classList.toggle("drawer-open");
    scrim.hidden = !open;
  } else {
    const collapsed = app.classList.toggle("collapsed");
    localStorage.setItem("cashsight.sidebar", collapsed ? "collapsed" : "open");
  }
  syncMenu();
});
scrim.addEventListener("click", closeDrawer);
addEventListener("keydown", (e) => { if (e.key === "Escape" && app.classList.contains("drawer-open")) { closeDrawer(); menuBtn.focus(); } });
narrow.addEventListener("change", closeDrawer);
syncMenu();

async function route() {
  const page = PAGES.find((p) => p.id === pageIdFor(location.pathname));
  renderNav(page.id);
  closeDrawer();
  document.title = `${HEADINGS[page.id][0]} · CashSight`;
  await refreshShop();
  const head = el("div", { className: "page-head" }, el("h1", {}, HEADINGS[page.id][0]), el("p", {}, HEADINGS[page.id][1]));
  const main = document.getElementById("page");
  main.replaceChildren(head, page.render());
}

// --- Data Upload. The server decides whether the records are valid (its rules are unchanged); this page only collects the files and explains the answer. ---

let lastUpload = null; // the answer to the most recent upload, kept so the assumptions stay visible on this page

function renderUpload() {
  const root = el("div", { className: "stack" });
  const slots = new Map(); // record type key -> { name, size, text, rows, status: "ready" | "checking" | "ok" | "error", message }
  let workbook = null; // { name, size, base64, status, message }
  let unassigned = []; // CSV files whose type could not be told from the name: { id, name, size, text }
  let problem = null; // { title, detail, fix }
  let busy = false;
  let nextId = 1;

  const shopName = el("input", { type: "text", id: "shop-name-input", maxLength: 60, placeholder: "Uploaded shop", autocomplete: "off" });
  const picker = el("input", { type: "file", multiple: true, accept: ".csv,.txt,.xlsx,text/csv", className: "visually-hidden", id: "file-picker", onchange: () => { addFiles([...picker.files]); picker.value = ""; } });
  const zone = el("div", { className: "dropzone", tabIndex: -1 },
    el("div", { className: "drop-icon" }, icon("upload")),
    el("p", { className: "drop-title" }, "Drag and drop your CSV files here"),
    el("p", { className: "muted" }, "Drop several at once. We match each file by its name. One Excel workbook (.xlsx) works too."),
    el("label", { htmlFor: "file-picker", className: "browse" }, "Browse files"), picker);
  for (const ev of ["dragenter", "dragover"]) zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.add("over"); });
  for (const ev of ["dragleave", "drop"]) zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.remove("over"); });
  zone.addEventListener("drop", (e) => addFiles([...(e.dataTransfer?.files ?? [])]));
  picker.addEventListener("focus", () => zone.classList.add("focus"));
  picker.addEventListener("blur", () => zone.classList.remove("focus"));

  const slotsBox = el("div", { className: "slot-grid" });
  const unassignedBox = el("div");
  const problemBox = el("div", { "aria-live": "polite" });
  const actionBox = el("div", { className: "upload-actions" });
  const resultBox = el("div");

  const totalBytes = () => [...slots.values()].reduce((n, s) => n + s.size, 0) + (workbook?.size ?? 0) + unassigned.reduce((n, u) => n + u.size, 0);

  async function addFiles(files) {
    problem = null;
    for (const file of files) {
      if (isWorkbook(file.name)) {
        if (file.size > MAX_TOTAL_BYTES) { problem = describeUploadError("That request is too large."); continue; }
        workbook = { name: file.name, size: file.size, base64: toBase64(await file.arrayBuffer()), status: "ready" };
        continue;
      }
      if (!isCsvName(file.name) && !(file.type ?? "").includes("csv")) {
        problem = { title: `${file.name} is not a CSV or Excel file`, detail: `Only .csv and .xlsx files can be uploaded.`, fix: "Save it as CSV from your billing app or Excel." };
        continue;
      }
      if (file.size > MAX_TOTAL_BYTES) { problem = describeUploadError("That request is too large."); continue; }
      const text = await file.text();
      const key = guessRecordType(file.name);
      const entry = { name: file.name, size: file.size, text, rows: countRows(text), status: "ready", message: "" };
      if (text.startsWith("PK") || text.includes("\0")) { problem = describeUploadError(`The ${typeOf(key ?? "sales").label} is not CSV text (it looks like an Excel or other binary file).`); continue; }
      if (key) slots.set(key, entry);
      else unassigned.push({ id: nextId++, ...entry });
    }
    if (totalBytes() > MAX_TOTAL_BYTES) problem = describeUploadError("That request is too large.");
    paint();
  }

  const assign = (id, key) => {
    const i = unassigned.findIndex((u) => u.id === id);
    if (i < 0 || !key) return;
    const [u] = unassigned.splice(i, 1);
    slots.set(key, { ...u, status: "ready", message: "" });
    paint();
  };

  const statusOf = (s) => ({
    ready: ["info", "Ready to upload"], checking: ["info", "Checking…"], ok: ["good", "Accepted"], error: ["bad", "Needs a fix"],
  })[s.status];

  function slotCard(t) {
    const s = slots.get(t.key);
    const card = el("div", { className: `slot ${s ? `slot-${s.status}` : "slot-empty"}`, id: `slot-${t.key}` },
      el("div", { className: "slot-head" }, el("strong", {}, t.title), pill(t.required ? "bad" : "info", t.required ? "Required" : "Optional")),
      el("p", { className: "slot-cols" }, t.columns));
    if (!s) { card.append(el("p", { className: "slot-state muted" }, workbook ? "Taken from your workbook sheet, if it has one." : "No file added yet.")); return card; }
    const [kind, label] = statusOf(s);
    card.append(
      el("div", { className: "slot-file" }, el("span", { className: "file-name", title: s.name }, s.name), el("span", { className: "muted small" }, `${formatBytes(s.size)} · ${s.rows} rows`)),
      el("div", { className: "slot-foot" }, pill(kind, label),
        el("button", { type: "button", className: "link-btn", disabled: busy, onclick: () => { slots.delete(t.key); problem = null; paint(); } }, "Remove")));
    if (s.message) card.append(el("p", { className: "slot-msg", role: "alert" }, s.message));
    return card;
  }

  function paint() {
    slotsBox.replaceChildren(...RECORD_TYPES.map(slotCard));
    if (workbook) {
      const [kind, label] = statusOf(workbook);
      slotsBox.prepend(el("div", { className: `slot slot-wide slot-${workbook.status}` },
        el("div", { className: "slot-head" }, el("strong", {}, "Excel workbook"), pill("info", "Replaces the CSV files")),
        el("div", { className: "slot-file" }, el("span", { className: "file-name", title: workbook.name }, workbook.name), el("span", { className: "muted small" }, formatBytes(workbook.size))),
        el("p", { className: "slot-cols" }, `Sheets named like the record types: ${RECORD_TYPES.map((t) => t.sheet).join(", ")}.`),
        el("div", { className: "slot-foot" }, pill(kind, label), el("button", { type: "button", className: "link-btn", disabled: busy, onclick: () => { workbook = null; problem = null; paint(); } }, "Remove")),
        workbook.message ? el("p", { className: "slot-msg", role: "alert" }, workbook.message) : ""));
    }
    unassignedBox.replaceChildren(...(unassigned.length ? [el("div", { className: "notice" },
      el("strong", {}, "We could not tell what these files are. Choose a type for each:"),
      ...unassigned.map((u) => {
        const select = el("select", { "aria-label": `What is ${u.name}?`, onchange: () => assign(u.id, select.value) },
          el("option", { value: "" }, "Choose…"), ...RECORD_TYPES.map((t) => el("option", { value: t.key }, t.title)));
        return el("div", { className: "assign-row" }, el("span", { className: "file-name" }, u.name), select,
          el("button", { type: "button", className: "link-btn", onclick: () => { unassigned = unassigned.filter((x) => x.id !== u.id); paint(); } }, "Remove"));
      }))] : []));
    problemBox.replaceChildren(...(problem ? [el("div", { className: "error problem", role: "alert" },
      el("strong", {}, problem.title), el("p", {}, problem.fix), el("details", {}, el("summary", {}, "Technical detail"), el("p", { className: "mono" }, problem.detail)))] : []));
    const { ready, missing } = readiness([...slots.keys()], Boolean(workbook));
    const go = el("button", { type: "button", className: "primary", disabled: busy || !ready || unassigned.length > 0, onclick: send }, busy ? "Checking your records…" : "Upload and check");
    const clear = el("button", { type: "button", disabled: busy, onclick: async () => {
      try { await call("POST", "/api/shop/clear"); lastForecast = null; lastInputs = null; lastUpload = null; slots.clear(); workbook = null; unassigned = []; problem = null; await refreshShop(); route(); }
      catch (err) { problem = { title: "Could not discard the shop", detail: err.message, fix: "Try again." }; paint(); }
    } }, "Discard the shop");
    actionBox.replaceChildren(go, shop.loaded ? clear : "",
      el("span", { className: "muted small" }, ready ? `${slots.size + (workbook ? 1 : 0)} file${slots.size + (workbook ? 1 : 0) === 1 ? "" : "s"} ready · ${formatBytes(totalBytes())}` : `Still needed: ${missing.join(", ")}`));
  }

  async function send() {
    problem = null; busy = true;
    resultBox.replaceChildren(); // an earlier "accepted" card must not sit under a new attempt
    for (const s of slots.values()) { s.status = "checking"; s.message = ""; }
    if (workbook) { workbook.status = "checking"; workbook.message = ""; }
    paint();
    try {
      const files = {};
      for (const [key, s] of slots) files[key] = s.text;
      const r = await call("POST", "/api/shop/upload", { name: shopName.value.trim() || undefined, files, workbook: workbook?.base64 });
      for (const s of slots.values()) s.status = "ok";
      if (workbook) workbook.status = "ok";
      lastForecast = null; lastUpload = r;
      await refreshShop();
      // New records: work the Forecast out again at once, from the figures typed before. Never guess cash in hand.
      if (lastInputs) {
        try {
          lastForecast = (await call("POST", "/api/forecast", { cash: lastInputs.cash, buffer: lastInputs.buffer })).forecast;
          r.refreshed = { ...lastInputs, madeOn: lastForecast.madeOn };
          paintTopbar();
        } catch { lastForecast = null; }
      }
      busy = false; paint(); showResult();
      resultBox.scrollIntoView?.({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "nearest" });
    } catch (err) {
      busy = false;
      problem = describeUploadError(err.message);
      for (const s of slots.values()) { s.status = "ready"; s.message = ""; }
      if (workbook) workbook.status = "ready";
      const bad = problem.key ? slots.get(problem.key) : null;
      if (bad) { bad.status = "error"; bad.message = problem.title; }
      else if (workbook && !problem.key) { workbook.status = "error"; workbook.message = problem.title; }
      paint();
      document.getElementById(problem.key ? `slot-${problem.key}` : "page")?.scrollIntoView?.({ block: "center" });
    }
  }

  function showResult() {
    const r = lastUpload;
    if (!r) { resultBox.replaceChildren(); return; }
    const tile = (label, value) => el("div", { className: "tile" }, el("small", {}, label), el("strong", {}, value));
    resultBox.replaceChildren(el("section", { className: "result" },
      el("div", { className: "card-head" }, el("h2", {}, "Records accepted"), pill("good", "Ready to forecast")),
      el("p", { className: "muted" }, `${r.name}: sales from ${shortDate(r.sales.from)} to ${shortDate(r.sales.to)}.`),
      el("div", { className: "tiles" }, tile("Sales rows", r.sales.rows), tile("Purchases", r.purchases), tile("Supplier payments", r.supplierPayments),
        tile("Customer repayments", r.customerRepayments), tile("Suppliers with credit days", r.suppliersWithCreditDays), tile("Fixed expenses", r.fixedExpenses)),
      (r.defaults ?? []).length ? el("div", {}, el("h3", {}, "What we assumed"), el("ul", {}, ...r.defaults.map((d) => el("li", {}, d)))) : "",
      r.ignoredSheets?.length ? el("p", { className: "notice" }, `Sheets not used (the name did not match a record type): ${r.ignoredSheets.join(", ")}.`) : "",
      r.refreshed ? el("p", { className: "notice" }, `Your Forecast was worked out again from these records, using the ${rupees(r.refreshed.cash)} cash in hand and ${rupees(r.refreshed.buffer)} Safety Buffer you entered before, starting ${shortDate(r.refreshed.madeOn)}. If your cash in hand is different today, change it on the Forecast page.`) : "",
      el("p", {}, el("a", { className: "cta", href: "/overview" }, r.refreshed ? "See the updated forecast" : "Make my forecast"))));
  }

  // The shop that is loaded now, with a Demo data flag for the sample.
  const loaded = () => {
    const tile = (label, value) => el("div", { className: "tile" }, el("small", {}, label), el("strong", {}, value));
    return el("section", { className: "loaded" },
      el("div", { className: "card-head" }, el("h2", {}, shop.name), isDemoShop(shop) ? el("span", { className: "badge badge-demo" }, "Demo data") : pill("good", "Your records")),
      el("p", { className: "muted" }, `Sales from ${shortDate(shop.sales.from)} to ${shortDate(shop.sales.to)}. Kept in memory only.${isDemoShop(shop) ? " This is made-up data." : ""}`),
      el("div", { className: "tiles" }, tile("Sales rows", shop.sales.rows), tile("Purchases", shop.purchases), tile("Supplier payments", shop.supplierPayments),
        tile("Customer repayments", shop.customerRepayments), tile("Fixed expenses", shop.fixedExpenses), tile("Real cash readings", shop.hasRealCashPositions ? "Yes" : "None")));
  };

  const sampleBtn = el("button", { type: "button", className: "primary", onclick: async () => {
    sampleBtn.disabled = true; sampleBtn.textContent = "Loading…";
    try {
      const r = await call("POST", "/api/shop/sample");
      lastForecast = null; lastInputs = null; lastUpload = null; slots.clear(); workbook = null; unassigned = []; problem = null;
      await refreshShop(); route();
    } catch (err) { problem = { title: "Could not load the sample shop", detail: err.message, fix: "Try again." }; paint(); sampleBtn.disabled = false; sampleBtn.textContent = "Load the sample shop"; }
  } }, "Load the sample shop");

  if (shop.loaded) root.append(loaded());
  if (shop.loaded && lastUpload && !isDemoShop(shop)) showResult();
  root.append(
    el("section", { className: "sample-card" }, el("div", { className: "sample-copy" },
      el("h2", {}, "No records handy? Try it with made-up data"),
      el("p", { className: "muted" }, "Loads a fictional shop with twelve weeks of sales, purchases and supplier payments. Everything it produces is marked Demo data.")), sampleBtn),
    el("section", { className: "upload-card" }, el("h2", {}, "Upload your records"),
      el("p", { className: "muted" }, "Kept in memory only, never saved to disk. Sales, purchases and supplier payments are needed; the rest make the forecast sharper."),
      el("div", { className: "field name-field" }, el("label", { htmlFor: "shop-name-input" }, "Shop name ", el("small", {}, "optional")), shopName),
      zone, problemBox, unassignedBox, slotsBox, actionBox),
    resultBox);
  paint();
  return root;
}

// --- Forecast and Shortfall Alerts. The server computes every figure; this only lays them out. ---


function table(head, rows) {
  return el("table", {}, el("thead", {}, el("tr", {}, ...head.map((h) => el("th", {}, h)))),
    el("tbody", {}, ...rows.map((r) => el("tr", {}, ...r.map((c) => el("td", {}, c))))));
}

function needShop(root) {
  if (shop.loaded) return false;
  root.append(el("p", { className: "notice" }, "No shop is loaded yet. ", el("a", { href: "/upload" }, "Load the sample shop or upload records"), " first."));
  return true;
}

// --- Overview and Cash Flow Forecast. The server computes every figure; these pages only lay them out. ---

/** The cash and Safety Buffer form shared by the Overview and Cash Flow Forecast; calls onResult(forecast) after a successful run. */
function forecastForm({ onResult, onWorking, onError, compact = false }) {
  const cash = el("input", { type: "number", required: true, id: `cash-${compact ? "o" : "f"}`, placeholder: "e.g. 45000", value: lastForecast?.openingCashPosition ?? "" });
  const buffer = el("input", { type: "number", min: 0, id: `buffer-${compact ? "o" : "f"}`, value: lastForecast?.safetyBuffer ?? 5000 });
  const go = el("button", { type: "submit" }, lastForecast ? "Update the Forecast" : "Make the Forecast");
  const run = async (event) => {
    event?.preventDefault();
    go.disabled = true; go.textContent = "Working…";
    onWorking?.();
    try {
      const data = await call("POST", "/api/forecast", { cash: Number(cash.value), buffer: Number(buffer.value) });
      lastForecast = data.forecast;
      lastInputs = { cash: Number(cash.value), buffer: Number(buffer.value) };
      paintTopbar();
      go.textContent = "Update the Forecast";
      onResult(data.forecast);
    } catch (err) {
      go.textContent = lastForecast ? "Update the Forecast" : "Make the Forecast";
      onError(err);
    } finally { go.disabled = false; }
  };
  const sampleFigures = isDemoShop(shop)
    ? el("button", { type: "button", onclick: () => { cash.value = 45000; buffer.value = 5000; run(); }, title: "The figures the sample shop was built around (demo data)" }, "Use the sample figures")
    : "";
  const form = el("form", { className: "inline-form", onsubmit: run },
    el("div", { className: "field" }, el("label", { htmlFor: cash.id }, "Cash in hand today (₹) ", el("small", {}, "your Opening Cash Position")), cash),
    el("div", { className: "field" }, el("label", { htmlFor: buffer.id }, "Safety Buffer (₹) ", el("small", {}, "the least cash you want to keep")), buffer),
    el("div", { className: "actions" }, go, sampleFigures));
  return form;
}

const skeleton = () => el("div", { className: "skeleton-grid", "aria-busy": "true", role: "status", ariaLabel: "Working out your forecast" },
  ...Array.from({ length: 6 }, () => el("div", { className: "skeleton" })));

const pill = (kind, text) => el("span", { className: `pill pill-${kind}` }, text);
const severityPill = (sev) => pill(sev === "likely" ? "bad" : "warn", sev === "likely" ? "Serious: Likely Shortfall" : "Warning: Possible Shortfall");
const delta = (n) => (n >= 0 ? "▲ " : "▼ ") + rupees(Math.abs(n));

function kpi({ icon: name, label, value, note, kind = "neutral", tag }) {
  const card = el("article", { className: `kpi tilt kpi-${kind}` },
    el("div", { className: "kpi-top" }, el("span", { className: "kpi-icon" }, icon(name)), tag ? pill(kind === "neutral" ? "info" : kind, tag) : ""),
    el("p", { className: "kpi-label" }, label), el("strong", { className: "kpi-value" }, value), el("p", { className: "kpi-note" }, note));
  return card;
}

function overviewView(f) {
  const s = summarize(f);
  const rng = (r) => `${rupees(r.low)} to ${rupees(r.high)}`;
  const rngNote = (r) => (r.low === r.high ? "" : ` Range ${rng(r)}.`); // a range with one end is no range
  const statusKind = { safe: "good", watch: "warn", risk: "bad" }[s.status];
  const hero = el("section", { className: `hero hero-${s.status}` },
    el("div", { className: "hero-copy" },
      el("p", { className: "hero-label" }, `Projected closing cash · end of Week 4 (${shortDate(f.weeks[3].end)})`),
      el("strong", { className: "hero-value" }, rupees(s.closing.likely)),
      el("p", { className: "hero-sub" }, `${delta(s.netChange)} from today · slow week ${rupees(s.closing.low)}, busy week ${rupees(s.closing.high)}`),
      el("p", { className: "hero-status" }, pill(statusKind, { safe: "On track", watch: "Watch", risk: "At risk" }[s.status]), " ", statusSentence(s)),
      isDemoShop(shop) ? el("p", { className: "hero-demo" }, "Demo data: made-up figures from the sample shop.") : ""),
    el("div", { className: "hero-spark" }, sparkline(f), el("p", {}, `Forecast made on ${shortDate(f.madeOn)}`)));

  const kpis = [
    kpi({ icon: "cash", label: "Current Cash Position", value: rupees(s.opening), note: `What you told us you hold today. Safety Buffer: ${rupees(s.buffer)}.` }),
    kpi({ icon: "forecast", label: "Projected Closing Cash", value: rupees(s.closing.likely), note: `End of Week 4.${rngNote(s.closing)}`, kind: s.closing.likely >= s.buffer ? "good" : "bad", tag: s.closing.likely >= s.buffer ? "Above buffer" : "Below buffer" }),
    kpi({ icon: "low", label: "Lowest Forecast Cash Position", value: rupees(s.lowest.likely), note: `Likely lowest point, in Week ${s.lowestWeek}. In a slow week: ${rupees(s.lowest.low)}.`, kind: s.lowestBelowBuffer ? "bad" : s.lowest.low < s.buffer ? "warn" : "good", tag: s.lowestBelowBuffer ? "Below buffer" : s.lowest.low < s.buffer ? "Tight if slow" : "Above buffer" }),
    s.inflows
      ? kpi({ icon: "in", label: "Total Expected Inflows", value: rupees(s.inflows.likely), note: `Cash and UPI sales plus customer repayments over four weeks.${rngNote(s.inflows)}`, kind: "good", tag: "Money in" })
      : kpi({ icon: "in", label: "Total Expected Inflows", value: "Not available", note: "This Forecast was made before weekly inflows were recorded. Make a new Forecast." }),
    s.outflows
      ? kpi({ icon: "out", label: "Total Expected Outflows", value: rupees(s.outflows.likely), note: `Daily cash stock buying, supplier dues and fixed expenses.${rngNote(s.outflows)}`, kind: "out", tag: "Money out" })
      : kpi({ icon: "out", label: "Total Expected Outflows", value: "Not available", note: "This Forecast was made before weekly outflows were recorded. Make a new Forecast." }),
    kpi({ icon: "alerts", label: "Identified Cash Shortfalls", value: `${s.risks.length} of 4 weeks`, note: s.risks.length ? `${s.likelyCount} Likely, ${s.possibleCount} Possible. A Shortfall is a week whose lowest point is below your Safety Buffer.` : "No week falls below your Safety Buffer, even at the low figure.", kind: statusKind, tag: s.risks.length ? (s.likelyCount ? "Act soon" : "Keep watch") : "All clear" }),
  ];

  const riskCard = el("section", { className: "risk-card" }, el("h2", {}, "Upcoming financial risks"),
    s.risks.length
      ? el("ul", { className: "risk-list" }, ...s.risks.map((r) => el("li", { className: `risk risk-${r.severity}` },
          el("div", { className: "risk-head" }, el("strong", {}, `Week ${r.week}`), el("span", { className: "muted" }, `${shortDate(r.start)} to ${shortDate(r.end)}`), severityPill(r.severity)),
          el("p", {}, `${rupees(r.shortBy)} below the Safety Buffer at the ${r.severity === "likely" ? "likely" : "low"} figure.`),
          el("p", { className: "muted" }, r.carriedOver ? "Left over from the week before." : r.biggest[0] ? `Main payment: ${rupees(r.biggest[0].amount)} ${r.biggest[0].label}${r.biggest[0].expected ? " (expected purchase)" : ""}.` : "Caused by the week's own spending."))))
      : el("p", { className: "ok" }, "No Shortfall in the next four weeks."),
    el("p", {}, el("a", { href: "/alerts" }, "See all Shortfall Alerts")));

  const chartCard = el("section", { className: "chart-card" }, el("div", { className: "card-head" }, el("h2", {}, "Cash position, next four weeks"), el("a", { href: "/forecast" }, "Full forecast")), cashChart(f, { height: 280, compact: true }),
    el("p", { className: "muted small" }, "Line: likely. Shaded band: low to high. Dashed line: Safety Buffer."));

  const weekCards = el("div", { className: "week-cards" }, ...f.weeks.map((w) => el("div", { className: `week-card ${w.shortfall ?? "safe"}` },
    el("small", {}, `Week ${w.week} · ${shortDate(w.start)}`), el("strong", {}, rupees(w.closing.likely)), el("span", { className: "muted small" }, `${rupees(w.closing.low)} to ${rupees(w.closing.high)}`),
    w.shortfall ? severityPill(w.shortfall) : pill("good", "Above buffer"))));

  return el("div", { className: "stack" }, hero, el("div", { className: "kpi-grid" }, ...kpis),
    el("div", { className: "two-col" }, chartCard, riskCard), el("section", {}, el("h2", {}, "Projected closing cash by week"), weekCards));
}

function renderOverview() {
  const root = el("div");
  if (needShop(root)) return root;
  const out = el("div");
  const form = forecastForm({
    compact: true,
    onWorking: () => out.replaceChildren(skeleton()),
    onResult: (f) => out.replaceChildren(overviewView(f)),
    onError: (err) => showError(out, err),
  });
  root.append(el("section", { className: "control-bar" }, form), out);
  if (lastForecast) out.append(overviewView(lastForecast));
  else out.append(el("section", { className: "empty" }, el("h2", {}, "Enter your cash to see the next four weeks"), el("p", { className: "muted" }, "CashSight needs the cash you hold today and the least you want to keep (your Safety Buffer). Everything below is worked out from your records.")));
  return root;
}

function renderForecast() {
  const root = el("div");
  if (needShop(root)) return root;
  const out = el("div");
  const form = forecastForm({
    onWorking: () => out.replaceChildren(skeleton()),
    onResult: (f) => out.replaceChildren(forecastView(f)),
    onError: (err) => showError(out, err),
  });
  root.append(el("section", { className: "control-bar" }, form), out);
  if (lastForecast) out.append(forecastView(lastForecast));
  else out.append(el("section", { className: "empty" }, el("h2", {}, "No Forecast yet"), el("p", { className: "muted" }, "Enter your cash in hand and Safety Buffer above.")));
  return root;
}

function forecastView(f) {
  const hasFlows = f.weeks.every((w) => w.flows);
  const rows = f.weeks.map((w, i) => {
    const before = i === 0 ? f.openingCashPosition : f.weeks[i - 1].closing.likely;
    const net = w.closing.likely - before;
    return [`Week ${w.week}`, `${shortDate(w.start)} to ${shortDate(w.end)}`, rupees(w.closing.low), el("strong", {}, rupees(w.closing.likely)), rupees(w.closing.high),
      el("span", { className: net >= 0 ? "pos" : "neg" }, delta(net)), rupees(w.lowest.likely), w.shortfall ? severityPill(w.shortfall) : pill("good", "None")];
  });
  const flowRows = hasFlows ? f.weeks.map((w) => {
    const fl = w.flows;
    return [`Week ${w.week}`, rupees(fl.inflows.takings.likely), rupees(fl.inflows.repayments.likely), el("strong", { className: "pos" }, rupees(fl.inflows.total.likely)),
      rupees(fl.outflows.cashStock), rupees(fl.outflows.known.likely), el("strong", { className: "neg" }, rupees(fl.outflows.total.likely))];
  }) : [];
  const notes = f.notes.length ? el("ul", {}, ...f.notes.map((n) => el("li", {}, n))) : "";
  return el("div", { className: "stack" },
    el("section", { className: "chart-card" }, el("div", { className: "card-head" }, el("h2", {}, "Projected cash position"), el("span", { className: "chip" }, `Forecast made on ${shortDate(f.madeOn)}`)),
      el("p", { className: "muted" }, "Hover (or use the arrow keys) to read any day. The shaded band is the Low to High Range."), cashChart(f, { height: 380 }),
      isDemoShop(shop) ? el("p", { className: "muted small" }, "Demo data: made-up figures from the sample shop.") : ""),
    el("section", {}, el("h2", {}, "Weekly projected closing cash"),
      el("div", { className: "table-wrap" }, table(["Week", "Dates", "Low", "Likely", "High", "Change (likely)", "Lowest Point (likely)", "Shortfall"], rows))),
    hasFlows
      ? el("section", { className: "chart-card" }, el("div", { className: "card-head" }, el("h2", {}, "Cash in and cash out each week")),
          el("p", { className: "muted" }, "Likely case. Hover a week for the Low and High figures."), flowChart(f),
          el("div", { className: "table-wrap" }, table(["Week", "Cash sales", "Customer repayments", "Total in", "Daily cash stock buying", "Supplier dues and expenses", "Total out"], flowRows)))
      : el("section", {}, el("h2", {}, "Cash in and cash out"), el("p", { className: "notice" }, "This Forecast has no weekly inflow figures. Update the Forecast to see them.")),
    notes ? el("section", {}, el("h2", {}, "Notes"), notes) : "");
}

// --- Shortfall Alerts. A Shortfall is the server's call (ADR 0001); this page lays out its week, amount and cause, and shows Claude's wording only when asked. ---

const sevWords = {
  likely: { pill: "Serious: Likely Shortfall", meaning: "Even a typical week leaves you short of your Safety Buffer.", at: "likely" },
  possible: { pill: "Warning: Possible Shortfall", meaning: "Only a slow week leaves you short of your Safety Buffer.", at: "low" },
};

function reasonView(r) {
  const why = reasonOf(r);
  const top3 = r.biggest;
  const biggest = Math.max(1, ...top3.map((o) => o.amount));
  const payments = top3.length ? el("ul", { className: "pay-list" }, ...top3.map((o) => el("li", {},
    el("div", { className: "pay-line" }, el("span", {}, `${shortDate(o.date)} · ${o.label}`), el("strong", {}, rupees(o.amount))),
    el("div", { className: "pay-bar", style: `--w:${Math.round((o.amount / biggest) * 100)}%` }),
    o.overdue ? pill("bad", "Overdue") : "", o.expected ? pill("info", "Expected purchase, not yet bought") : ""))) : "";
  const text = why.kind === "carried"
    ? "Left over from the week before: this week starts already below your Safety Buffer, so any spending keeps it short."
    : why.kind === "payment"
      ? `The biggest payment due is ${rupees(why.payment.amount)} to ${why.payment.label.replace(/ \(overdue since [^)]*\)$/, "")}${why.payment.overdue ? ", which is already overdue" : ` on ${shortDate(why.payment.date)}`}${why.payment.expected ? " (stock you usually buy, not yet bought)" : ""}.`
      : "No single large payment stands out: cash falls as the week's spending outweighs what comes in.";
  return el("div", { className: "why" }, el("h3", {}, "Main reason"), el("p", {}, text), top3.length ? el("p", { className: "muted small" }, "Biggest payments due this week:") : "", payments);
}

function alertCard(r, f) {
  const sev = sevWords[r.severity];
  return el("section", { className: `alert-card sev-${r.severity}` },
    el("div", { className: "alert-head" },
      el("div", {}, el("strong", { className: "alert-week" }, `Week ${r.week}`), el("span", { className: "muted" }, ` ${shortDate(r.start)} to ${shortDate(r.end)}`)),
      pill(r.severity === "likely" ? "bad" : "warn", sev.pill)),
    el("div", { className: "alert-body" },
      el("div", { className: "alert-amount" },
        el("small", {}, "Expected shortfall"), el("strong", {}, rupees(r.shortBy)),
        el("span", { className: "muted" }, `below your Safety Buffer of ${rupees(f.safetyBuffer)}, at the ${sev.at} figure`)),
      el("div", { className: "alert-range" },
        el("small", {}, "Lowest cash this week"),
        el("div", { className: "mini-range" },
          ...[["Low", r.lowest.low], ["Likely", r.lowest.likely], ["High", r.lowest.high]].map(([n, v]) => el("div", { className: v < f.safetyBuffer ? "below" : "" }, el("span", {}, n), el("b", {}, rupees(v))))),
        el("p", { className: "muted small" }, sev.meaning)),
      reasonView(r)));
}

function alertsView(f) {
  const s = summarize(f);
  const tile = (label, value, kind) => el("div", { className: `tile tile-${kind}` }, el("small", {}, label), el("strong", {}, value));
  const cards = s.risks.length
    ? s.risks.map((r) => alertCard(r, f))
    : [el("section", { className: "alert-clear" }, el("div", { className: "clear-icon" }, icon("actual")), el("div", {}, el("h2", {}, "No Shortfall in the next four weeks"),
        el("p", { className: "muted" }, "Even the low figure stays above your Safety Buffer in all four weeks.")))];
  return el("div", { className: "stack" },
    el("section", { className: "alert-summary" }, el("div", { className: "tiles" },
      tile("Serious (Likely)", s.likelyCount, s.likelyCount ? "bad" : "good"), tile("Warnings (Possible)", s.possibleCount, s.possibleCount ? "warn" : "good"),
      tile("Weeks clear", 4 - s.risks.length, "good"), tile("Safety Buffer", rupees(f.safetyBuffer), "neutral")),
      el("p", { className: "muted small" }, `Forecast made on ${shortDate(f.madeOn)}. A Shortfall is a week whose lowest point is below your Safety Buffer, even if the week ends above it.`),
      isDemoShop(shop) ? el("p", { className: "muted small" }, "Demo data: made-up figures from the sample shop.") : ""),
    ...cards, explainSection(f));
}

function renderAlerts() {
  const root = el("div", { className: "stack" });
  if (needShop(root)) return root;
  const out = el("div");
  const form = forecastForm({
    onWorking: () => out.replaceChildren(skeleton()),
    onResult: (f) => out.replaceChildren(alertsView(f)),
    onError: (err) => showError(out, err),
  });
  root.append(el("section", { className: "control-bar" }, form), out);
  if (lastForecast) out.append(alertsView(lastForecast));
  else out.append(el("section", { className: "empty" }, el("h2", {}, "Make a Forecast to see your alerts"), el("p", { className: "muted" }, "Enter your cash in hand and Safety Buffer above.")));
  return root;
}

// --- Plain-words summary: standard wording, or Claude on request (never automatic) ---

function explainSection(f) {
  const out = el("div", { className: "explain-out" });
  const ask = (ai) => async () => {
    out.replaceChildren(el("p", { className: "muted" }, ai ? "Asking Claude…" : "Writing…"));
    try {
      const r = await call("POST", "/api/explain", { today: f.madeOn, cash: f.openingCashPosition, buffer: f.safetyBuffer, ai });
      out.replaceChildren(
        el("ul", { className: "explain-list" }, ...r.prompts.map((p) => el("li", {}, p))),
        el("p", { className: "explain-source" }, r.source === "claude" ? pill("info", "Worded by Claude") : pill("good", "Standard wording"),
          el("span", { className: "muted small" }, r.source === "claude" ? " Every number was checked against the Forecast." : " Written by CashSight, no AI.")),
        r.note ? el("p", { className: "notice" }, r.note) : "");
    } catch (err) { showError(out, err); }
  };
  return el("section", { className: "explain" }, el("h2", {}, "In plain words"),
    el("p", { className: "muted" }, "“Ask Claude” sends only the figures above (amounts, dates, supplier names), never your uploaded rows, to Anthropic. The standard wording stays on this computer and sends nothing."),
    el("p", {}, el("button", { type: "button", className: "primary", onclick: ask(false) }, "Standard wording"), el("button", { type: "button", onclick: ask(true) }, "Ask Claude to word it")), out);
}

// --- Scenarios and Forecast vs Actual ---

const showError = (out, err) => out.replaceChildren(el("div", { className: "error", role: "alert" }, err.message));

// --- Scenarios: two Forecasts from the server side by side. The server does the maths (/api/scenario); this page only compares and lays out. ---

function renderScenarios() {
  const root = el("div", { className: "stack" });
  if (needShop(root)) return root;
  let kind = "buy";
  const start = lastForecast?.madeOn ?? addDaysIso(shop.sales.to, 1); // the day the Forecast starts, as the server also chooses it
  const cash = el("input", { type: "number", required: true, id: "sc-cash", placeholder: "e.g. 45000", value: lastForecast?.openingCashPosition ?? "" });
  const buffer = el("input", { type: "number", min: 0, id: "sc-buffer", value: lastForecast?.safetyBuffer ?? 5000 });
  const amount = el("input", { type: "number", min: 1, id: "sc-amount", placeholder: "e.g. 30000" });
  const date = el("input", { type: "date", id: "sc-date", min: start, max: addDaysIso(start, 27), value: addDaysIso(start, 7) });
  const mode = el("select", { id: "sc-mode" }, el("option", { value: "cash" }, "Paid in cash"), el("option", { value: "credit" }, "Bought on credit"));
  const suppliers = shop.suppliers ?? [];
  const supplier = suppliers.length
    ? el("select", { id: "sc-supplier" }, ...suppliers.map((n) => el("option", { value: n }, n)))
    : el("input", { type: "text", id: "sc-supplier", placeholder: "exactly as in your records" });
  const days = el("input", { type: "number", min: 1, id: "sc-days", placeholder: "e.g. 10" });
  const field = (label, input, hint) => el("div", { className: "field" }, el("label", { htmlFor: input.id }, label, hint ? el("small", {}, " " + hint) : ""), input);
  const buyBox = el("div", { className: "scn-fields" }, field("Amount of stock (₹)", amount), field("Date of purchase", date, `${shortDate(start)} to ${shortDate(addDaysIso(start, 27))}`), field("How it is paid", mode));
  const delayBox = el("div", { className: "scn-fields", hidden: true }, field("Supplier", supplier, suppliers.length ? "bought from on credit" : ""), field("Pay it this many days later", days));
  const out = el("div");
  const pick = (k) => { kind = k; buyBox.hidden = k !== "buy"; delayBox.hidden = k !== "delay"; amount.required = k === "buy"; days.required = k === "delay"; };
  const seg = (k, label, text, checked) => el("label", { className: "seg" }, el("input", { type: "radio", name: "sc-kind", value: k, checked, onchange: () => pick(k) }), el("span", {}, el("strong", {}, label), el("small", {}, text)));
  amount.required = true;
  const go = el("button", { type: "submit" }, "Compare");
  const run = async (event) => {
    event.preventDefault();
    const scenario = kind === "buy"
      ? { kind: "buy", amount: Number(amount.value), date: date.value, mode: mode.value }
      : { kind: "delay", supplier: supplier.value, days: Number(days.value) };
    go.disabled = true; go.textContent = "Comparing…";
    out.replaceChildren(skeleton());
    try { out.replaceChildren(scenarioView(await call("POST", "/api/scenario", { cash: Number(cash.value), buffer: Number(buffer.value), scenario }))); }
    catch (err) { showError(out, err); }
    finally { go.disabled = false; go.textContent = "Compare"; }
  };
  root.append(el("section", {}, el("form", { className: "scn-form", onsubmit: run },
    el("h2", {}, "What if…?"), el("p", { className: "muted" }, "Nothing is saved or changed. This only compares your Forecast with a changed one."),
    el("div", { className: "seg-row", role: "radiogroup", ariaLabel: "Scenario" }, seg("buy", "Extra purchase", "Buy more stock on a date", true), seg("delay", "Delay a supplier payment", "Pay a supplier later")),
    buyBox, delayBox,
    el("div", { className: "scn-base" }, field("Cash in hand today (₹)", cash, "your Opening Cash Position"), field("Safety Buffer (₹)", buffer)),
    el("p", {}, go))), out);
  return root;
}

function scenarioView(r) {
  const cmp = compareScenario(r.base, r.after);
  const label = scenarioLabel(r.scenario, rupees, shortDate);
  const worse = cmp.direction < 0, better = cmp.direction > 0;
  const kindClass = cmp.unchanged ? "same" : worse ? "worse" : better ? "better" : "same";
  const change = (n) => (n === 0 ? "No change" : (n > 0 ? "+" : "-") + rupees(Math.abs(n)));
  const card = (name, now, after, delta, goodWhenUp = true) => {
    const tone = delta === 0 ? "same" : (delta > 0) === goodWhenUp ? "better" : "worse";
    return el("div", { className: `impact impact-${tone}` }, el("small", {}, name),
      el("div", { className: "impact-vals" }, el("span", { className: "muted" }, rupees(now)), el("span", { className: "arrow", "aria-hidden": "true" }, "→"), el("strong", {}, rupees(after))),
      el("span", { className: `delta delta-${tone}` }, (delta === 0 ? "" : delta > 0 ? "▲ " : "▼ ") + change(delta)));
  };
  const domain = cashDomain([r.base, r.after]);
  const rows = cmp.rows.map((w) => [`Week ${w.week}`, rupees(w.closingNow), rupees(w.closingAfter), el("span", { className: w.closingDelta < 0 ? "neg" : w.closingDelta > 0 ? "pos" : "muted" }, change(w.closingDelta)),
    rupees(w.lowestNow), rupees(w.lowestAfter), el("span", { className: w.lowestDelta < 0 ? "neg" : w.lowestDelta > 0 ? "pos" : "muted" }, change(w.lowestDelta)),
    w.shortNow ? severityPill(w.shortNow) : pill("good", "None"), w.shortAfter ? severityPill(w.shortAfter) : pill("good", "None")]);
  return el("div", { className: "stack" },
    el("section", { className: `verdict verdict-${kindClass}` }, el("div", { className: "card-head" }, el("h2", {}, label), pill(cmp.unchanged ? "info" : worse ? "bad" : better ? "good" : "info", cmp.unchanged ? "No change" : worse ? "Makes cash tighter" : better ? "Improves cash" : "Same lowest point")),
      el("p", { className: "verdict-text" }, scenarioHeadline(cmp, rupees)),
      el("div", { className: "impact-grid" },
        card("Closing cash, end of Week 4", cmp.closing.now, cmp.closing.after, cmp.closing.delta),
        card("Lowest cash point (likely)", cmp.lowest.now, cmp.lowest.after, cmp.lowest.delta),
        el("div", { className: `impact impact-${cmp.shortfalls.delta === 0 ? "same" : cmp.shortfalls.delta > 0 ? "worse" : "better"}` }, el("small", {}, "Weeks below your Safety Buffer"),
          el("div", { className: "impact-vals" }, el("span", { className: "muted" }, `${cmp.shortfalls.now} of 4`), el("span", { className: "arrow", "aria-hidden": "true" }, "→"), el("strong", {}, `${cmp.shortfalls.after} of 4`)),
          el("span", { className: `delta delta-${cmp.shortfalls.delta === 0 ? "same" : cmp.shortfalls.delta > 0 ? "worse" : "better"}` }, cmp.shortfalls.delta === 0 ? "No change" : `${cmp.shortfalls.delta > 0 ? "▲ " : "▼ "}${Math.abs(cmp.shortfalls.delta)} week${Math.abs(cmp.shortfalls.delta) === 1 ? "" : "s"}`))),
      r.after.notes.filter((n) => /Scenario/.test(n)).map((n) => el("p", { className: "notice" }, n))),
    el("div", { className: "side-by-side" },
      el("section", { className: "chart-card" }, el("div", { className: "card-head" }, el("h2", {}, "Original Forecast"), pill("info", "Unchanged")), cashChart(r.base, { height: 300, compact: true, domain })),
      el("section", { className: "chart-card alt" }, el("div", { className: "card-head" }, el("h2", {}, "With this scenario"), pill(worse ? "bad" : better ? "good" : "info", "Adjusted")), cashChart(r.after, { height: 300, compact: true, domain, tone: "alt" }))),
    el("p", { className: "muted small" }, "Both charts use the same scale. Line: likely. Shaded band: low to high. Dashed line: Safety Buffer."),
    cmp.unchanged ? "" : el("section", { className: "chart-card" }, el("h2", {}, "Change in closing cash, week by week"), el("p", { className: "muted" }, "Adjusted minus original, at the likely figure."), deltaChart(cmp.rows)),
    el("section", {}, el("h2", {}, "Week by week"), el("div", { className: "table-wrap" }, table(["Week", "Closing now", "Closing after", "Change", "Lowest now", "Lowest after", "Change", "Shortfall now", "Shortfall after"], rows))));
}

// --- Forecast vs Actual. The server makes the check (/api/forecast) and the Replay score (/api/replay); this page only shows them. ---

let checks = []; // the checks made in this visit, oldest first; cleared when a different shop is loaded
let checksFor = "";

function renderActual() {
  const root = el("div", { className: "stack" });
  if (needShop(root)) return root;
  const key = `${shop.name}|${shop.sales.from}|${shop.sales.to}|${shop.sales.rows}`;
  if (key !== checksFor) { checks = []; checksFor = key; }
  const date = el("input", { type: "date", required: true, id: "fa-date", min: lastForecast ? addDaysIso(lastForecast.madeOn, 1) : undefined, max: lastForecast ? addDaysIso(lastForecast.madeOn, 27) : undefined });
  const cash = el("input", { type: "number", required: true, id: "fa-cash", placeholder: "what you really have" });
  const buffer = el("input", { type: "number", min: 0, id: "fa-buffer", value: lastForecast?.safetyBuffer ?? 5000 });
  const result = el("div"), history = el("div");
  const showHistory = () => history.replaceChildren(...(checks.length ? [historyView(checks)] : []));
  const field = (label, input, hint) => el("div", { className: "field" }, el("label", { htmlFor: input.id }, label, hint ? el("small", {}, " " + hint) : ""), input);
  const chips = lastForecast ? el("div", { className: "chips" }, el("span", { className: "muted small" }, "Pick a day from your last Forecast:"),
    ...lastForecast.weeks.map((w) => el("button", { type: "button", className: "chip-btn", onclick: () => { date.value = w.end; cash.focus(); } }, `End of Week ${w.week} (${shortDate(w.end)})`))) : "";
  const go = el("button", { type: "submit" }, "Check");
  const run = async (event) => {
    event.preventDefault();
    go.disabled = true; go.textContent = "Checking…";
    try {
      const data = await call("POST", "/api/forecast", { today: date.value, cash: Number(cash.value), buffer: Number(buffer.value) });
      lastForecast = data.forecast;
      paintTopbar();
      if (data.forecastVsActual) {
        const v = data.forecastVsActual;
        checks = [...checks.filter((c) => c.expected.date !== v.expected.date), v].sort((a, b) => a.expected.date.localeCompare(b.expected.date));
        result.replaceChildren(checkView(v));
      } else {
        result.replaceChildren(el("section", { className: "empty" }, el("h2", {}, "Nothing to compare with yet"),
          el("p", { className: "muted" }, `No earlier Forecast in this visit covers ${shortDate(date.value)}. To check it: make a Forecast on the Cash Flow Forecast page, then come back and enter your real cash for a later day inside its four weeks.`),
          el("p", {}, el("a", { className: "cta", href: "/forecast" }, "Make a Forecast")),
          el("p", { className: "muted small" }, "A fresh Forecast was made from the cash you entered, so it can be checked later.")));
      }
      showHistory();
    } catch (err) { showError(result, err); }
    finally { go.disabled = false; go.textContent = "Check"; }
  };
  root.append(el("section", {}, el("form", { onsubmit: run },
    el("h2", {}, "Check your cash against an earlier Forecast"),
    el("p", { className: "muted" }, "Enter the cash you really have on a later day. CashSight compares it with the Range an earlier Forecast gave for that day, then makes a fresh Forecast from it."),
    el("div", { className: "scn-fields" }, field("Date", date, "a day after an earlier Forecast"), field("Cash in hand that day (₹)", cash), field("Safety Buffer (₹)", buffer)),
    chips, el("p", {}, go))), result, history, replaySection());
  if (shop.forecastsThisSession === 0) result.append(el("p", { className: "notice" }, "No Forecast has been made yet in this visit. ", el("a", { href: "/forecast" }, "Make one first"), ", then come back with your real cash for a later day."));
  showHistory();
  return root;
}

function checkView(v) {
  const vr = variance({ actual: v.actual, expected: v.expected, verdict: v.verdict, by: v.by });
  const words = { within: ["good", "Within the expected Range", "Your cash was inside the Range the Forecast gave."], above: ["warn", `Above the Range by ${rupees(v.by)}`, "You had more cash than even the high figure expected."], below: ["bad", `Below the Range by ${rupees(v.by)}`, "You had less cash than even the low figure expected."] }[v.verdict];
  const tile = (label, value, sub, kind = "") => el("div", { className: `tile ${kind ? `tile-${kind}` : ""}` }, el("small", {}, label), el("strong", {}, value), sub ? el("span", { className: "muted small" }, sub) : "");
  const pctText = vr.percent === null ? "" : `${vr.percent >= 0 ? "+" : ""}${vr.percent.toFixed(1)}% of the likely figure`;
  return el("section", { className: `verdict verdict-${v.verdict === "within" ? "better" : v.verdict === "below" ? "worse" : "warn"}` },
    el("div", { className: "card-head" }, el("h2", {}, words[1]), pill(words[0], v.verdict === "within" ? "Within Range" : v.verdict === "above" ? "Above Range" : "Below Range")),
    el("p", { className: "verdict-text" }, `${words[2]} The Forecast made on ${shortDate(v.madeOn)} expected ${rupees(v.expected.low)} to ${rupees(v.expected.high)} for ${shortDate(v.expected.date)}.`),
    el("div", { className: "tiles" },
      tile("Forecast (likely)", rupees(v.expected.likely), `Range ${rupees(v.expected.low)} to ${rupees(v.expected.high)}`),
      tile("Actual", rupees(v.actual), `on ${shortDate(v.expected.date)}`),
      tile("Variance from likely", `${vr.amount >= 0 ? "+" : "-"}${rupees(Math.abs(vr.amount))}`, pctText, vr.amount === 0 ? "" : vr.amount > 0 ? "good" : "bad"),
      tile("Outside the Range by", rupees(v.by), v.verdict === "within" ? "inside the Range" : v.verdict === "above" ? "above the high figure" : "below the low figure", v.by === 0 ? "good" : v.verdict === "below" ? "bad" : "warn")),
    el("p", { className: "muted small" }, "A fresh Forecast was also made from your figure."));
}

function historyView(list) {
  const t = checkTally(list);
  const rows = list.map((c) => { const vr = variance(c); return [shortDate(c.expected.date), shortDate(c.madeOn), `${rupees(c.expected.low)} / ${rupees(c.expected.likely)} / ${rupees(c.expected.high)}`, rupees(c.actual),
    el("span", { className: vr.amount >= 0 ? "pos" : "neg" }, `${vr.amount >= 0 ? "+" : "-"}${rupees(Math.abs(vr.amount))}`), pill(c.verdict === "within" ? "good" : c.verdict === "below" ? "bad" : "warn", c.verdict === "within" ? "Within" : c.verdict === "above" ? "Above" : "Below")]; });
  return el("section", { className: "chart-card" }, el("div", { className: "card-head" }, el("h2", {}, "Forecast vs actual, this visit"), pill(t.within === t.total ? "good" : "info", `${t.within} of ${t.total} within the Range`)),
    el("p", { className: "muted" }, "Each bar is the Range an earlier Forecast gave for a day; the dot is the cash you really had. Checks are kept for this visit only."),
    rangeChart(list), el("div", { className: "table-wrap" }, table(["Day checked", "Forecast made", "Forecast low / likely / high", "Actual", "Variance from likely", "Result"], rows)));
}

function replaySection() {
  const box = el("div");
  const head = el("div", { className: "card-head" }, el("h2", {}, "Historical accuracy (Replay)"));
  const intro = el("p", { className: "muted" }, "Replay makes a Forecast every Monday using only the records known that morning, then scores it against your real cash readings. The Hit Rate is the share of days your real cash fell inside the Range.");
  if (!shop.hasRealCashPositions) {
    return el("section", { className: "chart-card" }, head, intro, el("p", { className: "notice" }, "This shop has no real cash readings, so Replay cannot score anything. Add a cash positions file (date, amount) on the ", el("a", { href: "/upload" }, "Data Upload"), " page."));
  }
  const buffer = el("input", { type: "number", min: 0, id: "rp-buffer", value: lastForecast?.safetyBuffer ?? 5000 });
  const go = el("button", { type: "button", className: "primary" }, "Run Replay");
  go.onclick = async () => {
    go.disabled = true; go.textContent = "Replaying…"; box.replaceChildren(skeleton());
    try { box.replaceChildren(replayView(await call("POST", "/api/replay", { buffer: Number(buffer.value) }))); }
    catch (err) { showError(box, err); }
    finally { go.disabled = false; go.textContent = "Run Replay"; }
  };
  return el("section", { className: "chart-card" }, head, intro,
    el("div", { className: "inline-form replay-form" }, el("div", { className: "field" }, el("label", { htmlFor: "rp-buffer" }, "Safety Buffer (₹)"), buffer), el("div", { className: "actions" }, go)), box);
}

function replayView(r) {
  const res = r.result;
  const rows = r.verdicts.map((v) => {
    const mark = markValue(v.mark);
    const atMost = /at most/.test(v.mark);
    const kind = v.pass === null ? "info" : v.pass ? "good" : "bad";
    const meter = el("div", { className: `meter meter-${kind}`, role: "img", ariaLabel: v.value === null ? "No data" : `${Math.round(v.value * 100)} percent` },
      el("div", { className: "meter-fill", style: `--w:${v.value === null ? 0 : Math.round(v.value * 100)}%` }), mark === null ? "" : el("div", { className: "meter-mark", style: `--m:${Math.round(mark * 100)}%`, title: `Pass mark: ${v.mark}` }));
    return el("div", { className: "verdict-row" }, el("div", { className: "verdict-name" }, el("strong", {}, v.label), el("span", { className: "muted small" }, `Pass mark: ${v.mark}`)), meter,
      el("div", { className: "verdict-val" }, el("strong", {}, v.value === null ? "n/a" : `${Math.round(v.value * 100)}%`), pill(kind, v.pass === null ? "Not enough data" : v.pass ? "Passes" : atMost ? "Too many" : "Below mark")));
  });
  return el("div", {}, el("div", { className: "tiles" },
    el("div", { className: "tile" }, el("small", {}, "Forecasts scored"), el("strong", {}, res.forecasts)),
    el("div", { className: "tile" }, el("small", {}, "Real dips below buffer"), el("strong", {}, res.realDips)),
    el("div", { className: "tile" }, el("small", {}, "Likely warnings"), el("strong", {}, res.likelyWarnings), el("span", { className: "muted small" }, `${res.likelyFalseAlarms} False Alarm${res.likelyFalseAlarms === 1 ? "" : "s"}`)),
    el("div", { className: "tile" }, el("small", {}, "Possible warnings"), el("strong", {}, res.possibleWarnings), el("span", { className: "muted small" }, `${res.possibleFalseAlarms} False Alarm${res.possibleFalseAlarms === 1 ? "" : "s"}`))),
    el("div", { className: "verdicts" }, ...rows),
    el("p", { className: "muted small" }, `Scored with a Safety Buffer of ${rupees(r.safetyBuffer)}. The tick on each bar is its pass mark. A False Alarm is a warning for a week in which real cash never went below the buffer.`));
}

// Each page has its own address (/upload, /forecast, ...). Clicking a link changes the address without reloading, so a Forecast is kept between pages.
addEventListener("popstate", route);
addEventListener("click", (e) => {
  const a = e.target.closest?.("a[href^='/']");
  if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || a.target) return;
  const id = a.getAttribute("href").slice(1);
  if (!PAGES.some((p) => p.id === id)) return;
  e.preventDefault();
  if (location.pathname !== a.getAttribute("href")) history.pushState({}, "", a.getAttribute("href"));
  route();
  scrollTo(0, 0);
});

// Cards lean gently towards the pointer (skipped for visitors who ask for reduced motion).
if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
  let card = null;
  addEventListener("pointermove", (e) => {
    const next = e.target.closest?.(".tilt");
    if (card && card !== next) { card.style.removeProperty("--rx"); card.style.removeProperty("--ry"); }
    card = next;
    if (!card) return;
    const r = card.getBoundingClientRect();
    card.style.setProperty("--rx", `${(((e.clientY - r.top) / r.height) - 0.5) * -4}deg`);
    card.style.setProperty("--ry", `${(((e.clientX - r.left) / r.width) - 0.5) * 5}deg`);
  }, { passive: true });
}
route();

// On the public site, a visitor can end their visit, which deletes their shop from the server's memory.
call("GET", "/api/mode").then((mode) => {
  if (mode.public) document.getElementById("sidebar-foot").append(el("form", { method: "post", action: "/logout" }, el("button", { type: "submit", title: "Log out and delete my data" }, "Log out and delete my data")));
  addChat(mode.chat);
}).catch(() => {});

// The chat helper: it explains and runs read-only forecasts through the server; the page shows its words as plain text.
function addChat(enabled) {
  const turns = [];
  const log = el("div", { className: "chat-log", role: "log", ariaLive: "polite" });
  const add = (who, text) => log.append(el("p", { className: `chat-${who}` }, text));
  const input = el("input", { type: "text", maxLength: 1000, placeholder: "Ask about CashSight or your forecast", ariaLabel: "Your message" });
  const send = el("button", { type: "submit" }, "Send");
  const ask = async (text) => {
    if (!text.trim() || send.disabled) return;
    add("you", text); turns.push({ role: "user", content: text }); input.value = ""; send.disabled = true;
    const waiting = el("p", { className: "chat-bot muted" }, "Thinking…"); log.append(waiting);
    try {
      const r = await call("POST", "/api/chat", { messages: turns });
      waiting.remove(); add("bot", r.reply); turns.push({ role: "assistant", content: r.reply });
    } catch (err) {
      waiting.remove(); turns.pop(); add("error", err.message);
    }
    send.disabled = false; log.scrollTop = log.scrollHeight; input.focus();
  };
  const suggestions = ["What does Likely Shortfall mean?", "How do I upload my records?", "Make a forecast with ₹45,000 cash in hand and a ₹5,000 buffer"]
    .map((q) => el("button", { type: "button", className: "chat-chip", onclick: () => ask(q) }, q));
  const panel = el("section", { className: "chat-panel", hidden: true },
    el("h2", {}, "CashSight helper"),
    el("p", { className: "muted" }, "It explains and runs read-only forecasts. It cannot change your data, and it is not financial advice."),
    log, el("div", { className: "chat-chips" }, ...suggestions),
    el("form", { onsubmit: (e) => { e.preventDefault(); ask(input.value); } }, input, send));
  const toggle = el("button", { type: "button", className: "chat-toggle", onclick: () => { panel.hidden = !panel.hidden; if (!panel.hidden) input.focus(); } }, enabled ? "Ask the helper" : "Helper: not switched on yet");
  toggle.disabled = !enabled;
  if (!enabled) toggle.title = "The assistant is switched on once an Anthropic API key is added to the site.";
  add("bot", "Hello! Ask me what a word means, how to upload your records, or to run a forecast on your shop.");
  document.body.append(panel, toggle);
}
