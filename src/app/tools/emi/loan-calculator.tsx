"use client";

import { useState } from "react";
import { amortize } from "@/lib/finance/amortization";

const rupees = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const fieldClass = "min-h-11 w-full rounded-md border border-line-strong bg-paper px-3 text-base text-ink";

function NumberControl({ label, value, min, max, step = 1, sliderStep, onChange }: {
  label: string; value: string; min: number; max: number; step?: number; sliderStep?: number; onChange: (value: string) => void;
}) {
  return (
    <div className="grid gap-1">
      <label className="grid gap-1 text-sm font-semibold">
        {label}
        <input type="number" min={min} max={max} step={step} value={value}
          className={fieldClass} onChange={event => onChange(event.target.value)} />
      </label>
      {sliderStep && <input type="range" aria-label={`Adjust ${label.toLowerCase()}`} min={min === 1 && sliderStep > 1 ? sliderStep : min} max={max} step={sliderStep}
        value={value || min} className="min-h-8 w-full accent-accent" onChange={event => onChange(event.target.value)} />}
    </div>
  );
}

export function LoanCalculator({ initialPrice }: { initialPrice: number }) {
  const [price, setPrice] = useState(String(initialPrice));
  const [down, setDown] = useState("20");
  const [loanOverride, setLoanOverride] = useState<string | null>(null);
  const [rate, setRate] = useState("8.5");
  const [years, setYears] = useState("20");
  const [year, setYear] = useState(1);
  const propertyPrice = Number(price);
  const principal = loanOverride === null ? Math.round(propertyPrice * (1 - Number(down) / 100)) : Number(loanOverride);
  const displayedDown = loanOverride === null || !propertyPrice ? down : ((1 - principal / propertyPrice) * 100).toFixed(2);
  const result = [price, down, rate, years, loanOverride ?? "0"].every(value => value !== "") && Number(down) >= 0 && Number(down) <= 100
    ? amortize({ price: propertyPrice, loan: principal, rate: Number(rate), years: Number(years) }) : null;
  const selectedYear = Math.min(year, Number(years));
  const months = result?.schedule.slice((selectedYear - 1) * 12, selectedYear * 12);
  const principalShare = result && result.total > 0 ? (principal / result.total) * 100 : 100;

  return (
    <section aria-label="Loan calculator" className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
      <div className="grid content-start gap-4 rounded-lg border border-line bg-raised p-5">
        <h2 className="text-xl">Loan assumptions</h2>
        <NumberControl label="Property price (₹)" value={price} min={1} max={1_000_000_000} sliderStep={100_000} onChange={value => { setPrice(value); setLoanOverride(null); }} />
        <NumberControl label="Down payment (%)" value={displayedDown} min={0} max={100} step={0.01} sliderStep={1} onChange={value => { setDown(value); setLoanOverride(null); }} />
        <label className="grid gap-1 text-sm font-semibold">
          Loan amount (₹)
          <input type="number" min={0} max={propertyPrice} value={loanOverride ?? (price && down ? principal : "")} onChange={event => setLoanOverride(event.target.value)} className={fieldClass} />
        </label>
        <NumberControl label="Annual interest rate (%)" value={rate} min={0} max={30} step={0.01} sliderStep={0.1} onChange={setRate} />
        <NumberControl label="Loan tenure (years)" value={years} min={1} max={40} sliderStep={1} onChange={setYears} />
        <p className="text-sm text-muted">Illustrative fixed-rate monthly payments. Enter your lender’s rate and tenure. Fees, taxes and rate changes are excluded.</p>
      </div>

      <div className="min-w-0 rounded-lg border border-line bg-raised p-5">
        <h2 className="text-xl">Estimated repayment</h2>
        {result ? <>
          <dl className="tnum my-4 grid gap-3 sm:grid-cols-2">
            <div><dt className="text-sm text-muted">Monthly EMI</dt><dd className="text-3xl font-bold text-accent">{rupees.format(result.payment)}</dd></div>
            <div><dt className="text-sm text-muted">Total repayment</dt><dd className="text-xl font-semibold">{rupees.format(result.total)}</dd></div>
            <div><dt className="text-sm text-muted">Principal</dt><dd>{rupees.format(principal)}</dd></div>
            <div><dt className="text-sm text-muted">Total interest</dt><dd>{rupees.format(result.totalInterest)}</dd></div>
          </dl>
          {principal > 0 && <div aria-hidden="true" className="my-4 h-3 rounded-full"
            style={{ background: `linear-gradient(to right, var(--accent) ${principalShare}%, var(--brand-gold) ${principalShare}%)` }} />}
          {months?.length ? (
            <details className="border-t border-line pt-3">
              <summary className="min-h-11 py-2 font-semibold text-accent">Amortization schedule</summary>
              <label className="mb-3 grid max-w-36 gap-1 text-sm font-semibold">Schedule year
                <select className={fieldClass} value={selectedYear} onChange={event => setYear(Number(event.target.value))}>
                  {Array.from({ length: Number(years) }, (_, index) => <option key={index} value={index + 1}>Year {index + 1}</option>)}
                </select>
              </label>
              <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Monthly loan payments">
                <table className="tnum w-full whitespace-nowrap text-right text-sm">
                  <thead><tr>{["Month", "Payment", "Principal", "Interest", "Balance"].map(label => <th key={label} scope="col" className="px-2 py-1">{label}</th>)}</tr></thead>
                  <tbody>{months.map(month => <tr key={month.month} className="border-t border-line">
                    <th scope="row" className="px-2 py-1">{month.month}</th>
                    {[month.payment, month.principal, month.interest, month.balance].map((amount, index) => <td key={index} className="px-2 py-1">{rupees.format(amount)}</td>)}
                  </tr>)}</tbody>
                </table>
              </div>
            </details>
          ) : <p className="text-sm text-muted">A 100% down payment requires no loan.</p>}
        </> : <p role="status" className="mt-4 text-sm text-muted">Enter a loan amount between zero and the property price and a property price from ₹1 to ₹100 crore, down payment from 0% to 100%, rate from 0% to 30%, and a term from 1 to 40 years.</p>}
      </div>
    </section>
  );
}
