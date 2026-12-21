// SVG charts drawn by hand (no chart library; the server's CSP allows only this site). The first half is pure
// arithmetic for laying a chart out; the second half draws it. Every value plotted comes from the server's Forecast.
import { shortDate } from "./shell.js";

// ---------- layout arithmetic (pure) ----------

/** "₹4.5L" style labels for chart axes (Indian lakh and crore), keeping the sign. */
export const compactRupees = (n) => {
  const sign = n < 0 ? "-" : "";
  const a = Math.abs(n);
  const trim = (x, places = 1) => String(Math.round(x * 10 ** places) / 10 ** places);
  if (a >= 1e7) return `${sign}₹${trim(a / 1e7, 2)}Cr`;
  if (a >= 1e5) return `${sign}₹${trim(a / 1e5, 2)}L`;
  if (a >= 1e3) return `${sign}₹${trim(a / 1e3)}k`;
  return `${sign}₹${Math.round(a)}`;
};

/** A tidy axis: round start and end and evenly spaced ticks that cover [min, max]. */
export function niceScale(min, max, count = 5) {
  if (!(max > min)) { max = min + 1; }
  const rough = (max - min) / Math.max(1, count - 1);
  const pow = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= rough) ?? 10 * pow;
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step / 1e6; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
  return { min: lo, max: hi, ticks };
}

/** Maps a value in [d0, d1] to a pixel in [r0, r1]. */
export const linear = (d0, d1, r0, r1) => (v) => r0 + ((v - d0) / (d1 - d0 || 1)) * (r1 - r0);

/** "M x y L x y ..." through points; null points are skipped. */
export const linePath = (pts) => pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");

/** A closed shape between an upper and a lower edge (the Low to High band). */
export const bandPath = (upper, lower) => `${linePath(upper)} ${[...lower].reverse().map(([x, y]) => `L${x.toFixed(1)} ${y.toFixed(1)}`).join(" ")} Z`;

/** The points the cash chart plots: the opening cash, then the end of each of the 28 days. */
export const cashPoints = (forecast) => [
  { label: "Opening", date: null, low: forecast.openingCashPosition, likely: forecast.openingCashPosition, high: forecast.openingCashPosition },
  ...forecast.days.map((d) => ({ label: shortDate(d.date), date: d.date, low: d.low, likely: d.likely, high: d.high })),
];

/** The lowest and highest cash across several Forecasts and their Safety Buffers, so charts shown side by side share one scale. */
export const cashDomain = (forecasts) => {
  const all = forecasts.flatMap((f) => [f.safetyBuffer, ...cashPoints(f).flatMap((p) => [p.low, p.high])]);
  return { lo: Math.min(...all), hi: Math.max(...all) };
};

/** Index of the point nearest to an x pixel (clamped). */
export const nearestIndex = (x, left, width, count) => Math.max(0, Math.min(count - 1, Math.round(((x - left) / (width || 1)) * (count - 1))));

// ---------- drawing ----------

const SVG = "http://www.w3.org/2000/svg";
const s = (tag, attrs = {}, ...kids) => {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) node.setAttribute(k, v);
  node.append(...kids);
  return node;
};
const h = (tag, className, ...kids) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...kids);
  return node;
};
const money = (n) => (n < 0 ? "-" : "") + "₹" + Math.abs(n).toLocaleString("en-IN");
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Calls draw(width, firstTime) now and whenever the host changes width. */
function responsive(host, draw) {
  let first = true;
  let lastWidth = 0;
  const run = () => {
    const width = Math.max(300, Math.round(host.clientWidth || 760));
    if (width === lastWidth) return;
    lastWidth = width;
    draw(width, first);
    first = false;
  };
  if (typeof ResizeObserver === "function") new ResizeObserver(run).observe(host);
  else addEventListener("resize", run);
  queueMicrotask(run);
}

function legend(items) {
  return h("div", "chart-legend", ...items.map(([cls, text]) => h("span", "", h("i", `sw ${cls}`), text)));
}

