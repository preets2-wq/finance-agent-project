// Builds four made-up shops, each around one hard case for the Forecast, for Replay.
// Each has 27 weeks of sales records (29 Jun 2026 – 3 Jan 2027) unless noted, supplier buying from 6 weeks earlier,
// and a real Cash Position for every day. Home spending and opening cash were tuned so cash stays level and dips
// below the ₹5,000 Safety Buffer in roughly a quarter of the weeks Replay scores.
import { join } from "node:path";
import { buildShop, type ShopSpec, type SupplierSpec } from "./shop-builder.ts";

const SHOPS_DIR = join(import.meta.dirname, "..", "shops");
const FIRST_DAY = "2026-06-29";
const LAST_DAY = "2027-01-03";

const TAKINGS = [14000, 9000, 8500, 8500, 9000, 10000, 13000];
const SUPPLIERS: SupplierSpec[] = [
  { name: "Patel Distributors", creditDays: 21, every: "weekly", day: 1, amount: 21000 },
  { name: "Mehta FMCG Agency", creditDays: 15, every: "weekly", day: 4, amount: 10000 },
  { name: "Shah Traders", creditDays: 30, every: "monthly", day: 15, amount: 20000 },
];
const fixedExpenses = (homeWeekly: number) => [
  "Staff wages,12000,monthly,1",
  "Shop rent,25000,monthly,5",
  "Loan EMI,8000,monthly,7",
  "Electricity,4000,monthly,10",
  `Home expenses,${homeWeekly},weekly,sun`,
];
const between = (from: string, to: string) => (date: string) => date >= from && date <= to;

export const HARD_SHOPS: ShopSpec[] = [
  {
    // Diwali (8 Nov 2026): sales jump for ten days, after a big festival stock order on 15 days' credit.
    dir: join(SHOPS_DIR, "festival"),
    seed: 101, firstDay: FIRST_DAY, lastDay: LAST_DAY, openingCash: 53000,
    takings: TAKINGS, udhaarShare: 0.1, repaymentChance: 0.45,
    suppliers: SUPPLIERS,
    extraPurchases: [{ date: "2026-10-20", supplier: "Mehta FMCG Agency", amount: 90000 }],
    salesBoost: (date) => (between("2026-10-30", "2026-11-08")(date) ? 1.9 : 1),
    fixedExpenses: fixedExpenses(15500),
  },
  {
    // Pays every supplier 5–14 days late, so the records always show overdue dues.
    dir: join(SHOPS_DIR, "late-payer"),
    seed: 202, firstDay: FIRST_DAY, lastDay: LAST_DAY, openingCash: 15000,
    takings: TAKINGS, udhaarShare: 0.1, repaymentChance: 0.45,
    suppliers: SUPPLIERS,
    paymentDelay: (random) => 5 + Math.floor(random() * 10),
    fixedExpenses: fixedExpenses(15000),
  },
  {
    // Only 10 weeks of records, and 7 days whose sales were never written down.
    dir: join(SHOPS_DIR, "patchy-records"),
    seed: 303, firstDay: "2026-10-26", lastDay: LAST_DAY, openingCash: 23000,
    takings: TAKINGS, udhaarShare: 0.1, repaymentChance: 0.45,
    suppliers: SUPPLIERS,
    unrecordedDays: ["2026-11-03", "2026-11-12", "2026-11-13", "2026-11-14", "2026-11-25", "2026-12-09", "2026-12-21"],
    fixedExpenses: fixedExpenses(16500),
  },
  {
    // 30% of sales on Udhaar, paid back in rare, large lumps.
    dir: join(SHOPS_DIR, "heavy-udhaar"),
    seed: 404, firstDay: FIRST_DAY, lastDay: LAST_DAY, openingCash: 76000,
    takings: TAKINGS, udhaarShare: 0.3, repaymentChance: 0.12,
    suppliers: SUPPLIERS,
    fixedExpenses: fixedExpenses(15000),
  },
];

if (import.meta.main) for (const spec of HARD_SHOPS) {
  const real = buildShop(spec);
  const values = [...real.values()];
  const low = Math.min(...values);
  const daysBelow = values.filter((v) => v < 5000).length;
  console.log(`${spec.dir}: ${real.size} days, real Cash Position ${low} to ${Math.max(...values)}, ${daysBelow} days below ₹5,000, ends at ${values[values.length - 1]}`);
}
