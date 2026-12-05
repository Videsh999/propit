import assert from "node:assert/strict";
import test from "node:test";
import { scenarioResults, scenarios, type Scenario } from "../src/lib/finance/scenarios";

function defaults(tool: Scenario) {
  return Object.fromEntries(scenarios[tool].fields.map(([key, , value]) => [key, String(value)]));
}

test("rental yield deducts vacancy and expenses and rejects a zero price", () => {
  const input = { price: "1000000", rentMonthly: "10000", maintenanceMonthly: "1000", vacancy: "10" };
  assert.deepEqual(scenarioResults("rental-yield", input)?.metrics.map(([, value]) => value), ["₹1,20,000", "₹96,000", "12%", "9.6%"]);
  assert.equal(scenarioResults("rental-yield", { ...input, price: "0" }), null);
});

test("acquisition cost preserves entered charges versus estimates", () => {
  const input = { ...defaults("ownership-cost"), price: "1000000", stampDuty: "10000", furnishing: "20000" };
  assert.deepEqual(scenarioResults("ownership-cost", input)?.metrics.map(([, value]) => value), ["₹10,00,000", "₹10,000", "₹20,000", "₹10,30,000"]);
});

test("affordability respects savings and recovers a zero-interest term", () => {
  const input = { ...defaults("affordability"), income: "40000", debt: "0", expenses: "20000", buffer: "10000",
    savings: "200000", downPayment: "250000", rate: "0", tenure: "1" };
  const result = scenarioResults("affordability", input);
  assert.ok(result);
  assert.deepEqual(result.metrics.map(([, value]) => value), ["₹10,000", "₹2,00,000", "₹1,20,000", "₹3,20,000"]);
});

test("buy versus rent preserves matching starting capital and validates the horizon", () => {
  const input = { ...defaults("buy-vs-rent"), downPct: "100", horizonYears: "1", closingPct: "0", sellingCostPct: "0" };
  const result = scenarioResults("buy-vs-rent", input);
  assert.ok(result);
  assert.deepEqual(result.points[0], [0, "₹1,50,00,000", "₹1,50,00,000"]);
  assert.equal(result.points.length, 2);
  assert.equal(scenarioResults("buy-vs-rent", { ...input, horizonYears: "100" }), null);
});

test("Decision Lab calculates rate and expense changes against the same principal", () => {
  const input = defaults("decision-lab");
  const defaultResults = scenarioResults("decision-lab", input);
  assert.ok(defaultResults);
  const metrics = Object.fromEntries(defaultResults.metrics);
  assert.equal(metrics["Baseline monthly EMI"], "₹1,17,156");
  assert.equal(metrics["Scenario monthly EMI"], "₹1,34,781");
  assert.equal(metrics["Annual expense change"], "₹2,11,502");

  const lower = scenarioResults("decision-lab", { ...input, rateChange: "-8.5" });
  assert.ok(lower);
  assert.equal(Object.fromEntries(lower.metrics)["Scenario monthly EMI"], "₹56,250");
  const cash = scenarioResults("decision-lab", { ...input, downPct: "100", scenarioExpenses: "5000" });
  assert.ok(cash);
  assert.equal(Object.fromEntries(cash.metrics)["Annual expense change"], "₹60,000");
  assert.equal(scenarioResults("decision-lab", { ...input, rateChange: "-9" }), null);
});