/** Wires pointer and keyboard to a chart: show(index) is called with the item under the pointer or the key. */
function interact(svg, overlay, geom, count, show, hide) {
  const at = (e) => {
    const box = svg.getBoundingClientRect();
    return nearestIndex(e.clientX - box.left, geom.left, geom.width, count);
  };
  overlay.addEventListener("pointermove", (e) => show(at(e)));
  overlay.addEventListener("pointerdown", (e) => show(at(e)));
  overlay.addEventListener("pointerleave", () => { if (document.activeElement !== svg) hide(); });
  let current = 0;
  svg.setAttribute("tabindex", "0");
  svg.addEventListener("keydown", (e) => {
    const keys = { ArrowRight: 1, ArrowLeft: -1, Home: -1e9, End: 1e9 };
    if (!(e.key in keys)) { if (e.key === "Escape") hide(); return; }
    e.preventDefault();
    current = Math.max(0, Math.min(count - 1, current + keys[e.key]));
    show(current);
  });
  svg.addEventListener("focus", () => show(current));
  svg.addEventListener("blur", hide);
  return (i) => { current = i; };
}

/**
 * Projected cash position: the Likely line, the Low to High band, the Safety Buffer, week columns shaded when the week has
 * a Shortfall, and a tooltip for every day. `height` makes a compact version for the Overview.
 */
