# Code computes every number; Claude only writes the words

Every figure CashSight shows (the Forecast and its Range, Shortfalls, scenario results) comes from deterministic code over the retailer's records. Claude is used only to turn those finished figures into plain-language explanations and prompts, and must never create, round or change a number. We chose this because retailers act on these amounts with real money, so they must be repeatable and checkable, and because one model call per forecast keeps the cost to serve near the ~₹75 a month a retailer is worth.

## Considered Options

- **Let Claude estimate the forecast as well**: rejected because the same records could give different figures on different runs, errors can't be traced, and every forecast would cost several model calls.
