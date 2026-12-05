"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { formatPrice } from "@/lib/format";
import { developerImportFields, type DeveloperImportKind } from "@/lib/imports/developer-fields";
import { validateDeveloperCsv, type ImportResult } from "./actions";

const style="min-h-11 rounded-lg border border-line bg-paper px-3";
type Category = DeveloperImportKind;

export function DeveloperCsvForm({organization,project,canPrice,canAvailability,canUnits,recovery}:{
  organization:string;project:string|null;canPrice:boolean;canAvailability:boolean;canUnits:boolean;
  recovery?:{id:string;revision:number;category:Category};
}) {
  const [category,setCategory]=useState<Category>(recovery?.category ?? (!project ? "projects" : canUnits ? "units" : canPrice ? "price_observations" : "availability_observations"));
  const [headers,setHeaders]=useState<string[]>();
  const [mapping,setMapping]=useState<Record<string,string>>({});
  const [result,setResult]=useState<ImportResult>({message:""});
  const [pending,startTransition]=useTransition();
  const keys=developerImportFields[category].map(field=>field.key).join(",");
  const reset=()=>{setHeaders(undefined);setMapping({});setResult({message:""});};

  return <form className="grid gap-4" onSubmit={event=>{
    event.preventDefault();
    const button=(event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const submitted=new FormData(event.currentTarget);
    submitted.set("operation",button?.value ?? "map");
    if (button?.value==="submit" && result.checksum) submitted.set("checksum",result.checksum);
    startTransition(async ()=>{
      try {
        const next=await validateDeveloperCsv(organization,project,submitted);
        if (next.headers && next.mapping) {setHeaders(next.headers);setMapping(next.mapping);}
        setResult(next);
      } catch {setResult({message:"The import request failed. Check submission history before retrying."});}
    });
  }}>
    {recovery && <><p>Resubmit corrected rows for revision {recovery.revision} of the selected import.</p>
      <input type="hidden" name="submissionId" value={recovery.id}/><input type="hidden" name="revision" value={recovery.revision}/>
    </>}
    <fieldset disabled={pending} className="grid gap-4">
      <label className="grid gap-1">Import category<select className={style} name="category" value={category} onChange={event=>{setCategory(event.target.value as Category);reset();}}>
        {!project && <option value="projects">New projects</option>}
        {canUnits && <option value="units">New units</option>}
        {canPrice && <option value="price_observations">Price observations</option>}
        {canAvailability && <option value="availability_observations">Availability observations</option>}
      </select></label>
      <a className="underline" download={`propit-${category}.csv`} href={`data:text/csv;charset=utf-8,${encodeURIComponent(keys+"\n")}`}>Download CSV template</a>
      <label className="grid gap-1">CSV file<input type="file" name="csv" accept=".csv,text/csv" required onChange={reset}/></label>
      {!headers ? <button className={`${style} justify-self-start`} value="map">Read columns</button> : <>
        <h2 className="font-semibold">Map CSV columns</h2>
        <div className="grid gap-3 sm:grid-cols-2">{developerImportFields[category].map(field=><label key={field.key} className="grid gap-1">
          {field.label}{field.required ? " (required)" : ""}
          <select className={style} name={`column:${field.key}`} required={field.required} value={mapping[field.key] ?? ""} onChange={event=>{
            setMapping({...mapping,[field.key]:event.target.value});setResult({message:""});
          }}>
            <option value="">Choose column</option>{headers.map(header=><option key={header}>{header}</option>)}
          </select>
        </label>)}</div>
        <button className={`${style} justify-self-start`} value="preview">Validate against project inventory</button>
      </>}
      {((result.rows?.length ?? 0)>0 || (result.errors?.length ?? 0)>0) && <section className="space-y-2">
        <h2 className="font-semibold">Review import results</h2>
        <p>{result.rows?.length ?? 0} eligible · {new Set(result.errors?.map(issue=>issue.rowNumber)).size} rows with errors</p>
        <ul className="max-h-80 space-y-2 overflow-auto">
          {result.rows?.map(row=><li key={row.rowNumber}>Row {row.rowNumber} · {row.current?.unitNumber ?? row.unitNumber ?? row.name} · {row.current ? (row.availability
            ? `${row.current.availability ?? "Unconfirmed"} → ${row.availability}`
            : `${row.current.askingPrice == null ? "No previous price" : formatPrice(row.current.askingPrice)} → ${formatPrice(row.askingPrice)}`) : row.locality ?? "Ready for review"}</li>)}
          {result.errors?.map((issue,index)=><li key={index}>Row {issue.rowNumber}: {issue.reason}</li>)}
        </ul>
        {result.checksum && result.errors?.length===0 && <button className={style} value="submit">Submit validated CSV for review</button>}
      </section>}
    </fieldset>
    {pending && <p role="status">Checking CSV…</p>}
    {result.message && <p role="status">{result.message} {result.submitted && <Link className="underline" href={`/developer/submissions?organization=${organization}`}>Open submission history</Link>}</p>}
  </form>;
}