export function cashChart(forecast, { height = 360, compact = false, domain = null, tone = "" } = {}) {
  const host = h("div", "chart-host");
  const pts = cashPoints(forecast);
  const buffer = forecast.safetyBuffer;
  responsive(host, (W, first) => {
    const H = height;
    const m = { l: compact ? 52 : 60, r: 18, t: 14, b: 40 };
    const pw = W - m.l - m.r;
    const ph = H - m.t - m.b;
    const lo = Math.min(domain?.lo ?? Infinity, buffer, ...pts.map((p) => p.low));
    const hi = Math.max(domain?.hi ?? -Infinity, buffer, ...pts.map((p) => p.high));
    const pad = (hi - lo) * 0.06 || 1000;
    const y = niceScale(lo - pad, hi + pad, compact ? 5 : 6);
    const sx = linear(0, pts.length - 1, m.l, m.l + pw);
    const sy = linear(y.min, y.max, m.t + ph, m.t);
    const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: `chart ${tone} ${first && !reduced() ? "animate" : ""}`, role: "img",
      "aria-label": `Projected cash position over four weeks. Opening ${money(forecast.openingCashPosition)}, likely close ${money(pts[pts.length - 1].likely)}, Safety Buffer ${money(buffer)}. Use the arrow keys to read each day.` });
    const defs = s("defs", {}, s("linearGradient", { id: `band-${W}`, x1: 0, y1: 0, x2: 0, y2: 1 },
      s("stop", { offset: "0", "stop-color": "#356ae6", "stop-opacity": ".28" }), s("stop", { offset: "1", "stop-color": "#356ae6", "stop-opacity": ".06" })));
    svg.append(defs);
    // shaded weeks
    forecast.weeks.forEach((w, i) => {
      const x0 = sx(i * 7), x1 = sx((i + 1) * 7);
      if (w.shortfall) svg.append(s("rect", { x: x0, y: m.t, width: x1 - x0, height: ph, class: `wk-band ${w.shortfall}` }));
      svg.append(s("text", { x: (x0 + x1) / 2, y: H - 12, class: "axis-label week-label", "text-anchor": "middle" }, compact ? `W${w.week}` : `Week ${w.week}`));
      svg.append(s("line", { x1: x1, x2: x1, y1: m.t + ph, y2: m.t + ph + 5, class: "tick" }));
    });
    // grid and y axis
    for (const t of y.ticks) {
      svg.append(s("line", { x1: m.l, x2: m.l + pw, y1: sy(t), y2: sy(t), class: t === 0 ? "grid zero" : "grid" }));
      svg.append(s("text", { x: m.l - 8, y: sy(t) + 4, class: "axis-label", "text-anchor": "end" }, compactRupees(t)));
    }
    // Safety Buffer
    svg.append(s("line", { x1: m.l, x2: m.l + pw, y1: sy(buffer), y2: sy(buffer), class: "buffer-line" }));
    svg.append(s("text", { x: m.l + pw, y: sy(buffer) - 6, class: "buffer-label", "text-anchor": "end" }, `Safety Buffer ${compactRupees(buffer)}`));
    // band, edges, likely line
    const upper = pts.map((p, i) => [sx(i), sy(p.high)]);
    const lower = pts.map((p, i) => [sx(i), sy(p.low)]);
    const likely = pts.map((p, i) => [sx(i), sy(p.likely)]);
    svg.append(s("path", { d: bandPath(upper, lower), fill: `url(#band-${W})`, class: "band" }));
    svg.append(s("path", { d: linePath(upper), class: "edge" }), s("path", { d: linePath(lower), class: "edge" }));
    svg.append(s("path", { d: linePath(likely), class: "likely-line", pathLength: 1 }));
    // week-end markers
    forecast.weeks.forEach((w, i) => {
      const idx = (i + 1) * 7;
      svg.append(s("circle", { cx: sx(idx), cy: sy(pts[idx].likely), r: 4.5, class: `dot ${w.shortfall ?? "safe"}` }));
      if (!compact) svg.append(s("text", { x: sx(idx), y: sy(pts[idx].likely) - 11, class: "dot-label", "text-anchor": i === 3 ? "end" : "middle" }, compactRupees(pts[idx].likely)));
    });
    // hover layer
    const guide = s("line", { y1: m.t, y2: m.t + ph, class: "guide", visibility: "hidden" });
    const hoverDot = s("circle", { r: 5.5, class: "hover-dot", visibility: "hidden" });
    const overlay = s("rect", { x: m.l, y: m.t, width: pw, height: ph, fill: "transparent", class: "overlay" });
    svg.append(guide, hoverDot, overlay);
    const tip = h("div", "chart-tip");
    tip.hidden = true;
    const show = (i) => {
      const p = pts[i];
      const week = i === 0 ? null : forecast.weeks[Math.min(3, Math.floor((i - 1) / 7))];
      const row = (cls, name, v) => h("div", "tip-row", h("i", `sw ${cls}`), h("span", "", name), h("b", "", money(v)));
      tip.replaceChildren(
        h("div", "tip-title", p.date ? p.label : "Opening cash"),
        row("s-high", "High", p.high), row("s-likely", "Likely", p.likely), row("s-low", "Low", p.low),
        ...(week ? [h("div", `tip-week ${week.shortfall ?? "safe"}`, `Week ${week.week}${week.shortfall ? `: ${week.shortfall === "likely" ? "Likely" : "Possible"} Shortfall` : ""}`)] : []));
      tip.hidden = false;
      const x = sx(i);
      guide.setAttribute("x1", x); guide.setAttribute("x2", x); guide.setAttribute("visibility", "visible");
      hoverDot.setAttribute("cx", x); hoverDot.setAttribute("cy", sy(p.likely)); hoverDot.setAttribute("visibility", "visible");
      const w = tip.offsetWidth || 170;
      tip.style.left = `${Math.max(4, Math.min(W - w - 4, x + 14 + w > W ? x - w - 14 : x + 14))}px`;
      tip.style.top = `${m.t + 6}px`;
      remember(i);
    };
    const hide = () => { tip.hidden = true; guide.setAttribute("visibility", "hidden"); hoverDot.setAttribute("visibility", "hidden"); };
    const remember = interact(svg, overlay, { left: m.l, width: pw }, pts.length, show, hide);
    host.replaceChildren(svg, tip);
  });
  return h("div", "", host, compact ? "" : legend([["s-likely", "Likely"], ["s-band", "Low to High range"], ["s-buffer", "Safety Buffer"], ["s-risk", "Week with a Likely Shortfall"], ["s-warn", "Week with a Possible Shortfall"]]));
}

