CashSight – AI-Powered Cash Flow Forecasting Agent

1. Project Overview

CashSight is an agentic AI-powered cash flow forecasting assistant designed for GST-registered micro-retailers in India.

The initial target market is small retail businesses in Gujarat and Maharashtra, such as kirana stores and general retail shops.

CashSight aims to help retailers understand their future cash position, anticipate cash shortages and make better business decisions through four-week cash flow forecasts.

2. Problem Statement

Small retailers often receive sales revenue daily but have to make larger supplier payments at specific intervals.

This creates a mismatch between incoming and outgoing cash.

As a result, retailers may struggle to:

* Plan supplier payments.
* Manage upcoming expenses.
* Decide when to purchase additional inventory.
* Identify potential cash shortages in advance.

Many retailers rely on manual calculations and checking their bank balance, which does not provide a clear picture of their future cash position.

3. Proposed Solution

CashSight will connect sales, purchase and supplier payment records to generate a four-week cash flow forecast.

The system will:

* Analyse sales and purchase records.
* Track upcoming supplier dues.
* Estimate future cash inflows and outflows.
* Display forecasts as a range rather than a guaranteed figure.
* Identify weeks where a cash shortage may occur.
* Explain the possible reasons behind a projected shortage.
* Compare forecasted cash flow with actual results.

GST information will be used as a supporting check, not as the primary source of cash flow data.

4. Target Users

* GST-registered micro-retailers.
* Kirana and grocery stores.
* Small general stores.
* Retail businesses with annual turnover up to ₹1.5 crore.
* Retailers already using billing or ledger applications.

Initial geographical focus:

* Gujarat
* Maharashtra

5. Core Features

A. Financial Data Input

Accept sales, purchase and supplier payment information from uploaded records.

B. Cash Flow Forecasting

Generate a four-week forecast of expected cash inflows and outflows.

C. Cash Shortage Detection

Identify periods when projected cash availability may be insufficient to meet upcoming payments.

D. Intelligent Explanations

Explain why a cash shortage may occur using simple business language.

E. Scenario Analysis

Help retailers understand how changes in purchasing or payment schedules could affect their cash position.

F. Forecast vs Actual

Compare predicted cash flow with actual financial results to evaluate forecasting performance.

6. Agent Workflow

1. Receive financial records from the retailer.
2. Extract and organise sales, purchases and supplier dues.
3. Validate the available financial information.
4. Calculate expected cash inflows and outflows.
5. Generate a four-week cash flow forecast.
6. Identify possible cash shortages.
7. Use AI to explain the forecast and relevant business risks.
8. Present useful scenarios and insights.
9. Compare forecasts with actual cash flow when new records become available.

7. Technology Stack

* Visual Studio Code: Main development environment.
* PowerShell: Integrated terminal for running commands.
* JavaScript / TypeScript: Main programming language.
* Node.js: Runtime environment.
* Claude Code: AI coding assistant and development support.
* Claude API: Potential AI reasoning and explanation layer.
* Git: Version control.
* GitHub: Project repository and code management.

The forecasting calculations will use structured financial logic rather than relying only on AI-generated estimates.

8. Business Model

Primary business model:

* Partner with existing billing or accounting application providers.
* Charge partners a fee per active retailer using CashSight.

Secondary possibility:

* Direct subscription for retailers.
* Initial pricing hypothesis: ₹900 per year.

CashSight will operate as a forecasting layer and will not provide loans or earn loan commissions.

9. Risks and Limitations

* Access to reliable retailer financial data.
* Availability of lawful data-sharing arrangements.
* Accuracy of forecasts when records are incomplete.
* Retailer willingness to use the product regularly.
* Whether existing billing applications introduce similar features.
* Willingness of partner applications to integrate CashSight.

Forecast accuracy, pricing and customer demand are still hypotheses that require validation.

10. Development Roadmap

Phase 1 – Initial Prototype

* Set up the project repository.
* Create the application structure.
* Build a financial data input system.
* Accept sample sales and purchase records.

Phase 2 – Financial Processing

* Process financial records.
* Calculate cash inflows and outflows.
* Track supplier dues.
* Generate four-week forecasts.

Phase 3 – Agentic AI Layer

* Integrate Claude API if required.
* Generate plain-language explanations.
* Identify potential cash flow risks.
* Provide scenario-based insights.

Phase 4 – Dashboard

* Display cash flow forecasts.
* Show upcoming supplier payments.
* Highlight potential cash shortages.
* Present forecast versus actual results.

Phase 5 – Testing

* Test with sample retail business data.
* Evaluate forecast accuracy.
* Identify errors and limitations.
* Improve the forecasting system.

11. Current Development Status

Status as of 16 December 2026.

Built and tested on made-up data only:
- The forecasting core (four-week Range, Lowest Point, Likely and Possible Shortfall, Scenarios, Forecast vs Actual) and a command-line tool.
- Replay, which scores past Forecasts against real cash readings. On four deliberately hard made-up shops none meets every pass mark fixed in advance (festival and patchy-records miss Week 1 Hit Rate; late-payer and heavy-udhaar catch too few dips). This is not evidence about real retailers.
- A local web dashboard (Upload, Forecast, Shortfall Alerts, Scenarios, Forecast vs Actual) with CSV and Excel upload, kept in memory only, and plain-words summaries that Claude can word on request with a fixed-wording fallback. These are open pull requests, not yet merged.
- An MCP server so Claude Code can read a shop's Forecast, with one gated request tool.

Not done: a live call to Claude has not been run (it needs `ant auth login`); forecast accuracy work on lumpy customer repayments and payment-timing uncertainty (issue #7); no real retailer data has been used or tested.
