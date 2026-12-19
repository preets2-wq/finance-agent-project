# Finance AI Agent Project

## 1. Project Overview

This project explores the development of an AI-powered agent in the finance domain.

The objective is to build an intelligent agent that can analyse financial information, support decision-making and automate selected financial tasks.

## 2. Problem Statement

Financial activities often involve analysing large amounts of information, tracking transactions and making informed decisions. An AI agent could simplify these activities by processing information, identifying patterns and providing useful insights.

## 3. Potential Agent Ideas

### Idea 1: Personal Finance Management Agent
- Tracks and categorises personal expenses.
- Analyses spending patterns.
- Helps users create budgets.
- Provides saving suggestions.

### Idea 2: Investment Research Agent
- Analyses company financial statements.
- Researches company fundamentals.
- Summarises relevant financial news.
- Highlights investment opportunities and risks.

### Idea 3: SME Financial Management Agent
- Monitors business cash flow.
- Tracks income and expenses.
- Identifies potential liquidity problems.
- Generates financial summaries for business owners.

## 4. Current Project Status

Idea 3 was chosen and became **CashSight**: a four-week cash forecast for GST-registered micro-retailers (see `Cashsight.md`). A command-line prototype, a local web dashboard (CSV and Excel upload) and an MCP server all run on made-up shops; nothing has been tested on real retailer data, and the Replay results on the hard made-up shops do not yet meet every pass mark (see `Cashsight.md`, section 11).

## 5. Technology Stack

- TypeScript on Node.js (24 or newer; runs the `.ts` files directly, no build step)
- Claude API (Claude Haiku 5.5) for plain-language prompts only; all figures come from code (`docs/adr/0001-…`)
- Git and GitHub

## 6. Running the Prototype

```
npm install
npm run sample                      # builds the made-up shop in shops/sample
npm run cashsight -- forecast shops/sample --cash 45000 --buffer 5000 --today 2027-01-04
npm test
```

Try a Scenario by adding `--buy 30000@2027-01-12:cash` or `--delay "Shah Traders":10`. Add `--no-ai` to skip Claude; without Claude credentials (`ant auth login`, or set `ANTHROPIC_API_KEY`) the prompts use a fixed wording automatically.

A shop is a folder of six CSV files: `sales.csv`, `customer_repayments.csv`, `purchases.csv`, `supplier_payments.csv`, `suppliers.csv` and `fixed_expenses.csv`. The words used are defined in `GLOSSARY.md`.

### Replay: checking the Forecast against real cash

A shop folder may also hold `cash_positions.csv` (`date,amount`): the real Cash Position at the end of each day. Replay then makes a Forecast every Monday from only the records known that morning and scores it against those readings:

```
npm run hard-shops                  # builds four made-up shops, each a hard case: festival, late-payer, patchy-records, heavy-udhaar
npm run replay-all                  # replays every shop in shops/ that has cash_positions.csv
npm run cashsight -- replay shops/festival --buffer 5000
```

The pass marks were fixed before any result was seen: Hit Rate at least 70% in Weeks 1–2 and 60% in Weeks 3–4; at least 80% of real dips below the Safety Buffer caught as a Likely or Possible Shortfall; at most 1 in 3 Likely Shortfalls a False Alarm.

First results (Safety Buffer ₹5,000): no shop meets every mark. festival and patchy-records miss only the Week 1 Hit Rate (54%, 62%). heavy-udhaar fails because the Forecast spreads Customer Repayments evenly over every day, and this shop gets them in rare large lumps (dips caught 25%).

late-payer first failed badly (Week 1 Hit Rate 0%) because the Forecast assumed overdue Supplier Dues are paid at once. The Forecast now assumes a supplier is paid as late as it usually has been (median over at least 3 past payments; otherwise on time). That lifted late-payer to Hit Rates of 16% / 36% / 46% / 61% and 65% of dips caught, still short of the marks: this shop pays 5–14 days late at random, and the Range does not yet allow for payment timing.

Second results, after the Forecast stopped spreading Customer Repayments evenly: the Range now comes from the weekly repayment totals of the history, so a shop that is paid in rare lumps gets a wider Range. patchy-records now meets every mark. festival misses only Week 1 (69%, mark 70%). heavy-udhaar meets every mark except False Alarms (69% of Likely Shortfalls, mark 1 in 3) and now catches 88% of dips (was 25%). late-payer improved to 23% / 55% / 65% / 78% and 74% of dips caught but still fails Weeks 1-2, dips caught and no longer fails False Alarms (33%). Still no shop meets every mark, and these are made-up shops that this change was tested on, so it proves nothing about real retailers.

Third results, after the Range also allowed for payment timing (a supplier paid promptly, as usual, or slowly, taken from the 20th, 50th and 80th percentile of how late they have been): late-payer improved to 65% / 89% / 90% / 94% and 96% of dips caught, with 33% False Alarms, so it now misses only the Week 1 Hit Rate (65%, mark 70%). The other shops did not change. Still only patchy-records meets every mark; festival misses Week 1 (69%) and heavy-udhaar fails False Alarms (69%). Same caveat: made-up shops, tested on the shops that exposed the problem.

### MCP server: let Claude Code look at a shop