/** Weekly inflows against outflows (the Likely case), stacked by source, with a whisker from Low to High. */
export function flowChart(forecast, { height = 320 } = {}) {
  const host = h("div", "chart-host");
  const weeks = forecast.weeks;
  const outLabel = (w) => w.flows.outflows;
  responsive(host, (W, first) => {
    const H = height;
    const m = { l: 60, r: 14, t: 16, b: 40 };
    const pw = W - m.l - m.r;
    const ph = H - m.t - m.b;
    const top = Math.max(...weeks.flatMap((w) => [w.flows.inflows.total.high, w.flows.outflows.total.high]));
    const y = niceScale(0, top * 1.04, 6);
    const sy = linear(y.min, y.max, m.t + ph, m.t);
    const gw = pw / weeks.length;
    const bw = Math.min(54, gw * 0.3);
    const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: `chart ${first && !reduced() ? "animate" : ""}`, role: "img",
      "aria-label": "Cash coming in and going out each week. Use the arrow keys to read each week." });
    for (const t of y.ticks) {
      svg.append(s("line", { x1: m.l, x2: m.l + pw, y1: sy(t), y2: sy(t), class: "grid" }));
      svg.append(s("text", { x: m.l - 8, y: sy(t) + 4, class: "axis-label", "text-anchor": "end" }, compactRupees(t)));
    }
    const stack = (cx, parts, total, cls) => {
      let base = 0;
      parts.forEach(([val, shade], i) => {
        const y0 = sy(base), y1 = sy(base + val);
        svg.append(s("rect", { x: cx - bw / 2, y: y1, width: bw, height: Math.max(0, y0 - y1), rx: i === parts.length - 1 ? 5 : 0, class: `bar ${cls} ${shade}`, style: `--d:${(first ? 0.08 * (cx / W) * 10 : 0).toFixed(2)}s` }));
        base += val;
      });
      const wx = cx + bw / 2 + 6;
      if (total.low === total.high) return; // nothing to show: the cases agree
      svg.append(s("line", { x1: wx, x2: wx, y1: sy(total.low), y2: sy(total.high), class: "whisker" }),
        s("line", { x1: wx - 3, x2: wx + 3, y1: sy(total.low), y2: sy(total.low), class: "whisker" }),
        s("line", { x1: wx - 3, x2: wx + 3, y1: sy(total.high), y2: sy(total.high), class: "whisker" }));
    };
    weeks.forEach((w, i) => {
      const cx = m.l + gw * i + gw / 2;
      const f = w.flows;
      stack(cx - bw / 2 - 6, [[f.inflows.takings.likely, "a"], [f.inflows.repayments.likely, "b"]], f.inflows.total, "in");
      stack(cx + bw / 2 + 6, [[outLabel(w).cashStock, "a"], [outLabel(w).known.likely, "b"]], f.outflows.total, "out");
      svg.append(s("text", { x: cx, y: H - 12, class: "axis-label week-label", "text-anchor": "middle" }, `Week ${w.week}`));
    });
    const guide = s("rect", { y: m.t, width: gw, height: ph, class: "col-guide", visibility: "hidden" });
    svg.insertBefore(guide, svg.firstChild);
    const overlay = s("rect", { x: m.l, y: m.t, width: pw, height: ph, fill: "transparent", class: "overlay" });
    svg.append(overlay);
    const tip = h("div", "chart-tip wide");
    tip.hidden = true;
    const rng = (r) => `${money(r.likely)} (${compactRupees(r.low)} to ${compactRupees(r.high)})`;
    const show = (i) => {
      const w = weeks[i], f = w.flows;
      const row = (cls, name, v) => h("div", "tip-row", h("i", `sw ${cls}`), h("span", "", name), h("b", "", v));
      tip.replaceChildren(
        h("div", "tip-title", `Week ${w.week}: ${shortDate(w.start)} to ${shortDate(w.end)}`),
        row("s-in-a", "Cash sales", rng(f.inflows.takings)),
        row("s-in-b", "Customer repayments", rng(f.inflows.repayments)),
        h("div", "tip-sum", h("span", "", "Total in"), h("b", "", rng(f.inflows.total))),
        row("s-out-a", "Daily cash stock buying", money(f.outflows.cashStock)),
        row("s-out-b", "Supplier dues and expenses", rng(f.outflows.known)),
        h("div", "tip-sum", h("span", "", "Total out"), h("b", "", rng(f.outflows.total))));
      tip.hidden = false;
      guide.setAttribute("x", m.l + gw * i); guide.setAttribute("visibility", "visible");
      const cx = m.l + gw * i + gw / 2;
      const w2 = tip.offsetWidth || 260;
      tip.style.left = `${Math.max(4, Math.min(W - w2 - 4, cx - w2 / 2))}px`;
      tip.style.top = `${m.t + 4}px`;
      remember(i);
    };
    const hide = () => { tip.hidden = true; guide.setAttribute("visibility", "hidden"); };
    // one slot per week: map the pointer to the week it is over
    const geom = { left: m.l + gw / 2, width: pw - gw };
    const remember = interact(svg, overlay, geom, weeks.length, show, hide);
    host.replaceChildren(svg, tip);
  });
  return h("div", "", host, legend([["s-in-a", "Cash sales"], ["s-in-b", "Customer repayments"], ["s-out-a", "Daily cash stock buying"], ["s-out-b", "Supplier dues and expenses"], ["s-whisker", "Line: Low to High"]]));
}

