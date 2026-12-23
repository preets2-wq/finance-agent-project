// Runs the CashSight dashboard (app.js and its pages) on this static site. There is no server: the page's own
// forecasting code answers every /api request in this browser tab. Records you upload never leave your computer,
// and they are gone when you close or reload the tab.
import { Bytes, BufferLike } from "./shims/bytes.js";

globalThis.process ??= { env: {} };
globalThis.Buffer ??= BufferLike;

const { handleApiAsync, newSession } = await import("./lib/api.js");
const session = newSession();
const SAMPLE_NAME = "Sample shop: Shree Ganesh Kirana Store (made-up data)";
const SAMPLE_BOOK = "/engine/shree-ganesh-kirana-store.xlsx";

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const base64 = (buffer) => {
  const bytes = new Bytes(buffer);
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
};

const realFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === "string" ? input : input.url, location.href);
  if (!url.pathname.startsWith("/api/")) return realFetch(input, init);
  const method = (init.method ?? "GET").toUpperCase();
  let body = {};
  try { body = init.body ? JSON.parse(init.body) : {}; } catch { return json(400, { error: "That request was not understood." }); }

  if (method === "GET" && url.pathname === "/api/mode") return json(200, { public: false, chat: false, browser: true });
  if (url.pathname === "/api/chat" || (url.pathname === "/api/explain" && body.ai))
    return json(503, { error: "The Claude helper is not available on this site. Everything else works." });
  if (method === "POST" && url.pathname === "/api/shop/sample") {
    const res = await realFetch(SAMPLE_BOOK);
    if (!res.ok) return json(502, { error: "The sample workbook could not be loaded. Try again." });
    const r = await handleApiAsync(session, "POST", "/api/shop/upload", { name: SAMPLE_NAME, workbook: base64(await res.arrayBuffer()) });
    return json(r.status, r.body);
  }
  const r = await handleApiAsync(session, method, url.pathname, body);
  return json(r.status, r.body);
};

await import("/app.js");

// Tell the visitor what is different here.
const note = document.querySelector(".sidebar-note");
if (note) note.textContent = "Runs in your browser. Your records are not uploaded anywhere.";
const foot = document.getElementById("sidebar-foot");
if (foot) {
  const link = document.createElement("a");
  link.className = "site-link";
  link.href = SAMPLE_BOOK;
  link.download = "Shree Ganesh Kirana Store.xlsx";
  link.textContent = "Download the sample workbook ↓";
  foot.append(link);
}
