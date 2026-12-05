"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { importFields, importTypes, suggestMappings, type ImportType, type ValidatedRow } from "@/lib/imports/engine";
import { approveImport, cancelImport, createImportDraft, processImportBatch, retryFailedImportRows, validateImport } from "./actions";

type Source = { id: string; name: string; type: string; active: boolean; reliability: string; authorizedUsage: string };
type Job = { id: string; type: ImportType; filename: string; sourceId: string; status: string; createdAt: string; total: number; valid: number; invalid: number; duplicates: number; successful: number; failed: number; skipped: number };
type JobDetail = { job: Job & { revision: number; mapping: Record<string, string>; headers: string[]; canApprove: boolean }; rows: Array<{ rowNumber: number; source: Record<string,string>; values: Record<string,unknown>; issues: Array<{field:string;message:string;severity:"error"|"warning"}>; status: string; error: string }> };
type Result = { ok: boolean; message?: string; [key: string]: unknown };
const title = (value: string) => value.replaceAll("_", " ").replace(/\b\w/g, char => char.toUpperCase());
const timeFormat = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });

export function ImportCenter({ sources, jobs, metrics, detail, canWrite, canApprove, canProcess }:{
  sources: Source[]; jobs: Job[]; metrics: Record<string,number>; detail: JobDetail | null; canWrite: boolean; canApprove: boolean; canProcess: boolean;
}) {
  const [type, setType] = useState<ImportType>("developers");
  const [delimiter, setDelimiter] = useState(",");
  const [draft, setDraft] = useState<{ id:string; type:ImportType; revision:number; headers:string[]; rows:Record<string,string>[] }|null>(null);
  const [mapping, setMapping] = useState<Record<string,string>>({});
  const [dateFormat, setDateFormat] = useState<"ISO"|"DMY"|"MDY">("ISO");
  const [preview, setPreview] = useState<ValidatedRow[]|null>(null);
  const [validationStatus, setValidationStatus] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const selected = detail?.job;
  const fields = draft ? importFields[draft.type] : [];
  const selectedSource = (id:string) => sources.find(source=>source.id===id)?.name ?? "Source";
  const visibleRows = detail?.rows ?? [];
  const readyCount = visibleRows.filter(row=>row.status==="ready"||row.status==="duplicate").length;

  async function handleFile(event:FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setMessage(""); setDraft(null); setPreview(null);
    try {
      const result = await createImportDraft(new FormData(event.currentTarget)) as Result;
      if (!result.ok) { setMessage(result.message ?? "Could not read the CSV."); return; }
      const headers = result.headers as string[]; const nextType = result.type as ImportType;
      setDraft({id:String(result.jobId),type:nextType,revision:1,headers,rows:result.rows as Record<string,string>[]});
      setMapping(suggestMappings(nextType,headers));
    } catch { setMessage("The CSV upload could not be saved. Retry after checking your connection."); }
    finally { setBusy(false); }
  }

  async function runValidation() {
    if (!draft) return; setBusy(true); setMessage("");
    try {
      const result = await validateImport(draft.id,draft.revision,mapping,dateFormat) as Result;
      if (!result.ok) { setMessage(result.message ?? "Validation failed."); return; }
      setDraft({...draft,revision:Number(result.revision)}); setPreview(result.rows as ValidatedRow[]); setValidationStatus(String(result.status));
      setMessage(`${Number(result.valid)} rows without errors; ${Number(result.invalid)} rows need correction.`);
      window.history.replaceState(null,"",`/admin/imports?id=${encodeURIComponent(draft.id)}`);
    } catch { setMessage("The validated preview could not be saved."); }
    finally { setBusy(false); }
  }

  async function approve(jobId:string,revision:number) {
    setBusy(true); setMessage("");
    try { const result=await approveImport(jobId,revision) as Result; if (!result.ok) setMessage(result.message??"Approval failed."); else { setMessage("Import approved. A staff member with processing access can run it in batches."); location.reload(); } }
    catch { setMessage("Approval could not be confirmed."); } finally { setBusy(false); }
  }
  async function process(jobId:string,revision:number) {
    setBusy(true); setMessage("");
    try { const result=await processImportBatch(jobId,revision) as Result; if (!result.ok) setMessage(result.message??"Import processing failed."); else { setMessage(`Batch processed: ${Number(result.processed)} rows. Current status: ${String(result.status)}.`); location.reload(); } }
    catch { setMessage("The processing result could not be confirmed. Reload the job before retrying."); } finally { setBusy(false); }
  }
  async function cancel(jobId:string,revision:number) {
    setBusy(true); setMessage("");
    try { const result=await cancelImport(jobId,revision) as Result; if (!result.ok) setMessage(result.message??"Cancellation failed."); else { setMessage("Import cancelled at a safe batch boundary. Completed records were preserved."); location.reload(); } }
    catch { setMessage("Cancellation could not be confirmed. Reload the job before taking another action."); } finally { setBusy(false); }
  }
  async function retryFailed(jobId:string,revision:number) {
    setBusy(true); setMessage("");
    try { const result=await retryFailedImportRows(jobId,revision) as Result; if (!result.ok) setMessage(result.message??"Failed rows could not be queued."); else { setMessage("Eligible failed rows were queued for retry. Successful rows will remain untouched."); location.reload(); } }
    catch { setMessage("Retry could not be confirmed. Reload the job before retrying again."); } finally { setBusy(false); }
  }

  return <div className="space-y-6">
    <section className="grid grid-cols-2 gap-3 lg:grid-cols-5" aria-label="Import status overview">
      {[ ["All imports",metrics.total], ["Completed",metrics.completed], ["Failed or partial",metrics.failed], ["Awaiting approval",metrics.awaitingApproval], ["Need correction",metrics.needsCorrection] ].map(([label,value])=><div key={String(label)} className="rounded-2xl border border-line bg-paper-raised p-4"><p className="text-sm text-muted">{String(label)}</p><p className="mt-2 text-2xl font-semibold tabular-nums">{Number(value??0).toLocaleString("en-IN")}</p></div>)}
    </section>

    <section className="rounded-2xl border border-line bg-paper-raised p-5 sm:p-7">
      <div className="flex flex-wrap items-start justify-between gap-4"><div><p className="text-xs font-semibold uppercase tracking-wider text-muted">PropIT Data Intelligence</p><h2 className="mt-2 text-xl font-semibold">Start a controlled import</h2><p className="mt-2 max-w-2xl text-sm text-muted">Records are staged, validated, independently approved, and saved as drafts through the existing catalogue workflows.</p></div><nav aria-label="Download import templates" className="flex flex-wrap gap-x-4 gap-y-2 text-sm font-medium underline">{importTypes.map(item=><Link className="min-h-11 content-center" key={item} href={`/api/admin/imports/template?type=${item}`}>{title(item)} template</Link>)}</nav></div>
      {!canWrite ? <p className="mt-5 rounded-xl bg-paper p-4 text-sm text-muted">Your staff role can view imports but cannot upload or map a file.</p> : <form onSubmit={handleFile} className="mt-6 grid gap-4 md:grid-cols-2">
        <label className="grid gap-2 text-sm font-medium">Import type<select name="type" value={type} onChange={event=>setType(event.target.value as ImportType)} className="min-h-11 rounded-xl border border-line bg-paper px-3">{importTypes.map(item=><option key={item} value={item}>{title(item)}</option>)}</select></label>
        <label className="grid gap-2 text-sm font-medium">Data source<select name="sourceId" required defaultValue="" className="min-h-11 rounded-xl border border-line bg-paper px-3"><option value="" disabled>Select a registered source</option>{sources.filter(source=>source.active).map(source=><option key={source.id} value={source.id}>{source.name} · {source.reliability}</option>)}</select></label>
        <label className="grid gap-2 text-sm font-medium">CSV file<input required name="file" type="file" accept=".csv,text/csv" className="min-h-11 rounded-xl border border-line bg-paper p-2"/><span className="font-normal text-muted">UTF-8 CSV · up to 10 MB and 5,000 rows.</span></label>
        <label className="grid gap-2 text-sm font-medium">Delimiter<select name="delimiter" value={delimiter} onChange={event=>setDelimiter(event.target.value)} className="min-h-11 rounded-xl border border-line bg-paper px-3"><option value=",">Comma</option><option value=";">Semicolon</option><option value="\t">Tab</option><option value="|">Pipe</option></select></label>
        <button disabled={busy} className="min-h-11 rounded-xl bg-accent px-5 text-sm font-semibold text-accent-ink disabled:opacity-60 md:col-span-2">{busy?"Reading file…":"Upload and inspect columns"}</button>
      </form>}

      {draft && <div className="mt-7 space-y-5 border-t border-line pt-6">
        <div><h3 className="font-semibold">Map columns · {title(draft.type)}</h3><p className="mt-1 text-sm text-muted">Mapping suggestions match exact names and known aliases. Review each field before validation.</p></div>
        {draft.type==="units"&&<p className="rounded-xl bg-paper p-4 text-sm text-muted">Unit imports require an existing PropIT project ID, carpet area and its unit, total asking price and explicit currency. This first version stores carpet area in square feet and records a dated price and availability observation.</p>}
        {fields.map(field=><div key={field.key} className="grid gap-3 rounded-xl border border-line bg-paper p-4 md:grid-cols-[1fr_1fr_1fr]"><div><p className="text-sm font-semibold">{field.label}{field.required&&<span className="text-red-700"> *</span>}</p><p className="mt-1 text-xs text-muted">{field.type} · {field.required?"Required":"Optional"}</p></div><label className="grid gap-1 text-xs text-muted">CSV column<select aria-label={`Map ${field.label}`} value={mapping[field.key]??""} onChange={event=>setMapping(current=>({...current,[field.key]:event.target.value}))} className="min-h-10 rounded-lg border border-line bg-paper-raised px-2 text-sm text-ink"><option value="">Ignore this field</option>{draft.headers.map(header=><option key={header} value={header}>{header}</option>)}</select></label><div className="min-w-0"><p className="text-xs text-muted">Example value</p><p className="mt-1 truncate text-sm" title={draft.rows[0]?.[mapping[field.key]??""]}>{mapping[field.key]? draft.rows[0]?.[mapping[field.key]]||"(empty)":"Not mapped"}</p></div></div>)}
        {draft.type==="units"&&<label className="grid max-w-sm gap-2 text-sm font-medium">Date format<select value={dateFormat} onChange={event=>setDateFormat(event.target.value as "ISO"|"DMY"|"MDY")} className="min-h-11 rounded-xl border border-line bg-paper px-3"><option value="ISO">ISO · YYYY-MM-DD</option><option value="DMY">Day / month / year</option><option value="MDY">Month / day / year</option></select></label>}
        <button type="button" disabled={busy} onClick={runValidation} className="min-h-11 rounded-xl bg-accent px-5 text-sm font-semibold text-accent-ink disabled:opacity-60">{busy?"Validating…":"Validate and save preview"}</button>
        {preview&&<div className="space-y-3"><div className="flex flex-wrap items-center justify-between gap-3"><h4 className="font-semibold">Preview · {validationStatus.replaceAll("_"," ")}</h4><a className="min-h-11 content-center text-sm underline" href={`/api/admin/imports/${draft.id}/report`}>Download row report (first 250 rows)</a></div><div className="overflow-x-auto rounded-xl border border-line"><table className="w-full min-w-[720px] text-left text-sm"><thead className="bg-paper"><tr><th className="p-3">Row</th><th className="p-3">Normalized values</th><th className="p-3">Validation</th></tr></thead><tbody>{preview.map(row=><tr key={row.rowNumber} className="border-t border-line align-top"><td className="p-3 tabular-nums">{row.rowNumber}</td><td className="max-w-lg p-3"><code className="whitespace-pre-wrap break-words text-xs">{JSON.stringify(row.values,null,2)}</code></td><td className="p-3"><ul className="space-y-1">{row.issues.length?row.issues.map((issue,index)=><li key={`${issue.field}-${index}`} className={issue.severity==="error"?"text-red-700":"text-amber-800"}>{issue.field}: {issue.message}</li>):<li className="text-green-800">Ready for review</li>}</ul></td></tr>)}</tbody></table></div></div>}
      </div>}
    </section>

    {selected&&<section className="rounded-2xl border border-line bg-paper-raised p-5 sm:p-7"><div className="flex flex-wrap items-start justify-between gap-4"><div><p className="text-sm text-muted">{selectedSource(selected.sourceId)} · {title(selected.type)}</p><h2 className="mt-1 text-xl font-semibold">{selected.filename}</h2><p className="mt-2 text-sm text-muted">Status: {title(selected.status)} · {selected.successful} saved · {selected.failed} failed · {selected.skipped} skipped</p></div><p className="text-sm text-muted">Revision {selected.revision} · {selected.total} rows</p></div>
      {visibleRows.length>0&&<div className="mt-5 max-h-[520px] overflow-auto rounded-xl border border-line"><table className="w-full min-w-[680px] text-left text-sm"><thead className="sticky top-0 bg-paper"><tr><th className="p-3">Row</th><th className="p-3">Status</th><th className="p-3">Issues / outcome</th></tr></thead><tbody>{visibleRows.map(row=><tr key={row.rowNumber} className="border-t border-line align-top"><td className="p-3">{row.rowNumber}</td><td className="p-3">{title(row.status)}</td><td className="p-3">{row.error||row.issues.map(issue=>issue.message).join(" · ")||JSON.stringify(row.values)}</td></tr>)}</tbody></table></div>}
      <div className="mt-5 flex flex-wrap gap-3">{canApprove&&selected.status==="awaiting_approval"&&selected.canApprove&&<button disabled={busy} onClick={()=>approve(selected.id,selected.revision)} className="min-h-11 rounded-xl bg-accent px-5 text-sm font-semibold text-accent-ink">Approve import</button>}{canProcess&&(selected.status==="approved"||selected.status==="processing")&&<button disabled={busy} onClick={()=>process(selected.id,selected.revision)} className="min-h-11 rounded-xl bg-accent px-5 text-sm font-semibold text-accent-ink">{selected.status==="approved"?"Process first batch":"Process next batch"}</button>}{canProcess&&selected.failed>0&&(selected.status==="failed"||selected.status==="partially_completed")&&<button disabled={busy} onClick={()=>retryFailed(selected.id,selected.revision)} className="min-h-11 rounded-xl border border-line px-5 text-sm font-semibold">Retry eligible failed rows</button>}{canWrite&&["uploaded","mapping_required","validation_failed","awaiting_approval","approved","processing"].includes(selected.status)&&<button disabled={busy} onClick={()=>cancel(selected.id,selected.revision)} className="min-h-11 rounded-xl border border-line px-5 text-sm font-semibold">Cancel import</button>}{selected.status==="awaiting_approval"&&!canApprove&&<p className="self-center text-sm text-muted">Awaiting approval by a different staff member.</p>}{selected.status==="processing"&&<p className="self-center text-sm text-muted">{readyCount.toLocaleString("en-IN")} validated rows are available in this page preview; use batch processing to continue.</p>}</div>
    </section>}

    <section className="overflow-hidden rounded-2xl border border-line bg-paper-raised"><div className="flex flex-wrap items-end justify-between gap-3 p-5"><div><p className="text-xs font-semibold uppercase tracking-wider text-muted">Persistent job history</p><h2 className="mt-1 text-xl font-semibold">Recent imports</h2></div><nav className="flex flex-wrap gap-4 text-sm underline"><Link href="/admin/data-sources">Data sources</Link><Link href="/admin/data-quality">Data quality</Link></nav></div>{jobs.length?<div className="overflow-x-auto"><table className="w-full min-w-[760px] text-left text-sm"><thead className="bg-paper"><tr><th className="p-3">File</th><th className="p-3">Type</th><th className="p-3">Status</th><th className="p-3">Rows</th><th className="p-3">Created (IST)</th><th className="p-3">Details</th></tr></thead><tbody>{jobs.map(job=><tr key={job.id} className="border-t border-line"><td className="p-3">{job.filename}</td><td className="p-3">{title(job.type)}</td><td className="p-3">{title(job.status)}</td><td className="p-3 tabular-nums">{job.successful}/{job.total} saved · {job.invalid} invalid</td><td className="p-3">{timeFormat.format(new Date(job.createdAt))}</td><td className="p-3"><Link className="min-h-11 content-center underline" href={`/admin/imports?id=${job.id}`}>Open</Link></td></tr>)}</tbody></table></div>:<p className="p-5 text-sm text-muted">No import jobs have been created yet.</p>}</section>
    {message&&<p role="status" aria-live="polite" className="rounded-xl border border-line bg-paper-raised p-4 text-sm">{message}</p>}
  </div>;
}