/** Change in each week's closing cash caused by a Scenario: green bars up, red bars down, with the amount on each. */
export function deltaChart(rows, { height = 230 } = {}) {
  const host = h("div", "chart-host");
  responsive(host, (W, first) => {
    const H = height;
    const m = { l: 60, r: 14, t: 22, b: 40 };
    const pw = W - m.l - m.r, ph = H - m.t - m.b;
    const values = rows.map((r) => r.closingDelta);
    const y = niceScale(Math.min(0, ...values) * 1.15, Math.max(0, ...values) * 1.15 || 1, 5);
    const sy = linear(y.min, y.max, m.t + ph, m.t);
    const gw = pw / rows.length, bw = Math.min(64, gw * 0.5);
    const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: `chart ${first && !reduced() ? "animate" : ""}`, role: "img",
      "aria-label": `Change in closing cash each week: ${rows.map((r) => `Week ${r.week} ${money(r.closingDelta)}`).join(", ")}` });
    for (const t of y.ticks) {
      svg.append(s("line", { x1: m.l, x2: m.l + pw, y1: sy(t), y2: sy(t), class: t === 0 ? "grid zero" : "grid" }), s("text", { x: m.l - 8, y: sy(t) + 4, class: "axis-label", "text-anchor": "end" }, compactRupees(t)));
    }
    rows.forEach((r, i) => {
      const cx = m.l + gw * i + gw / 2, v = r.closingDelta;
      const top = Math.min(sy(0), sy(v)), hgt = Math.abs(sy(v) - sy(0));
      svg.append(s("rect", { x: cx - bw / 2, y: top, width: bw, height: Math.max(hgt, v === 0 ? 0 : 2), rx: 5, class: `bar ${v < 0 ? "neg-bar" : "pos-bar"}`, style: `--d:${(i * 0.08).toFixed(2)}s` }),
        s("text", { x: cx, y: v < 0 ? top + hgt + 14 : top - 6, class: `dot-label ${v < 0 ? "neg" : v > 0 ? "pos" : ""}`, "text-anchor": "middle" }, v === 0 ? "no change" : `${v > 0 ? "+" : "-"}${compactRupees(Math.abs(v)).replace("-", "")}`),
        s("text", { x: cx, y: H - 12, class: "axis-label week-label", "text-anchor": "middle" }, `Week ${r.week}`));
    });
    host.replaceChildren(svg);
  });
  return host;
}

/**
 * Forecast vs Actual checks side by side: each check is the Range an earlier Forecast gave for a day (bar, with a tick at
 * the likely figure) and the cash you really had (dot: green inside the Range, amber above it, red below it).
 */
