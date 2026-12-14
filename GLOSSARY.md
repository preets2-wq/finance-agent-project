# CashSight

A four-week cash outlook for GST-registered micro-retailers, warning them ahead of time when planned stock and supplier payments may leave them short.

## Language

### Cash

**Cash Position**:
All the money the retailer can spend right now: till cash plus bank balance (including UPI receipts), counted as one figure.
_Avoid_: Balance, cash in hand, liquidity

**Opening Cash Position**:
The **Cash Position** the retailer states at the start of a **Forecast**; every projection starts from it.
_Avoid_: Starting balance, current balance

**Safety Buffer**:
The lowest **Cash Position** the retailer is comfortable holding; defaults to ₹0.
_Avoid_: Minimum balance, reserve

### Forecast

**Forecast**:
The projected **Cash Position** at the end of each of the next four **Forecast Weeks**, given as a **Range**.
_Avoid_: Projection, prediction, outlook

**Forecast Week**:
One of four back-to-back 7-day periods that begin on the day the **Forecast** is made.
_Avoid_: Calendar week, period

**Range**:
The low, likely and high figures of a **Forecast Week**: what a slow week, a typical week and a busy week would leave.
_Avoid_: Band, estimate, confidence interval

**Forecast vs Actual**:
Whether the retailer's **Opening Cash Position** today falls within, above or below the **Range** an earlier **Forecast** gave for today.
_Avoid_: Accuracy check, backtest

**Replay**:
Making **Forecasts** at past dates, each using only the records known on that date, to judge how well CashSight would have done.
_Avoid_: Backtest, simulation

**Hit Rate**:
The share of days in a **Replay** on which the real **Cash Position** fell inside the **Range**.
_Avoid_: Accuracy, success rate

**False Alarm**:
A **Shortfall** warning for a **Forecast Week** in which the real **Cash Position** never went below the **Safety Buffer**.
_Avoid_: False positive

**Scenario**:
A what-if the retailer tries against a **Forecast**: an extra stock purchase, or paying a **Supplier Due** later; shown beside the unchanged **Forecast**.
_Avoid_: Simulation, what-if analysis

**Lowest Point**:
The lowest forecast **Cash Position** at any moment in a **Forecast Week**, which can be well below where the week ends.
_Avoid_: Minimum, trough, dip

**Shortfall**:
A **Forecast Week** whose **Lowest Point** is below the **Safety Buffer**, even if the week ends above it.
_Avoid_: Cash gap, cash shortage, deficit

**Carried-over Shortfall**:
A **Shortfall** in a week that already starts below the **Safety Buffer**, left over from the week before rather than caused by that week's own payments.

**Likely Shortfall**:
A **Shortfall** where even the likely figure of the **Range** falls below the **Safety Buffer**.

**Possible Shortfall**:
A **Shortfall** where only the low figure of the **Range** falls below the **Safety Buffer**.

### Money in and out

**Supplier Due**:
An amount the retailer owes a supplier for a credit purchase, payable on its due date.
_Avoid_: Bill, payable, dues

**Credit Days**:
How long a supplier allows before a **Supplier Due** must be paid; 30 unless the retailer says otherwise.
_Avoid_: Credit period, payment terms

**Expected Purchase**:
Stock the retailer is likely to buy on credit from a supplier during the **Forecast**, judged from their recent buying; it creates a **Supplier Due** that is not yet in the records.
_Avoid_: Planned order, projected purchase

**Udhaar**:
A sale where the customer takes goods now and pays later; it brings no cash on the day of sale.
_Avoid_: Credit sale, customer credit

**Customer Repayment**:
Cash a customer pays towards their **Udhaar**.
_Avoid_: Collection, recovery

**Fixed Expense**:
A regular outflow that is not stock, such as rent, wages, electricity, a loan EMI or the owner's withdrawals for home.
_Avoid_: Overhead, recurring cost, opex
