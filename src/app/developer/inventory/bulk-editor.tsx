"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { formatPrice } from "@/lib/format";
import { availabilityOptions } from "@/lib/operations/inventory-schema";
import { processBulkInventory, selectFilteredUnits, type BulkPreview, type BulkRequest } from "./bulk-actions";

const field = "min-h-11 rounded-lg border border-line bg-paper px-3";

export function BulkEditor({ organization, project, units, canPrice, canAvailability, canMetadata, filters }: {
  organization: string; project: string; units: {id: string; unit_number: string; configuration: string}[];
  canPrice: boolean; canAvailability: boolean; canMetadata:boolean; filters:Record<string,string>;
}) {
  const [displayed, setDisplayed] = useState(units);
  const [selected, setSelected] = useState<string[]>([]);
  const [mode, setMode] = useState<BulkRequest["mode"]>(canPrice ? "fixed" : canAvailability ? "availability" : "metadata");
  const [preview, setPreview] = useState<{ request: BulkRequest; result: BulkPreview }>();
  const [message, setMessage] = useState("");
  const [pending, startTransition] = useTransition();
  const availability = mode === "availability";
  const metadata = mode === "metadata";

  function send(request: BulkRequest) {
    setMessage("");
    setPreview(undefined);
    startTransition(async () => {
      try {
        const response = await processBulkInventory(organization, project, request);
        if (response.preview) setPreview({ request, result: response.preview });
        if (response.submitted) setSelected([]);
        setMessage(response.message);
      } catch {
        setMessage("The request could not be completed. Check submission history before retrying.");
      }
    });
  }

  return <details className="space-y-4 rounded-2xl border border-line p-5">
    <summary className="cursor-pointer font-semibold">Prepare a bulk proposal</summary>
    <form className="grid gap-4" onSubmit={event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const value = String(form.get("value") ?? "");
      const measurement = String(form.get("measurementBasis") ?? "");
      const proposedAvailability = String(form.get("availability") ?? "");
      send({
        unitIds: selected, mode, source: String(form.get("source") ?? ""), observedOn: String(form.get("observedOn") ?? ""),
        ...(availability ? { availability: proposedAvailability as BulkRequest["availability"] }
          : { ...(value !== "" ? { value: Number(value) } : {}),
              ...(metadata ? { configuration: String(form.get("configuration") ?? "") } : {}) }),
        ...((mode === "per_sqft" || (metadata && value !== "")) ? { measurementBasis: measurement as BulkRequest["measurementBasis"] } : {}),
      });
    }}>
      <fieldset disabled={pending} className="grid gap-3">
        <legend className="font-medium">Units matching the inventory filters</legend>
        <button type="button" className="justify-self-start underline" onClick={() => {
          setSelected(selected.length === displayed.length ? [] : displayed.map(unit => unit.id));
          setPreview(undefined);
        }}>{selected.length === displayed.length ? "Clear selection" : "Select displayed units"}</button>
        <button type="button" className="justify-self-start underline" onClick={() => startTransition(async () => {
          const result = await selectFilteredUnits(organization, project, filters).catch(() => null);
          if (!result || result.length>200) {
            setMessage(result ? "More than 200 units match. Narrow your filters before selecting all." : "The filtered units could not be loaded.");
            return;
          }
          setDisplayed(result);
          setSelected(result.map(unit => unit.id));
          setPreview(undefined);
          setMessage("");
        })}>Select all matching units</button>
        <div className="grid max-h-56 gap-2 overflow-auto sm:grid-cols-3">{displayed.map(unit => <label key={unit.id} className="flex items-start gap-2">
          <input type="checkbox" checked={selected.includes(unit.id)} onChange={event => {
            setSelected(event.target.checked ? [...selected, unit.id] : selected.filter(id => id !== unit.id));
            setPreview(undefined);
          }}/>{unit.unit_number} · {unit.configuration}
        </label>)}</div>
        <div className="grid gap-3 sm:grid-cols-2" onChange={() => setPreview(undefined)}>
          <label className="grid gap-1">Change<select className={field} value={mode} onChange={event => setMode(event.target.value as BulkRequest["mode"])}>
            {canPrice && <><option value="fixed">Fixed asking price</option><option value="per_sqft">Price per square foot</option>
              <option value="percent">Percentage change</option><option value="adjustment">Add or subtract a fixed amount</option></>}
            {canAvailability && <option value="availability">Availability</option>}
            {canMetadata && <option value="metadata">Configuration or area correction</option>}
          </select></label>
          {availability ? <label className="grid gap-1">Availability<select name="availability" className={field}>
            {availabilityOptions.map(value => <option key={value} value={value}>{value.replaceAll("_"," ")}</option>)}
          </select></label> : <label className="grid gap-1">{mode === "percent" ? "Percentage change (use a minus sign to decrease)" : metadata ? "Corrected area in square feet (optional)" : "Amount in rupees"}
            <input className={field} type="number" name="value" step="0.01" required={!metadata} />
          </label>}
          {metadata && <label className="grid gap-1">Configuration (optional)<input className={field} name="configuration" maxLength={100} /></label>}
          {(mode === "per_sqft" || metadata) && <label className="grid gap-1">Measurement basis<select className={field} name="measurementBasis">
            {["carpet","built_up","super_built_up","saleable","plot"].map(value => <option key={value} value={value}>{value.replaceAll("_"," ")}</option>)}
          </select></label>}
          <label className="grid gap-1">Observation date<input className={field} name="observedOn" type="date" required /></label>
          <label className="grid gap-1">Source reference<input className={field} name="source" minLength={2} maxLength={240} required /></label>
        </div>
      </fieldset>
      <button className={`${field} justify-self-start`} disabled={pending || selected.length === 0}>{pending ? "Checking…" : "Validate and preview"}</button>
    </form>
    {message && <p role="status">{message} <Link className="underline" href={`/developer/submissions?organization=${organization}`}>Submission history</Link></p>}
    {preview && <section className="space-y-3">
      <h2 className="font-semibold">Validated changes</h2>
      <p>{preview.result.selected} selected · {preview.result.rows.length} eligible · {preview.result.errors.length} excluded</p>
      <ul className="max-h-72 space-y-2 overflow-auto text-sm">
        {preview.result.rows.map(row => <li className="border-b border-line pb-2" key={row.unitId}>{row.current.unitNumber}: {
          row.changes ? Object.entries(row.changes).map(([key,value]) => `${key}: ${value}`).join(" · ") : row.availability ? `${row.current.availability ?? "Unconfirmed"} → ${row.availability}`
            : `${row.current.askingPrice === null ? "No price" : formatPrice(row.current.askingPrice,{compact:false})} → ${formatPrice(row.askingPrice ?? 0,{compact:false})}`
        }</li>)}
        {preview.result.errors.map(row => <li key={row.unitId}>{displayed.find(unit => unit.id === row.unitId)?.unit_number ?? row.unitId}: {row.reason}</li>)}
      </ul>
      {preview.result.errors.length === 0 ? <button type="button" className={field} disabled={pending}
        onClick={() => send({ ...preview.request, previewChecksum: preview.result.checksum })}>Submit batch for staff review</button>
        : <p>Correct the excluded rows or remove them and preview again. The batch applies as one transaction.</p>}
    </section>}
  </details>;
}