export function rangeChart(checks, { height = 300 } = {}) {
  const host = h("div", "chart-host");
  responsive(host, (W, first) => {
    const H = height;
    const m = { l: 60, r: 14, t: 18, b: 44 };
    const pw = W - m.l - m.r, ph = H - m.t - m.b;
    const all = checks.flatMap((c) => [c.expected.low, c.expected.high, c.actual]);
    const pad = (Math.max(...all) - Math.min(...all)) * 0.1 || 1000;
    const y = niceScale(Math.min(...all) - pad, Math.max(...all) + pad, 5);
    const sy = linear(y.min, y.max, m.t + ph, m.t);
    const gw = pw / Math.max(checks.length, 3), bw = Math.min(46, gw * 0.45);
    const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: `chart ${first && !reduced() ? "animate" : ""}`, role: "img",
      "aria-label": `Your actual cash against the Range an earlier Forecast gave, for ${checks.length} check${checks.length === 1 ? "" : "s"}. Use the arrow keys to read each.` });
    for (const t of y.ticks) svg.append(s("line", { x1: m.l, x2: m.l + pw, y1: sy(t), y2: sy(t), class: t === 0 ? "grid zero" : "grid" }), s("text", { x: m.l - 8, y: sy(t) + 4, class: "axis-label", "text-anchor": "end" }, compactRupees(t)));
    const centre = (i) => m.l + gw * i + gw / 2;
    checks.forEach((c, i) => {
      const x = centre(i);
      svg.append(s("rect", { x: x - bw / 2, y: sy(c.expected.high), width: bw, height: Math.max(3, sy(c.expected.low) - sy(c.expected.high)), rx: 8, class: "range-bar" }),
        s("line", { x1: x - bw / 2 - 4, x2: x + bw / 2 + 4, y1: sy(c.expected.likely), y2: sy(c.expected.likely), class: "likely-tick" }),
        s("circle", { cx: x, cy: sy(c.actual), r: 7, class: `actual-dot ${c.verdict}` }),
        s("text", { x, y: H - 12, class: "axis-label week-label", "text-anchor": "middle" }, shortDate(c.expected.date)));
    });
    const guide = s("rect", { y: m.t, width: gw, height: ph, class: "col-guide", visibility: "hidden" });
    svg.insertBefore(guide, svg.firstChild);
    const overlay = s("rect", { x: m.l, y: m.t, width: pw, height: ph, fill: "transparent", class: "overlay" });
    svg.append(overlay);
    const tip = h("div", "chart-tip");
    tip.hidden = true;
    const verdictText = { within: "Within the Range", above: "Above the Range", below: "Below the Range" };
    const show = (i) => {
      const c = checks[i];
      const row = (cls, name, v) => h("div", "tip-row", h("i", `sw ${cls}`), h("span", "", name), h("b", "", money(v)));
      tip.replaceChildren(h("div", "tip-title", shortDate(c.expected.date)), row("s-high", "High", c.expected.high), row("s-likely", "Likely", c.expected.likely), row("s-low", "Low", c.expected.low),
        h("div", `tip-sum`, h("span", "", "You had"), h("b", "", money(c.actual))), h("div", `tip-week ${c.verdict === "within" ? "safe" : c.verdict === "below" ? "likely" : "possible"}`, verdictText[c.verdict]));
      tip.hidden = false;
      guide.setAttribute("x", centre(i) - gw / 2); guide.setAttribute("visibility", "visible");
      const w = tip.offsetWidth || 180;
      tip.style.left = `${Math.max(4, Math.min(W - w - 4, centre(i) - w / 2))}px`;
      tip.style.top = `${m.t + 4}px`;
      remember(i);
    };
    const hide = () => { tip.hidden = true; guide.setAttribute("visibility", "hidden"); };
    const remember = interact(svg, overlay, { left: m.l + gw / 2, width: Math.max(1, gw * (checks.length - 1)) }, checks.length, show, hide);
    host.replaceChildren(svg, tip);
  });
  return h("div", "", host, legend([["s-band", "Range an earlier Forecast gave (Low to High)"], ["s-likely", "Likely figure"], ["s-dot-in", "You had: inside the Range"], ["s-dot-above", "Above it"], ["s-dot-below", "Below it"]]));
}

/** A small likely-cash line for a hero card; decoration only, the numbers are on the card. */
export function sparkline(forecast, { width = 320, height = 90 } = {}) {
  const pts = cashPoints(forecast);
  const lo = Math.min(...pts.map((p) => p.low)), hi = Math.max(...pts.map((p) => p.high));
  const sx = linear(0, pts.length - 1, 6, width - 6);
  const sy = linear(lo, hi, height - 8, 8);
  const svg = s("svg", { viewBox: `0 0 ${width} ${height}`, class: "spark", "aria-hidden": "true", preserveAspectRatio: "none" });
  svg.append(s("path", { d: bandPath(pts.map((p, i) => [sx(i), sy(p.high)]), pts.map((p, i) => [sx(i), sy(p.low)])), class: "spark-band" }),
    s("path", { d: linePath(pts.map((p, i) => [sx(i), sy(p.likely)])), class: "spark-line", pathLength: 1 }));
  return svg;
}
