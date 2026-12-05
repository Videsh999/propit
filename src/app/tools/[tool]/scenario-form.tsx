"use client";

import { useState } from "react";
import { scenarioResults, scenarios, type Scenario } from "@/lib/finance/scenarios";

export function ScenarioForm({ tool }: { tool: Scenario }) {
  const { fields, help } = scenarios[tool];
  const [values, setValues] = useState(() => Object.fromEntries(fields.map(([key, , initial]) => [key, String(initial)])));
  const result = scenarioResults(tool, values);
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <section aria-label="Scenario assumptions" className="grid gap-3 rounded-lg border border-line bg-raised p-5 sm:grid-cols-2">
        {fields.map(([key, label, , min, max, step]) => <label key={key} className="grid min-w-0 gap-1 text-sm font-semibold">
          {label}
          <input type="number" min={min} max={max} step={step} value={values[key]} required
            onChange={event => setValues({ ...values, [key]: event.target.value })}
            className="min-h-11 w-full rounded-md border border-line-strong bg-paper px-3 text-base" />
        </label>)}
      </section>
      <section className="min-w-0 rounded-lg border border-line bg-raised p-5">
        <h2 className="text-xl">Scenario results</h2>
        {result ? <dl className="tnum my-4 grid grid-cols-2 gap-3">
          {result.metrics.map(([label, value]) => <div key={label}><dt className="text-sm text-muted">{label}</dt><dd className="break-words text-lg font-semibold">{value}</dd></div>)}
        </dl> : <p role="status" className="my-4 text-sm text-muted">{tool === "decision-lab" ? "Check the assumption ranges. The baseline rate plus the rate change must be between 0% and 30%." : "Enter a valid number within the range of each assumption."}</p>}
        <p className="text-sm text-muted">{help}</p>
        {result?.points.length ? <details className="mt-5 border-t border-line pt-3">
          <summary className="min-h-11 py-2 font-semibold text-accent">Year-by-year projection</summary>
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Annual scenario balances">
            <table className="tnum w-full whitespace-nowrap text-right text-sm">
              <thead><tr><th scope="col" className="p-2">Year</th><th scope="col" className="p-2">Buyer equity</th><th scope="col" className="p-2">Renter portfolio</th></tr></thead>
              <tbody>{result.points.map(([year, buy, rent]) => <tr key={year} className="border-t border-line"><th scope="row" className="p-2">{year}</th><td className="p-2">{buy}</td><td className="p-2">{rent}</td></tr>)}</tbody>
            </table>
          </div>
        </details> : null}
      </section>
    </div>
  );
}
