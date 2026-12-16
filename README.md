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

Idea 3 was chosen and became **CashSight**: a four-week cash forecast for GST-registered micro-retailers (see `Cashsight.md`). A working command-line prototype runs on a made-up sample shop.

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

## 7. Project Objective

Develop a practical AI agent that addresses a real-world problem in the finance domain.