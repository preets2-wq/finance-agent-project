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

## 7. Project Objective

Develop a practical AI agent that addresses a real-world problem in the finance domain.