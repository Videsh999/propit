import { emiFor, projectRentVsBuy } from "./rent-vs-buy";

type Field = readonly [key: string, label: string, initial: number, min: number, max: number, step: number];
const amount = (key: string, label: string, initial: number, required = false): Field => [key, label + " (₹)", initial, required ? 1 : 0, 1_000_000_000, 1];
const percent = (key: string, label: string, initial: number, max = 100, min = 0): Field => [key, label + " (%)", initial, min, max, 0.01];
const years = (key: string, label: string, initial: number): Field => [key, label + " (years)", initial, 1, 40, 1];
const price = amount("price", "Property price", 15_000_000, true);
const rent = amount("rentMonthly", "Monthly rent", 45_000);
const maintenance = amount("maintenanceMonthly", "Monthly ownership expenses", 5_000);
const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const pctFormat = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });

export const scenarios = {
  "decision-lab": {
    title: "Decision Lab",
    help: "Compare two fixed-rate scenarios with the same loan amount and term. Monthly expenses include EMI and your entered non-loan costs. Annual difference uses twelve unrounded monthly differences. Actual floating-rate resets may change the payment or term.",
    fields: [amount("price", "Property price", 18_000_000, true), percent("downPct", "Down payment", 25),
      percent("rate", "Baseline annual interest rate", 8.5, 30),
      ["rateChange", "Change in annual interest rate (percentage points)", 2, -30, 30, 0.01] as Field,
      years("tenure", "Loan tenure", 20),
      amount("baselineExpenses", "Baseline monthly non-loan expenses", 0),
      amount("scenarioExpenses", "Scenario monthly non-loan expenses", 0)],
  },
  "ownership-cost": {
    title: "Acquisition cost calculator",
    help: "The total adds the property price, known charges and your estimates. Enter amounts confirmed by your developer or the relevant authority. No statutory rate is applied automatically.",
    fields: [price, amount("parking", "Parking charges", 0), amount("clubhouse", "Clubhouse charges", 0),
      amount("registration", "Registration charges", 0), amount("stampDuty", "Stamp duty and transfer charges", 0),
      amount("taxes", "Other applicable taxes", 0), amount("maintenanceDeposit", "Maintenance deposit", 0),
      amount("corpus", "Corpus fund", 0), amount("other", "Other known charges", 0),
      amount("furnishing", "Estimated furnishing", 0), amount("contingency", "Other estimated costs", 0)],
  },
  affordability: {
    title: "Home affordability calculator",
    help: "The scenario uses income after household expenses and existing loan payments, then keeps your monthly buffer aside. The remaining sum is an illustrative EMI budget. Down payment is limited to the smaller of savings and your planned contribution. Closing costs and lender eligibility are separate.",
    fields: [amount("income", "Monthly income after tax", 150_000), amount("debt", "Existing monthly EMIs", 10_000),
      amount("expenses", "Monthly household expenses", 55_000), amount("buffer", "Monthly cash buffer", 25_000),
      amount("savings", "Savings available for this purchase", 3_000_000), amount("downPayment", "Planned down payment", 2_500_000),
      percent("rate", "Fixed annual loan interest", 8.5, 30), years("tenure", "Loan tenure", 20)],
  },
  "rental-yield": {
    title: "Rental yield calculator",
    help: "Gross yield is annual rent divided by the purchase price. Net yield deducts lost rent from vacancy and annual ownership expenses, then divides by the purchase price.",
    fields: [price, rent, maintenance, percent("vacancy", "Annual vacancy", 5)],
  },
  "buy-vs-rent": {
    title: "Buy versus rent",
    help: "Both options start with the same capital. The renter invests the deposit and closing costs, then invests or withdraws the monthly spending difference. The buyer ends with resale proceeds less selling costs and outstanding debt. All rates are editable scenarios.",
    fields: [price, rent, maintenance, percent("downPct", "Down payment", 20),
      percent("closingPct", "Upfront purchase charges assumed", 0),
      percent("ratePct", "Fixed annual loan interest", 8.5, 30), years("tenureYears", "Loan tenure", 20),
      years("horizonYears", "Holding period", 10), percent("rentEscalationPct", "Annual rent growth", 5, 30, -20),
      percent("appreciationPct", "Annual property appreciation", 5, 30, -20),
      percent("investmentReturnPct", "Annual investment return", 6, 30, -20),
      percent("costInflationPct", "Annual ownership expense growth", 3, 30, -20),
      percent("sellingCostPct", "Selling charges assumed", 0)],
  },
};

