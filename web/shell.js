// Small pure helpers for the dashboard shell: no page, no network. Kept apart from app.js so tests can import them.
// Nothing here calculates a financial figure (ADR 0001); it only names pages and formats what the server sent.

/** The six dashboard sections, in menu order. Every one has its own address and a page that works. */
export const NAV = [
  { id: "overview", label: "Overview", icon: "overview" },
  { id: "forecast", label: "Cash Flow Forecast", icon: "forecast" },
  { id: "upload", label: "Data Upload", icon: "upload" },
  { id: "alerts", label: "Shortfall Alerts", icon: "alerts" },
  { id: "scenarios", label: "Scenarios", icon: "scenarios" },
  { id: "actual", label: "Forecast vs Actual", icon: "actual" },
];

/** The page a web address names: "/forecast" gives "forecast"; the bare address and unknown addresses give the Overview. */
export const pageIdFor = (pathname) => {
  const id = String(pathname ?? "").replace(/^\/+|\/+$/g, "");
  return NAV.some((p) => p.id === id) ? id : "overview";
};

export const rupees = (n) => (n < 0 ? "-" : "") + "₹" + Math.abs(n).toLocaleString("en-IN");
export const range = (r) => `${rupees(r.low)} / ${rupees(r.likely)} / ${rupees(r.high)}`;

/** True when the loaded shop is the built-in made-up sample (the server names it "Sample shop (made-up data)"). */
export const isDemoShop = (shop) => Boolean(shop?.loaded && /^sample shop/i.test(String(shop.name ?? "")));

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2027-01-04" -> "4 Jan 2027"; anything that is not a plain date is returned unchanged. */
export const shortDate = (iso) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? ""));
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : String(iso ?? "");
};

/** The four-week window of a Forecast as words, or null before one has been made. */
export const periodLabel = (forecast) => {
  const weeks = forecast?.weeks;
  if (!Array.isArray(weeks) || weeks.length === 0) return null;
  return `${shortDate(weeks[0].start)} to ${shortDate(weeks[weeks.length - 1].end)}`;
};

/** A plain date moved by whole days, in UTC so the local time zone never shifts it ("2027-01-31" + 1 gives "2027-02-01"). */
export const addDaysIso = (iso, days) => new Date(Date.parse(iso) + days * 86_400_000).toISOString().slice(0, 10);
