// CashSight dashboard shell. Plain JavaScript; every number on screen comes from the server (ADR 0001).
const PAGES = [
  { id: "upload", label: "Upload", render: renderUpload },
  { id: "forecast", label: "Forecast", render: renderForecast },
  { id: "alerts", label: "Shortfall Alerts", render: renderAlerts },
  { id: "scenarios", label: "Scenarios", render: renderScenarios },
  { id: "actual", label: "Forecast vs Actual", render: renderActual },
];
const FILES = [
  { key: "sales", label: "Sales", required: true, hint: "date, amount, mode (cash / upi / udhaar)" },
  { key: "purchases", label: "Purchases", required: true, hint: "date, supplier, amount, mode (cash / credit)" },
  { key: "supplierPayments", label: "Supplier payments", required: true, hint: "date, supplier, amount" },
  { key: "suppliers", label: "Suppliers", hint: "supplier, credit_days (otherwise 30 Credit Days)" },
  { key: "customerRepayments", label: "Customer repayments", hint: "date, amount" },
  { key: "fixedExpenses", label: "Fixed expenses", hint: "name, amount, every (monthly / weekly), day" },
  { key: "cashPositions", label: "Cash positions", hint: "date, amount (real cash readings, for Replay)" },
];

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
const refreshShop = async () => {
  shop = await call("GET", "/api/shop");
  document.getElementById("shopline").textContent = shop.loaded
    ? `${shop.name}: ${shop.sales.rows} sales, ${shop.sales.from} to ${shop.sales.to}`
    : "No shop loaded.";
};

function renderNav(current) {
  const nav = document.getElementById("nav");
  nav.replaceChildren(...PAGES.map((p) => {
    if (!p.render) return el("span", { title: "Coming in the next step" }, p.label);
    const a = el("a", { href: `/${p.id}` }, p.label);
    if (p.id === current) a.setAttribute("aria-current", "page");
    return a;
  }));
}