export type Scenario = keyof typeof scenarios;

export function scenarioResults(tool: Scenario, raw: Record<string, string>) {
  const values = Object.fromEntries(scenarios[tool].fields.map(([key]) => [key, Number(raw[key])]));
  if (scenarios[tool].fields.some(([key, , , min, max, step]) => {
    const value = values[key];
    return !raw[key]?.trim() || !Number.isFinite(value) || value < min || value > max || (step === 1 && !Number.isInteger(value));
  })) return null;

  if (tool === "decision-lab") {
    const scenarioRate = values.rate + values.rateChange;
    if (scenarioRate < 0 || scenarioRate > 30) return null;
    const principal = values.price * (1 - values.downPct / 100);
    const baseEmi = emiFor(principal, values.rate, values.tenure);
    const scenarioEmi = emiFor(principal, scenarioRate, values.tenure);
    const baseline = baseEmi + values.baselineExpenses;
    const scenario = scenarioEmi + values.scenarioExpenses;
    const difference = scenario - baseline;
    return { metrics: [
      ["Baseline monthly EMI", money.format(baseEmi)],
      ["Scenario monthly EMI", money.format(scenarioEmi)],
      ["Baseline monthly expenses", money.format(baseline)],
      ["Scenario monthly expenses", money.format(scenario)],
      ["Monthly expense change", money.format(difference)],
      ["Annual expense change", money.format(difference * 12)],
      ["Scenario annual interest rate", pctFormat.format(scenarioRate) + "%"],
      ["Loan principal", money.format(principal)],
    ], points: [] };
  }
  if (tool === "ownership-cost") {
    const knownCharges = values.parking + values.clubhouse + values.registration + values.stampDuty + values.taxes
      + values.maintenanceDeposit + values.corpus + values.other;
    const estimatedCharges = values.furnishing + values.contingency;
    return { metrics: [
      ["Property price", money.format(values.price)],
      ["Known charges entered", money.format(knownCharges)],
      ["Additional estimates", money.format(estimatedCharges)],
      ["Estimated acquisition cost", money.format(values.price + knownCharges + estimatedCharges)],
    ], points: [] };
  }
  if (tool === "affordability") {
    const monthlyBudget = Math.max(0, values.income - values.debt - values.expenses - values.buffer);
    const downPayment = Math.min(values.savings, values.downPayment);
    const loan = Math.floor(monthlyBudget / emiFor(1, values.rate, values.tenure));
    return { metrics: [
      ["Illustrative monthly EMI budget", money.format(monthlyBudget)],
      ["Savings used for down payment", money.format(downPayment)],
      ["Illustrative loan amount", money.format(loan)],
      ["Illustrative property budget", money.format(loan + downPayment)],
    ], points: [] };
  }
  if (tool === "rental-yield") {
    const annualRent = values.rentMonthly * 12;
    const netIncome = annualRent * (1 - values.vacancy / 100) - values.maintenanceMonthly * 12;
    return {
      metrics: [
        ["Annual potential rent", money.format(annualRent)],
        ["Annual net income", money.format(netIncome)],
        ["Gross rental yield", pctFormat.format(100 * annualRent / values.price) + "%"],
        ["Estimated net rental yield", pctFormat.format(100 * netIncome / values.price) + "%"],
      ],
      points: [],
    };
  }
  const projection = projectRentVsBuy({
    price: values.price, rentMonthly: values.rentMonthly, maintenanceMonthly: values.maintenanceMonthly,
    downPct: values.downPct, closingPct: values.closingPct, ratePct: values.ratePct,
    tenureYears: values.tenureYears, horizonYears: values.horizonYears, rentEscalationPct: values.rentEscalationPct,
    appreciationPct: values.appreciationPct, investmentReturnPct: values.investmentReturnPct,
    costInflationPct: values.costInflationPct, sellingCostPct: values.sellingCostPct,
  });
  const last = projection.points.at(-1);
  return {
    metrics: [
      ["Monthly EMI", money.format(projection.emi)],
      ["Buyer’s upfront cost", money.format(projection.upfront)],
      ["Buyer’s ending equity", money.format(last?.buyWealth ?? 0)],
      ["Renter’s ending portfolio", money.format(last?.rentWealth ?? 0)],
    ],
    points: projection.points.map(point => [point.year, money.format(point.buyWealth), money.format(point.rentWealth)] as const),
  };
}