`.mcp.json` plugs `src/mcp.ts` into Claude Code as the `cashsight` server (approve it when Claude Code asks, then start a new session). It has no library: MCP over stdio is one JSON message per line.

| Tool | Power |
|---|---|
| `list_shops`, `forecast`, `what_if` | read only; every number comes from the forecasting code |
| `request_supplier_delay` | can only add a line to `mcp-requests.csv` (git-ignored), marked "waiting for a person"; delay 1 to 30 days; the supplier must exist; never changes a record or payment |

Gate 1 refuses unknown shops, non-number amounts and delays above 30 days. Gate 2 refuses an impossible forecast number. `.claude/settings.json` allows the three read-only tools and asks before `request_supplier_delay`. Made-up shops only.

### Web API and dashboard

`npm run server` starts a local server on 127.0.0.1 (port 4000, or `PORT`). One shop at a time, kept in memory only and never written to disk.

To open it on a phone on the same Wi-Fi (demo only, see `docs/adr/0002`): in PowerShell run `$env:CASHSIGHT_LAN=1; npm run server`, then open the `http://<address>:4000` line it prints. There is no login in this mode, so use made-up data only and stop the server afterwards.

`POST /api/shop/upload` takes `{ "name"?, "files": { "sales", "purchases", "supplierPayments", "customerRepayments"?, "suppliers"?, "fixedExpenses"?, "cashPositions"? }, "fixedExpenses"?: [...] }`, each file as CSV text. Only sales, purchases and supplier payments are required; the reply lists what was assumed for the rest (30 Credit Days, no customer repayments, no fixed expenses, no Replay). Uploads also accept common billing-app headers (`Bill Date`, `Total Amount`, `Party Name`, ...) and `DD/MM/YYYY` dates. Instead of CSV text you can send `"workbook"`: an Excel .xlsx file as base64, with sheets named Sales, Purchases, Supplier Payments, Customer Repayments, Suppliers, Fixed Expenses, Cash Positions (other sheets are reported and ignored). Dates stored as Excel dates are read correctly; formulas give the value Excel last saved. The reader is written with Node only (no package) and refuses files that unzip to more than 20 MB. `POST /api/shop/clear` discards the shop.

### Chat helper (off until a key is added)

A floating "Ask the helper" button answers questions about the loaded shop and can run a forecast or a what-if through the same code as the dashboard; it cannot change anything (see `docs/adr/0004`). It stays off until Claude credentials exist: locally run `ant auth login` once; on Render add `ANTHROPIC_API_KEY` as an environment variable (never paste it into chat or Git). Limits: 30 messages per visit and `CHAT_DAILY_LIMIT` per day (default 300), because every message costs money. It has been tested only against a fake Claude.

### Site pages (`landing/`)

A four-page site: `index.html` (the cinematic home page: scrolling plays a short film drawn on a canvas, with a lighter version for phones and a still picture for visitors who ask for reduced motion), `how-it-works.html` (the six agents as flip cards), `demo.html` (a real CashSight forecast on the made-up sample shop, drawn as a 3D chart, with three cash levels to compare) and `about.html` (the problem, who it is for, privacy, what is still to prove). It is installable as an app. Serve the folder (for example `python -m http.server 8766` inside `landing/`) and open `http://127.0.0.1:8766`; opened as a file, the install option does not appear. The picture and film are a stand-in drawn by code, not AI. To use a Google Flow film instead, replace `hero.jpg` and `hero.mp4`, keep Flow's AI watermark, and cut new frames into `frames/desktop` (24 a second) and `frames/phone` (12 a second, 480 px wide). The numbers on `demo.html` were produced by the forecasting code on the sample shop; the shop, suppliers and dates are made up. When the live dashboard is online, put its address in `DASHBOARD_URL` at the top of `landing/site.js` so the "Open the dashboard" buttons work.

### Putting it online (Render)

`render.yaml` describes the public site (see `docs/adr/0003`). On Render choose New, then Blueprint, pick this repo, and type an access code of at least 12 characters when asked for `SITE_PASSWORD`; it is never stored in Git. Render then builds and serves it over https, and the site answers only to its own address. Each visitor logs in with the code and gets their own empty shop, kept in memory and deleted after 30 minutes of no use, on "Log out and delete my data", or when Render restarts the app. Locally you can try it with `$env:CASHSIGHT_PUBLIC=1; $env:SITE_PASSWORD="a-long-test-code"; npm run server`. Before real retailers upload their own records, check the privacy notice against the DPDP Rules and get the shop owner's permission.

Open http://localhost:4000 for the dashboard. Its five pages each have their own address: `/upload`, `/forecast`, `/alerts`, `/scenarios` and `/actual` (Upload, Forecast, Shortfall Alerts, Scenarios, Forecast vs Actual). Every figure on screen comes from the forecasting code; the page only lays it out. On the Shortfall Alerts page, "Ask Claude to word it" has Claude write the plain-words summary (it sees only formatted figures, and every number it writes is checked against the Forecast); it needs `ant auth login` once. Without it, or if Claude fails, the standard wording is shown with a note.

## 7. Project Objective

Develop a practical AI agent that addresses a real-world problem in the finance domain.