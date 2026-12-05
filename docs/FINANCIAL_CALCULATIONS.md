# PropIT financial calculations

## Home loan EMI

`/tools/emi` accepts property price and principal in whole rupees, a down-payment percentage, a fixed nominal annual interest rate and a whole-year term. Entering a principal derives the down-payment percentage. Editing price or percentage recalculates principal. Links from property and project pages may prefill a rounded public asking price. Other inputs stay in page memory.

Monthly rate `r = annual percentage / 1200`, loan duration `n = years × 12` and principal `P` give `EMI = P × r / (1 - (1 + r)^(-n))`. At zero interest, payment is `P / n`. Each month's interest uses the prior balance. Principal is the remainder of the payment. The last principal payment clears the outstanding balance and avoids floating-point residue. The display rounds to rupees after computing the schedule. A cash purchase has an empty repayment schedule. [CFPB explanation of amortization](https://www.consumerfinance.gov/ask-cfpb/how-does-paying-down-a-mortgage-work-en-1943/)

At ₹1.50 crore, 20% down, 8.5% and 20 years, the illustrative monthly payment is ₹1,04,139 and total interest is ₹1,29,93,309. The model excludes fees, taxes, prepayments and variable rates. It does not infer eligibility.

## Other scenario tools

- **Buy versus rent** reuses the existing month-by-month comparison. Match beginning capital and monthly spend, track equity and financial portfolio, and display annual balances through the requested horizon. Appreciation, rent growth and investment return are assumptions. Closing and selling costs default to zero until supplied.
- **Rental yield** divides full annual rent by the property price for gross yield. Net yield first deducts vacancy and recurring ownership expenses. A negative net yield is valid. The estimate excludes financing and taxes unless entered as expenses.
- **Affordability** subtracts existing EMIs, household expenses and a cash buffer from income. It divides the remaining monthly budget by the fixed-rate payment for one rupee of principal, then adds the planned down payment capped at available savings.
- **Acquisition cost** sums purchase price, entered known charges and clearly marked furnishing and contingency estimates. Registration, duty and taxes are explicitly user-entered amounts. Versioned jurisdiction-specific rates and private saved scenarios remain pending.
