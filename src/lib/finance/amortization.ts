import { z } from "zod";
import { emiFor } from "./rent-vs-buy";

export const loanInputs = z.object({
  price: z.number().int().min(1).max(1_000_000_000),
  loan: z.number().int().min(0),
  rate: z.number().min(0).max(30),
  years: z.number().int().min(1).max(40),
}).refine(({ price, loan }) => loan <= price);

export function amortize(inputs: z.input<typeof loanInputs>) {
  const parsed = loanInputs.safeParse(inputs);
  if (!parsed.success) return null;
  const { loan, rate, years } = parsed.data;
  const payment = emiFor(loan, rate, years);
  let balance = loan;
  let totalInterest = 0;
  const schedule = Array.from({ length: loan > 0 ? years * 12 : 0 }, (_, index) => {
    const interest = balance * rate / 1200;
    const principal = index === years * 12 - 1 ? balance : Math.min(balance, payment - interest);
    balance -= principal;
    totalInterest += interest;
    return { month: index + 1, payment: principal + interest, principal, interest, balance };
  });
  return { payment, total: loan + totalInterest, totalInterest, schedule };
}