async function route() {
  const id = location.pathname.replace(/^\//, "") || "upload";
  const page = PAGES.find((p) => p.id === id && p.render) ?? PAGES[0];
  renderNav(page.id);
  await refreshShop();
  document.getElementById("page").replaceChildren(page.render());
}

function renderUpload() {
  const root = el("div");
  const message = el("div");
  const show = (kind, ...kids) => message.replaceChildren(el("div", { className: kind, role: kind === "error" ? "alert" : "status" }, ...kids));

  const done = async (r, title) => {
    await refreshShop();
    const list = (r.defaults ?? []).length ? el("ul", {}, ...r.defaults.map((d) => el("li", {}, d))) : "";
    const skipped = r.ignoredSheets?.length ? el("p", {}, `Sheets not used (name did not match a file): ${r.ignoredSheets.join(", ")}.`) : "";
    show("notice", el("strong", {}, title), " ", `${r.sales.rows} sales rows, ${r.sales.from} to ${r.sales.to}.`, list, skipped);
  };
  const guard = (fn) => async () => {
    try { await fn(); } catch (err) { show("error", err.message); }
  };

  const sample = el("section", {}, el("h2", {}, "Try it with made-up data"),
    el("button", { type: "button", onclick: guard(async () => done(await call("POST", "/api/shop/sample"), "Sample shop loaded.")) }, "Load the sample shop"));

  const name = el("input", { type: "text", maxLength: 60, placeholder: "Uploaded shop" });
  const inputs = {};
  const rows = FILES.flatMap((f) => {
    inputs[f.key] = el("input", { type: "file", accept: ".csv,text/csv" });
    return [el("label", {}, f.label, f.required ? " (required) " : " (optional) ", el("small", {}, f.hint)), inputs[f.key]];
  });
  const workbookInput = el("input", { type: "file", accept: ".xlsx" });
  const send = el("button", { type: "button", onclick: guard(async () => {
    const files = {};
    for (const f of FILES) {
      const file = inputs[f.key].files[0];
      if (file) files[f.key] = await file.text();
    }
    const book = workbookInput.files[0];
    const workbook = book ? toBase64(await book.arrayBuffer()) : undefined;
    const r = await call("POST", "/api/shop/upload", { name: name.value || undefined, files, workbook });
    await done(r, "Records uploaded.");
  }) }, "Upload");
  const clear = el("button", { type: "button", onclick: guard(async () => {
    await call("POST", "/api/shop/clear");
    await refreshShop();
    show("notice", "The shop was discarded from memory.");
  }) }, "Discard the shop");

  const form = el("section", {}, el("h2", {}, "Upload your records (CSV)"),
    el("p", { className: "muted" }, "Kept in memory on this computer only; nothing is saved or sent anywhere. Or use one Excel workbook (.xlsx) whose sheets are named like the files below."),
    el("label", {}, "Shop name"), name,
    el("label", {}, "Excel workbook (.xlsx) ", el("small", {}, "sheets named Sales, Purchases, Supplier Payments, Customer Repayments, Suppliers, Fixed Expenses, Cash Positions")), workbookInput,
    el("p", { className: "muted" }, "…or CSV files:"), ...rows, el("p", {}, send, clear));

  root.append(sample, form, message);
  return root;
}

// --- Forecast and Shortfall Alerts. The server computes every figure; this only lays them out. ---

let lastForecast = null; // the most recent answer, shared by the Forecast and Shortfall Alerts pages

const rupees = (n) => (n < 0 ? "-" : "") + "₹" + Math.abs(n).toLocaleString("en-IN");
const range = (r) => `${rupees(r.low)} / ${rupees(r.likely)} / ${rupees(r.high)}`;
const shortfallName = { likely: "Likely Shortfall", possible: "Possible Shortfall" };

function table(head, rows) {
  return el("table", {}, el("thead", {}, el("tr", {}, ...head.map((h) => el("th", {}, h)))),
    el("tbody", {}, ...rows.map((r) => el("tr", {}, ...r.map((c) => el("td", {}, c))))));
}

function needShop(root) {
  if (shop.loaded) return false;
  root.append(el("p", { className: "notice" }, "No shop is loaded yet. ", el("a", { href: "/upload" }, "Load the sample shop or upload records"), " first."));
  return true;
}

function renderForecast() {
  const root = el("div");
  if (needShop(root)) return root;
  const cash = el("input", { type: "number", required: true, value: lastForecast?.openingCashPosition ?? "" });
  const buffer = el("input", { type: "number", min: 0, value: lastForecast?.safetyBuffer ?? 5000 });
  const out = el("div");
  const run = async (event) => {
    event.preventDefault();
    try {
      const data = await call("POST", "/api/forecast", { cash: Number(cash.value), buffer: Number(buffer.value) });
      lastForecast = data.forecast;
      out.replaceChildren(forecastView(data.forecast));
    } catch (err) {
      out.replaceChildren(el("div", { className: "error", role: "alert" }, err.message));
    }
  };
  const form = el("form", { onsubmit: run }, el("h2", {}, "Four-week Forecast"),
    el("label", {}, "Cash in hand today (₹) ", el("small", {}, "your Opening Cash Position")), cash,
    el("label", {}, "Safety Buffer (₹) ", el("small", {}, "the least cash you want to keep")), buffer,
    el("p", {}, el("button", { type: "submit" }, "Make the Forecast")));
  root.append(el("section", {}, form), out);
  if (lastForecast) out.append(forecastView(lastForecast));
  return root;
}

function forecastView(f) {
  const rows = f.weeks.map((w, i) => {
    const before = i === 0 ? f.openingCashPosition : f.weeks[i - 1].closing.likely;
    return [`Week ${w.week}`, `${w.start} to ${w.end}`, range(w.closing), rupees(w.closing.likely - before), range(w.lowest), shortfallName[w.shortfall] ?? "None"];
  });
  const notes = f.notes.length ? el("ul", {}, ...f.notes.map((n) => el("li", {}, n))) : "";
  return el("section", {}, el("h2", {}, `Forecast made on ${f.madeOn}`),
    statsView(f), chart3d(f),
    el("p", { className: "muted" }, "Figures are low / likely / high. Net change is the likely Cash Position at week end minus the week before."),
    el("div", { className: "table-wrap" }, table(["Week", "Dates", "Cash Position at week end", "Net change (likely)", "Lowest Point", "Shortfall"], rows)),
    notes ? el("h3", {}, "Notes") : "", notes);
}

// Headline figures, picked from the server's Forecast (nothing is calculated here).
function statsView(f) {
  const lowest = f.weeks.reduce((a, w) => (w.lowest.likely < a.lowest.likely ? w : a));
  const flagged = f.weeks.filter((w) => w.shortfall).length;
  const stat = (label, value, kind = "") => el("div", { className: `stat ${kind}` }, el("small", {}, label), el("strong", {}, value));
  return el("div", { className: "stats" },
    stat("Cash in hand today", rupees(f.openingCashPosition)),
    stat("Safety Buffer", rupees(f.safetyBuffer)),
    stat(`Lowest Point (Week ${lowest.week})`, rupees(lowest.lowest.likely), lowest.lowest.likely < f.safetyBuffer ? "bad" : "good"),
    stat("Weeks with a Shortfall", `${flagged} of ${f.weeks.length}`, flagged ? "bad" : "good"));
}

// A 3D block per week: its top is the likely Lowest Point; the dashed outline reaches the high figure.
// Blocks stand on the lowest figure shown, so weeks below ₹0 are still visible; a line marks ₹0.
function chart3d(f) {
  const top = Math.max(1, f.safetyBuffer, ...f.weeks.map((w) => w.lowest.high));
  const bottom = Math.min(0, ...f.weeks.map((w) => w.lowest.likely)) * 1.15;
  const px = (n) => `${Math.round(((n - bottom) / (top - bottom)) * 200) + 6}px`;
  const floor = el("div", { className: "floor" }, el("div", { className: "ground" }));
  const plane = el("div", { className: "buffer-plane" }, el("span", {}, `Safety Buffer ${rupees(f.safetyBuffer)}`));
  plane.style.setProperty("--h", px(f.safetyBuffer));
  if (bottom < 0) {
    const zero = el("div", { className: "zero-plane" }, el("span", {}, "₹0"));
    zero.style.setProperty("--h", px(0));
    floor.append(zero);
  }
  f.weeks.forEach((w, i) => {
    const bar = el("div", { className: `bar3d ${w.shortfall ?? "safe"}` }, el("i", { className: "f" }), el("i", { className: "s" }), el("i", { className: "t" }));
    bar.style.setProperty("--h", px(w.lowest.likely));
    bar.style.setProperty("--d", `${i * 0.12}s`);
    const ghost = el("div", { className: "ghost" }); ghost.style.setProperty("--h", px(w.lowest.high));
    const val = el("div", { className: "val" }, rupees(w.lowest.likely)); val.style.setProperty("--h", px(w.lowest.likely));
    floor.append(el("div", { className: "col" }, ghost, bar, val, el("div", { className: "wk" }, `Week ${w.week}`)));
  });
  floor.append(plane);
  const key = (c, t) => { const b = el("b"); b.style.background = c; return el("span", {}, b, t); };
  return el("div", {}, el("div", { className: "chart3d", role: "img", ariaLabel: "Lowest Point of each week compared with the Safety Buffer; the same figures are in the table below." }, floor),
    el("div", { className: "legend3d" }, key("#3fbf8f", "No Shortfall"), key("#f3a93b", "Possible Shortfall"), key("#ef6a5b", "Likely Shortfall"), el("span", {}, "Dashed outline: high figure")));
}

function renderAlerts() {
  const root = el("div");
  if (needShop(root)) return root;
  if (!lastForecast) {
    root.append(el("p", { className: "notice" }, "Make a Forecast first: ", el("a", { href: "/forecast" }, "go to Forecast"), "."));
    return root;
  }
  const f = lastForecast;
  const flagged = f.weeks.filter((w) => w.shortfall);
  root.append(el("h2", {}, "Shortfall Alerts"),
    el("p", { className: "muted" }, `Forecast made on ${f.madeOn}, Safety Buffer ${rupees(f.safetyBuffer)}.`));
  root.append(explainSection(f));
  if (flagged.length === 0) {
    root.append(el("section", {}, "No Shortfall in the next four weeks: even the low figure stays above the Safety Buffer."));
    return root;
  }
  for (const w of flagged) {
    const cause = w.carriedOver ? "Carried-over Shortfall: the week starts already below the Safety Buffer." : "Caused by this week's own payments.";
    const big = w.outflows.slice(0, 3).map((o) => el("li", {}, `${o.date}: ${rupees(o.amount)} ${o.label}${o.overdue ? " (overdue)" : ""}${o.expected ? " (expected purchase)" : ""}`));
    root.append(el("section", { className: w.shortfall === "likely" ? "alert-likely" : "alert-possible" },
      el("h3", {}, `Week ${w.week} (${w.start} to ${w.end}): ${shortfallName[w.shortfall]}`),
      el("p", {}, `Lowest Point ${range(w.lowest)}. At the ${w.shortfall === "likely" ? "likely" : "low"} figure you would be ${rupees(w.shortBy)} below the Safety Buffer.`),
      el("p", { className: "muted" }, cause),
      big.length ? el("div", {}, "Biggest payments due:", el("ul", {}, ...big)) : ""));
  }
  return root;
}

// --- Plain-words summary: standard wording, or Claude on request ---

function explainSection(f) {
  const out = el("div");
  const ask = (ai) => async () => {
    out.replaceChildren(el("p", { className: "muted" }, ai ? "Asking Claude…" : "Writing…"));
    try {
      const r = await call("POST", "/api/explain", { today: f.madeOn, cash: f.openingCashPosition, buffer: f.safetyBuffer, ai });
      out.replaceChildren(
        el("ul", {}, ...r.prompts.map((p) => el("li", {}, p))),
        el("p", { className: "muted" }, r.source === "claude" ? "Worded by Claude. Every number was checked against the Forecast." : "Standard wording (no AI)."),
        r.note ? el("p", { className: "notice" }, r.note) : "");
    } catch (err) { showError(out, err); }
  };
  return el("section", {}, el("h3", {}, "In plain words"),
    el("p", { className: "muted" }, "“Ask Claude” sends only the figures above (amounts, dates, supplier names), never your uploaded rows, to Anthropic. The standard wording stays on this computer."),
    el("p", {}, el("button", { type: "button", onclick: ask(false) }, "Standard wording"), el("button", { type: "button", onclick: ask(true) }, "Ask Claude to word it")), out);
}

// --- Scenarios and Forecast vs Actual ---

const field = (label, input, hint) => [el("label", {}, label, hint ? el("small", {}, " " + hint) : ""), input];
const showError = (out, err) => out.replaceChildren(el("div", { className: "error", role: "alert" }, err.message));

function renderScenarios() {
  const root = el("div");
  if (needShop(root)) return root;
  const cash = el("input", { type: "number", required: true, value: lastForecast?.openingCashPosition ?? "" });
  const buffer = el("input", { type: "number", min: 0, value: lastForecast?.safetyBuffer ?? 5000 });
  const kind = el("select", {}, el("option", { value: "buy" }, "Buy stock"), el("option", { value: "delay" }, "Pay a supplier later"));
  const amount = el("input", { type: "number", min: 1 });
  const date = el("input", { type: "date" });
  const mode = el("select", {}, el("option", { value: "cash" }, "Cash"), el("option", { value: "credit" }, "On credit"));
  const supplier = el("input", { type: "text" });
  const days = el("input", { type: "number", min: 1 });
  const buyBox = el("div", {}, ...field("Amount (₹)", amount), ...field("Date of purchase", date), ...field("Paid", mode));
  const delayBox = el("div", { hidden: true }, ...field("Supplier", supplier, "exactly as in your records"), ...field("Days later", days));
  kind.onchange = () => { buyBox.hidden = kind.value !== "buy"; delayBox.hidden = kind.value !== "delay"; };
  const out = el("div");
  const run = async (event) => {
    event.preventDefault();
    const scenario = kind.value === "buy"
      ? { kind: "buy", amount: Number(amount.value), date: date.value, mode: mode.value }
      : { kind: "delay", supplier: supplier.value, days: Number(days.value) };
    try {
      out.replaceChildren(scenarioView(await call("POST", "/api/scenario", { cash: Number(cash.value), buffer: Number(buffer.value), scenario })));
    } catch (err) { showError(out, err); }
  };
  root.append(el("section", {}, el("form", { onsubmit: run }, el("h2", {}, "What if…?"),
    el("p", { className: "muted" }, "Nothing is saved or changed: this only compares two Forecasts."),
    ...field("Cash in hand today (₹)", cash), ...field("Safety Buffer (₹)", buffer), ...field("Scenario", kind), buyBox, delayBox,
    el("p", {}, el("button", { type: "submit" }, "Compare")))), out);
  return root;
}

function scenarioView(r) {
  const rows = r.base.weeks.map((b, i) => {
    const a = r.after.weeks[i];
    return [`Week ${b.week}`, rupees(b.lowest.likely), rupees(a.lowest.likely), rupees(a.lowest.likely - b.lowest.likely),
      shortfallName[b.shortfall] ?? "None", shortfallName[a.shortfall] ?? "None"];
  });
  return el("section", {}, el("h2", {}, "Before and after"),
    el("p", { className: "muted" }, "Lowest Point is the likely figure."),
    table(["Week", "Lowest Point now", "Lowest Point after", "Change", "Shortfall now", "Shortfall after"], rows));
}

function renderActual() {
  const root = el("div");
  if (needShop(root)) return root;
  const today = el("input", { type: "date", required: true, });
  const cash = el("input", { type: "number", required: true });
  const buffer = el("input", { type: "number", min: 0, value: lastForecast?.safetyBuffer ?? 5000 });
  const out = el("div");
  const run = async (event) => {
    event.preventDefault();
    try {
      const data = await call("POST", "/api/forecast", { today: today.value, cash: Number(cash.value), buffer: Number(buffer.value) });
      lastForecast = data.forecast;
      out.replaceChildren(actualView(data.forecastVsActual, Number(cash.value), today.value));
    } catch (err) { showError(out, err); }
  };
  root.append(el("section", {}, el("form", { onsubmit: run }, el("h2", {}, "Forecast vs Actual"),
    el("p", { className: "muted" }, "Tell CashSight the cash you really have on a later day. It checks that against the Range an earlier Forecast gave for that day, then makes a fresh Forecast from it."),
    ...field("Date", today, "after the day of an earlier Forecast"), ...field("Cash in hand that day (₹)", cash), ...field("Safety Buffer (₹)", buffer),
    el("p", {}, el("button", { type: "submit" }, "Check")))), out);
  if (shop.forecastsThisSession === 0) out.append(el("p", { className: "notice" }, "No Forecast has been made yet in this session. ", el("a", { href: "/forecast" }, "Make one first"), ", then come back on a later date."));
  return root;
}

function actualView(v, actual, date) {
  if (!v) return el("p", { className: "notice" }, `No earlier Forecast in this session covers ${date}, so there is nothing to compare. A fresh Forecast was made from your figure.`);
  const words = { within: "within the Range", above: `above the Range by ${rupees(v.by)}`, below: `below the Range by ${rupees(v.by)}` };
  return el("section", { className: v.verdict === "within" ? "" : "alert-possible" },
    el("h2", {}, `Your cash was ${words[v.verdict]}`),
    el("p", {}, `The Forecast made on ${v.madeOn} expected ${range(v.expected)} (low / likely / high) for ${date}. You had ${rupees(actual)}.`),
    el("p", { className: "muted" }, "A fresh Forecast was also made from your figure."));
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
    const next = e.target.closest?.("main section");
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
  if (mode.public) document.querySelector("header").append(el("form", { method: "post", action: "/logout" }, el("button", { type: "submit" }, "Log out and delete my data")));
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
