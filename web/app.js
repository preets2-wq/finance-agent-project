// CashSight dashboard shell. Plain JavaScript; every number on screen comes from the server (ADR 0001).
const PAGES = [
  { id: "upload", label: "Upload", render: renderUpload },
  { id: "forecast", label: "Forecast" },
  { id: "alerts", label: "Shortfall Alerts" },
  { id: "scenarios", label: "Scenarios" },
  { id: "actual", label: "Forecast vs Actual" },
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
    const a = el("a", { href: `#${p.id}` }, p.label);
    if (p.id === current) a.setAttribute("aria-current", "page");
    return a;
  }));
}

async function route() {
  const id = location.hash.slice(1) || "upload";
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
    show("notice", el("strong", {}, title), " ", `${r.sales.rows} sales rows, ${r.sales.from} to ${r.sales.to}.`, list);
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
  const send = el("button", { type: "button", onclick: guard(async () => {
    const files = {};
    for (const f of FILES) {
      const file = inputs[f.key].files[0];
      if (file) files[f.key] = await file.text();
    }
    const r = await call("POST", "/api/shop/upload", { name: name.value || undefined, files });
    await done(r, "Records uploaded.");
  }) }, "Upload");
  const clear = el("button", { type: "button", onclick: guard(async () => {
    await call("POST", "/api/shop/clear");
    await refreshShop();
    show("notice", "The shop was discarded from memory.");
  }) }, "Discard the shop");

  const form = el("section", {}, el("h2", {}, "Upload your records (CSV)"),
    el("p", { className: "muted" }, "Kept in memory on this computer only; nothing is saved or sent anywhere. Excel files are not supported yet: save as CSV."),
    el("label", {}, "Shop name"), name, ...rows, el("p", {}, send, clear));

  root.append(sample, form, message);
  return root;
}

addEventListener("hashchange", route);
route();
