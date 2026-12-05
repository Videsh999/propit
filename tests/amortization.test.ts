import assert from "node:assert/strict";
import test from "node:test";
import { amortize } from "../src/lib/finance/amortization";

test("a fixed ₹1.2 crore loan amortizes over 240 payments", () => {
  const result = amortize({ price: 15_000_000, loan: 12_000_000, rate: 8.5, years: 20 });
  assert.ok(result);
  assert.equal(Math.round(result.payment), 104139);
  assert.equal(Math.round(result.totalInterest), 12993309);
  assert.equal(result.schedule.length, 240);
  assert.equal(result.schedule[0].interest, 85000);
  assert.equal(result.schedule.at(-1)?.balance, 0);
  assert.ok(Math.abs(result.schedule.reduce((sum, row) => sum + row.principal, 0) - 12_000_000) < 0.01);
});

test("zero rates and cash purchases do not accrue interest", () => {
  const interestFree = amortize({ price: 1_200_000, loan: 1_200_000, rate: 0, years: 1 });
  assert.equal(interestFree?.payment, 100_000);
  assert.equal(interestFree?.total, 1_200_000);
  const cash = amortize({ price: 1_200_000, loan: 0, rate: 8.5, years: 1 });
  assert.equal(cash?.total, 0);
  assert.deepEqual(cash?.schedule, []);
});

test("rejects an excessive loan, invalid price and term", () => {
  const inputs = { price: 1_000_000, loan: 750_000, rate: 8.5, years: 20 };
  assert.equal(amortize({ ...inputs, loan: inputs.price + 1 }), null);
  assert.equal(amortize({ ...inputs, price: NaN }), null);
  assert.equal(amortize({ ...inputs, years: 40.5 }), null);
});
