// Shared script for the CashSight site pages: gentle 3D tilt, reveal on scroll, flip cards on touch, and the dashboard link.
// DASHBOARD_URL: the address of the live dashboard (leave it empty and the buttons say "coming soon"). A path on this site opens in the same tab..
const DASHBOARD_URL = "/overview";

const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
document.querySelectorAll("[data-app]").forEach((a) => {
  if (DASHBOARD_URL) { a.href = DASHBOARD_URL; if (!DASHBOARD_URL.startsWith("/")) { a.target = "_blank"; a.rel = "noopener"; } }
  else { a.removeAttribute("href"); a.setAttribute("aria-disabled", "true"); a.textContent = "Live dashboard: coming soon"; }
});
if (!calm) {
  let card = null;
  addEventListener("pointermove", (e) => {
    const next = e.target.closest?.(".tilt");
    if (card && card !== next) { card.style.removeProperty("--rx"); card.style.removeProperty("--ry"); }
    card = next; if (!card) return;
    const r = card.getBoundingClientRect();
    card.style.setProperty("--rx", `${(((e.clientY - r.top) / r.height) - 0.5) * -6}deg`);
    card.style.setProperty("--ry", `${(((e.clientX - r.left) / r.width) - 0.5) * 8}deg`);
  }, { passive: true });
  const seen = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("in"); seen.unobserve(e.target); } }), { threshold: .15 });
  document.querySelectorAll(".reveal").forEach((n) => seen.observe(n));
}
document.querySelectorAll(".flip").forEach((f) => {
  f.addEventListener("click", () => f.classList.toggle("on"));
  f.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); f.classList.toggle("on"); } });
});
if ("serviceWorker" in navigator && location.protocol.startsWith("http")) navigator.serviceWorker.register("sw.js");
