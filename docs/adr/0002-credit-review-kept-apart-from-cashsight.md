# Credit Review is kept apart from CashSight

Credit Review serves a lender's credit analyst, while CashSight is positioned as "a view with no loan attached": it takes no loan commissions, partly to stay clear of RBI rules for lending service providers. To keep that positioning true, Credit Review lives in its own folder (`credit-review/`) with its own glossary and shares no data, customers or code paths with CashSight; nothing in CashSight may feed a lender. Like CashSight's ADR 0001, Credit Review lets code compute every figure and Claude only reason about them, and it only advises: it never approves or declines a loan.

## Considered Options

- **A CashSight feature**: rejected because it would put CashSight inside lending decisions, against its no-lending stance.
- **A separate repository**: workable, but both are coursework for the same team, so one repo with two clearly separated areas was chosen.
