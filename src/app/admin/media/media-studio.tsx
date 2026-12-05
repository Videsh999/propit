"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Img } from "@/components/ui/img";

type Workspace = "media" | "documents";
type Asset = {
  id: string; category: string; classification: string; original_filename: string; mime_type: string; byte_size: number;
  width: number | null; height: number | null; caption: string; alt_text: string; current_version: number;
  uploaded_by: string;
  review_status: string; publication_status: string; processing_status: string; checksum: string; duplicate_of: string | null;
  created_at: string; archived_at: string | null; published_version: number | null; room_tag: string; linked_type: string | null; linked_id: string | null; latest_reason: string | null;
  variants: { role: string; url: string; width: number | null; height: number | null; mime_type: string }[];
};
type Data = { records: Asset[]; stats: Record<string, number> };
type AssetDetail = { asset: Record<string, unknown>; versions: { version: number; mimeType: string; byteSize: number; checksum: string; uploadedBy: string; createdAt: string; published: boolean; roomTag: string; caption: string; variants: { role: string; mimeType: string; width: number | null; height: number | null; publicUrl: string | null }[] }[]; reviews: { version: number; decision: string; reason: string; reviewer: string; createdAt: string }[] };
type Options = { properties: { id: string; title: string }[]; projects: { id: string; name: string }[]; developers: { id: string; name: string }[] };
type QueueItem = { name: string; progress: number; state: string; file: File; fields: Record<string, string> };

const categories = [
  ["property_photo", "Property photograph"], ["project_photo", "Project photograph"], ["developer_logo", "Developer logo"],
  ["developer_cover", "Developer cover"], ["architectural_render", "Architectural render"], ["master_plan", "Master plan"],
  ["floor_plan", "Floor plan"], ["brochure", "Brochure"], ["property_video", "Property video"],
  ["construction_photo", "Construction progress"], ["locality_photo", "Locality photograph"],
  ["verification_document", "Verification document"], ["business_document", "Business document"], ["supporting_document", "Supporting document"],
];
const title = (value: string) => value.replaceAll("_", " ").replace(/\b\w/g, part => part.toUpperCase());
const indianNumber = new Intl.NumberFormat("en-IN");
const dateFormat = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" });

export function MediaStudio({ workspace, canReview, canPublish, canWrite }: {
  workspace: Workspace; canReview: boolean; canPublish: boolean; canWrite: boolean;
}) {
  const [data, setData] = useState<Data | null>(null);
  const [options, setOptions] = useState<Options>({ properties: [], projects: [], developers: [] });
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [category, setCategory] = useState("");
  const [mimeType, setMimeType] = useState("");
  const [projectFilter, setProjectFilter] = useState("");
  const [developerFilter, setDeveloperFilter] = useState("");
  const [propertyFilter, setPropertyFilter] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [view, setView] = useState<"grid" | "list">("grid");
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [assetDetail, setAssetDetail] = useState<AssetDetail | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const activeUpload = useRef<XMLHttpRequest | null>(null);
  const [form, setForm] = useState({ category: workspace === "documents" ? "verification_document" : "property_photo", classification: "photograph", targetType: "property", targetId: "", role: "gallery", order: "0", caption: "", altText: "", sourceReference: "", usageRights: "", replaceAssetId: "", roomTag: "" });

  const refresh = useCallback(async () => {
    const params = new URLSearchParams({ workspace, q: query, status, category, mimeType, project: projectFilter, developer: developerFilter, property: propertyFilter, from, to });
    const response = await fetch(`/api/admin/media?${params}`, { cache: "no-store" });
    if (!response.ok) throw new Error((await response.json()).error ?? "Media library is unavailable.");
    setData(await response.json());
  }, [workspace, query, status, category, mimeType, projectFilter, developerFilter, propertyFilter, from, to]);

  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams({ workspace, q: query, status, category, mimeType, project: projectFilter, developer: developerFilter, property: propertyFilter, from, to });
    fetch(`/api/admin/media?${params}`, { cache: "no-store" }).then(async response => {
      if (!response.ok) throw new Error((await response.json()).error ?? "Media library is unavailable.");
      const next = await response.json() as Data;
      if (!cancelled) setData(next);
    }).catch(error => { if (!cancelled) setError(error instanceof Error ? error.message : "Media library is unavailable."); });
    fetch("/api/admin/media?options=1", { cache: "no-store" }).then(async response => {
      if (response.ok) setOptions(await response.json());
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [workspace, query, status, category, mimeType, projectFilter, developerFilter, propertyFilter, from, to]);

  function upload(fileList: FileList | null) {
    if (!fileList?.length) return;
    const files = Array.from(fileList);
    setError("");
    const fileFields = { ...form };
    setQueue(files.map(file => ({ name: file.name, progress: 0, state: "Queued", file, fields: fileFields })));
    setBusy(true);
    void (async () => {
      for (const [index, file] of files.entries()) await sendFile(file, index, fileFields);
      setBusy(false);
      await refresh().catch(cause => setError(cause instanceof Error ? cause.message : "Refresh failed."));
    })();
    if (fileInput.current) fileInput.current.value = "";
  }

  function sendFile(file: File, index: number, fields: Record<string, string>) {
    const setItem = (state: string, progress = 0) => setQueue(current => current.map((entry, position) => position === index ? { ...entry, state, progress } : entry));
    setItem("Uploading");
    const body = new FormData();
    body.append("file", file);
    Object.entries(fields).forEach(([key, value]) => body.append(key, value));
    return new Promise<void>(resolve => {
      const xhr = new XMLHttpRequest();
      activeUpload.current = xhr;
      xhr.open("POST", "/api/admin/media");
      xhr.upload.onprogress = event => { if (event.lengthComputable) setItem("Uploading", Math.round(event.loaded / event.total * 100)); };
      xhr.onload = () => {
        activeUpload.current = null;
        if (xhr.status >= 200 && xhr.status < 300) setItem("Pending review", 100);
        else { try { setItem(JSON.parse(xhr.responseText).error ?? "Upload failed"); } catch { setItem("Upload failed"); } }
        resolve();
      };
      xhr.onerror = () => { activeUpload.current = null; setItem("Network error during upload"); resolve(); };
      xhr.onabort = () => { activeUpload.current = null; setItem("Upload cancelled"); resolve(); };
      xhr.send(body);
    });
  }

  async function retryFile(item: QueueItem, index: number) {
    setBusy(true);
    await sendFile(item.file, index, item.fields);
    setBusy(false);
    await refresh().catch(cause => setError(cause instanceof Error ? cause.message : "Refresh failed."));
  }

  async function action(body: object) {
    setError("");
    setBusy(true);
    try {
      const response = await fetch("/api/admin/media", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!response.ok) throw new Error((await response.json()).error ?? "Action failed.");
      await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Action failed."); }
    finally { setBusy(false); }
  }

  async function toggleDetails(id: string) {
    if (expanded === id) { setExpanded(null); setAssetDetail(null); return; }
    setExpanded(id); setAssetDetail(null);
    try {
      const response = await fetch(`/api/admin/media?detail=${encodeURIComponent(id)}`, { cache: "no-store" });
      if (!response.ok) throw new Error("Asset history is unavailable.");
      setAssetDetail(await response.json() as AssetDetail);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Asset history is unavailable."); }
  }

  function reviewAction(asset: Asset, decision: "approve" | "request_changes" | "reject") {
    const reason = decision === "approve" ? "" : window.prompt(decision === "reject" ? "Why should this version be rejected?" : "What needs to be corrected?");
    if (decision !== "approve" && (!reason || reason.trim().length < 4)) return;
    void action({ intent: "review", id: asset.id, version: asset.current_version, decision, reason: reason?.trim() ?? "" });
  }

  const documents = workspace === "documents";
  const numberStat = (key: string) => indianNumber.format(data?.stats[key] ?? 0);
  return <div className="space-y-6">
    <section className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Media operations">
      {[...(documents ? [["Total documents", "total"], ["Pending review", "pending"], ["Archived", "archived"], ["Storage", "storage_bytes"]] : [["Library assets", "total"], ["Pending review", "pending"], ["Published", "published"], ["Storage used", "storage_bytes"]])].map(([label, key]) => <div key={key} className="rounded-2xl border border-line bg-paper p-4"><p className="text-xs text-muted">{label}</p><p className="mt-2 text-xl font-semibold">{key === "storage_bytes" ? `${(Number(data?.stats[key] ?? 0) / 1024 / 1024).toFixed(1)} MB` : numberStat(key)}</p></div>)}
    </section>

    {canWrite && <section className="rounded-2xl border border-line bg-paper p-5" aria-labelledby="upload-heading">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 id="upload-heading" className="text-lg font-semibold">Upload studio</h2><p className="mt-1 text-sm text-muted">Files remain private until a reviewer approves them and an authorized publisher publishes them.</p></div><button type="button" onClick={() => fileInput.current?.click()} className="min-h-11 rounded-xl bg-forest px-4 text-sm font-semibold text-white">Choose files</button></div>
      <div role="button" tabIndex={0} onClick={() => fileInput.current?.click()} onKeyDown={event => { if (event.key === "Enter" || event.key === " ") fileInput.current?.click(); }} onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); upload(event.dataTransfer.files); }} className="mt-4 grid min-h-32 place-items-center rounded-2xl border border-dashed border-line bg-raised px-4 text-center text-sm text-muted">Drop multiple files here or choose files · up to 20 MB each</div>
      <input ref={fileInput} type="file" multiple className="sr-only" accept={documents ? "application/pdf,.pdf" : "image/jpeg,image/png,image/webp,image/avif,video/mp4,application/pdf"} onChange={event => upload(event.currentTarget.files)} />
      <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {!documents && <label className="grid gap-1 text-sm font-medium">Upload action<select value={form.replaceAssetId} onChange={event => { const selected = data?.records.find(asset => asset.id === event.target.value); setForm({ ...form, replaceAssetId: event.target.value, ...(selected ? { category: selected.category, classification: selected.classification, roomTag: selected.room_tag } : {}) }); }} className="min-h-11 rounded-xl border border-line bg-raised px-3"><option value="">Create a new asset</option>{(data?.records ?? []).filter(asset => asset.publication_status === "published" && (asset.mime_type.startsWith("image/") || asset.mime_type === "application/pdf") && !asset.archived_at).map(asset => <option key={asset.id} value={asset.id}>New version · {asset.original_filename} · v{asset.current_version}</option>)}</select><span className="text-xs font-normal text-muted">Published media stays visible while a replacement is reviewed.</span></label>}
        <label className="grid gap-1 text-sm font-medium">Category<select value={form.category} onChange={event => setForm({ ...form, category: event.target.value, classification: event.target.value.includes("document") ? "document" : "photograph" })} className="min-h-11 rounded-xl border border-line bg-raised px-3">{categories.filter(([key]) => documents ? key.includes("document") : !key.includes("document")).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></label>
        <label className="grid gap-1 text-sm font-medium">Image classification<select value={form.classification} onChange={event => setForm({ ...form, classification: event.target.value })} className="min-h-11 rounded-xl border border-line bg-raised px-3"><option value="photograph">Genuine photograph</option><option value="developer_render">Developer render</option><option value="conceptual_illustration">Conceptual illustration</option><option value="document">Document</option><option value="video">Video</option></select></label>
        <label className="grid gap-1 text-sm font-medium">Attach to<select value={form.targetType} onChange={event => setForm({ ...form, targetType: event.target.value, targetId: "" })} className="min-h-11 rounded-xl border border-line bg-raised px-3"><option value="property">Property</option><option value="project">Project</option><option value="developer">Developer</option></select></label>
        <label className="grid gap-1 text-sm font-medium">Target<select required value={form.targetId} onChange={event => setForm({ ...form, targetId: event.target.value })} className="min-h-11 rounded-xl border border-line bg-raised px-3"><option value="">Select a {form.targetType}</option>{(form.targetType === "property" ? options.properties.map(item => ({ id: item.id, name: item.title })) : form.targetType === "project" ? options.projects : options.developers).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label className="grid gap-1 text-sm font-medium">Caption<input value={form.caption} onChange={event => setForm({ ...form, caption: event.target.value })} maxLength={240} className="min-h-11 rounded-xl border border-line bg-raised px-3" /></label>
        {!documents && <label className="grid gap-1 text-sm font-medium">Photo category<select value={form.roomTag} onChange={event => setForm({ ...form, roomTag: event.target.value })} className="min-h-11 rounded-xl border border-line bg-raised px-3"><option value="">Unspecified</option>{["Exterior", "Interior", "Living room", "Bedroom", "Kitchen", "Amenities", "Master plan", "Floor plan", "Construction progress", "Architectural render", "Balcony view", "Other"].map(option => <option key={option} value={option}>{option}</option>)}</select></label>}
        <label className="grid gap-1 text-sm font-medium">Alternative text<input value={form.altText} onChange={event => setForm({ ...form, altText: event.target.value })} maxLength={500} className="min-h-11 rounded-xl border border-line bg-raised px-3" /></label>
        <label className="grid gap-1 text-sm font-medium">Source<input value={form.sourceReference} onChange={event => setForm({ ...form, sourceReference: event.target.value })} maxLength={1000} className="min-h-11 rounded-xl border border-line bg-raised px-3" /></label>
        <label className="grid gap-1 text-sm font-medium">Usage rights<input value={form.usageRights} onChange={event => setForm({ ...form, usageRights: event.target.value })} maxLength={1000} className="min-h-11 rounded-xl border border-line bg-raised px-3" /></label>
        <label className="grid gap-1 text-sm font-medium">Gallery role<select value={form.role} onChange={event => setForm({ ...form, role: event.target.value })} className="min-h-11 rounded-xl border border-line bg-raised px-3"><option value="cover">Cover</option><option value="gallery">Gallery</option><option value="floor_plan">Floor plan</option><option value="brochure">Brochure</option><option value="logo">Logo</option><option value="construction">Construction progress</option><option value="other">Other</option></select></label>
      </div>
      {queue.length > 0 && <ul className="mt-4 space-y-2" aria-live="polite">{queue.map((item, index) => <li key={`${item.name}-${index}`} className="rounded-xl bg-raised p-3 text-sm"><div className="flex flex-wrap items-center justify-between gap-3"><span className="truncate">{item.name}</span><div className="flex items-center gap-2"><span>{item.state}</span>{item.state === "Uploading" && <button type="button" onClick={() => activeUpload.current?.abort()} className="min-h-9 rounded-lg border border-line px-2">Cancel</button>}{!busy && item.state !== "Pending review" && item.state !== "Queued" && <button type="button" onClick={() => void retryFile(item, index)} className="min-h-9 rounded-lg border border-line px-2">Retry</button>}</div></div><div className="mt-2 h-1.5 overflow-hidden rounded-full bg-line"><div className="h-full bg-forest transition-[width]" style={{ width: `${item.progress}%` }} /></div></li>)}</ul>}
    </section>}

    <section className="rounded-2xl border border-line bg-paper p-4 sm:p-5" aria-labelledby="library-heading">
      <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 id="library-heading" className="text-lg font-semibold">{documents ? "Private document center" : "Central media library"}</h2><p className="mt-1 text-sm text-muted">{documents ? "Restricted records require a staff permission check for every preview." : "Only approved, published derivatives can appear in the public catalogue."}</p></div><div className="flex gap-2"><button className={`min-h-10 rounded-lg border px-3 text-sm ${view === "grid" ? "border-forest bg-raised" : "border-line"}`} onClick={() => setView("grid")}>Grid</button><button className={`min-h-10 rounded-lg border px-3 text-sm ${view === "list" ? "border-forest bg-raised" : "border-line"}`} onClick={() => setView("list")}>List</button></div></div>
      <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4"><label className="sr-only" htmlFor="media-search">Search files</label><input id="media-search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search filename, caption or alt text" className="min-h-11 rounded-xl border border-line bg-raised px-3 text-sm" /><select value={category} onChange={event => setCategory(event.target.value)} aria-label="Filter by category" className="min-h-11 rounded-xl border border-line bg-raised px-3 text-sm"><option value="">All categories</option>{categories.filter(([key]) => documents ? key.includes("document") : !key.includes("document")).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select><select value={mimeType} onChange={event => setMimeType(event.target.value)} aria-label="Filter by file type" className="min-h-11 rounded-xl border border-line bg-raised px-3 text-sm"><option value="">All file types</option><option value="image/jpeg">JPEG</option><option value="image/png">PNG</option><option value="image/webp">WebP</option><option value="image/avif">AVIF</option><option value="application/pdf">PDF</option><option value="video/mp4">MP4 video</option></select><select value={status} onChange={event => setStatus(event.target.value)} aria-label="Filter by review status" className="min-h-11 rounded-xl border border-line bg-raised px-3 text-sm"><option value="">All review states</option>{["pending_review", "changes_requested", "approved", "rejected", "archived"].map(value => <option key={value} value={value}>{title(value)}</option>)}</select></div>
      <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-5"><select value={developerFilter} onChange={event => setDeveloperFilter(event.target.value)} aria-label="Filter by developer" className="min-h-11 rounded-xl border border-line bg-raised px-3 text-sm"><option value="">All developers</option>{options.developers.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select><select value={projectFilter} onChange={event => setProjectFilter(event.target.value)} aria-label="Filter by project" className="min-h-11 rounded-xl border border-line bg-raised px-3 text-sm"><option value="">All projects</option>{options.projects.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select><select value={propertyFilter} onChange={event => setPropertyFilter(event.target.value)} aria-label="Filter by property" className="min-h-11 rounded-xl border border-line bg-raised px-3 text-sm"><option value="">All properties</option>{options.properties.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select><label className="grid gap-1 text-xs text-muted">From<input type="date" value={from} onChange={event => setFrom(event.target.value)} className="min-h-11 rounded-xl border border-line bg-raised px-3 text-sm text-ink" /></label><label className="grid gap-1 text-xs text-muted">To<input type="date" value={to} onChange={event => setTo(event.target.value)} className="min-h-11 rounded-xl border border-line bg-raised px-3 text-sm text-ink" /></label></div>
      {error && <p className="mt-4 rounded-xl border border-red-300 bg-red-50 p-3 text-sm text-red-900" role="alert">{error}</p>}
      {!data ? <p className="py-8 text-center text-sm text-muted">Loading records…</p> : data.records.length === 0 ? <div className="py-12 text-center"><p className="font-semibold">No files match these filters.</p><p className="mt-1 text-sm text-muted">Uploads appear here only after storage verification.</p></div> : <ul className={`mt-4 ${view === "grid" ? "grid gap-4 sm:grid-cols-2 xl:grid-cols-3" : "divide-y divide-line"}`}>
        {data.records.map(asset => {
          const variant = asset.variants.find(item => item.role === "thumbnail") ?? asset.variants.find(item => item.role === "gallery");
          const isImage = asset.mime_type.startsWith("image/");
          const fileUrl = `/api/admin/media/${asset.id}/file${documents ? "?workspace=documents" : ""}`;
          return <li key={asset.id} className={`overflow-hidden rounded-2xl border border-line ${view === "list" ? "flex flex-col gap-3 p-3 sm:flex-row sm:items-center" : "bg-raised"}`}>
            {view === "grid" && <div className="grid aspect-[16/10] place-items-center bg-[#e8ece9]">{isImage ? <Img src={variant?.url ?? fileUrl} alt={asset.alt_text || "Private media preview"} className="h-full w-full object-cover" seed={asset.id} /> : asset.mime_type === "video/mp4" ? <video src={fileUrl} controls preload="none" className="h-full max-h-full w-full object-contain" aria-label={asset.original_filename} /> : <a href={fileUrl} target="_blank" rel="noreferrer" className="rounded-lg border border-line bg-paper px-4 py-3 text-sm font-semibold">Preview private PDF</a>}</div>}
            {view === "list" && <div className="grid size-20 shrink-0 place-items-center overflow-hidden rounded-lg bg-raised">{isImage && <Img src={variant?.url ?? fileUrl} alt={asset.alt_text || "Private media preview"} className="size-full object-cover" seed={asset.id} />}</div>}
            <div className={`${view === "grid" ? "p-4" : "min-w-0 flex-1"}`}>
              <div className="flex flex-wrap items-center gap-2"><span className="rounded-full bg-forest/10 px-2.5 py-1 text-xs font-semibold text-forest">{title(asset.review_status)}</span><span className="rounded-full bg-paper px-2.5 py-1 text-xs text-muted">{title(asset.category)}</span></div>
              <p className="mt-3 truncate font-semibold" title={asset.original_filename}>{asset.original_filename}</p>
              <p className="mt-1 text-sm text-muted">{indianNumber.format(asset.byte_size)} bytes{asset.width && asset.height ? ` · ${asset.width} × ${asset.height}` : ""} · {dateFormat.format(new Date(asset.created_at))}</p>
              {asset.caption && <p className="mt-2 line-clamp-2 text-sm">{asset.caption}</p>}
              <p className="mt-2 text-xs text-muted">{asset.classification === "photograph" ? "Genuine photograph" : title(asset.classification)}{asset.duplicate_of ? " · Duplicate checksum warning" : ""}</p>
              <p className="mt-1 text-xs text-muted">Version {asset.current_version}{asset.published_version ? ` · Published v${asset.published_version}` : " · Not published"}{asset.linked_type ? ` · Linked to ${title(asset.linked_type)}` : " · Not linked"}</p>
              {asset.latest_reason && <p className="mt-2 text-xs text-muted">Review: {asset.latest_reason}</p>}
              <button type="button" onClick={() => void toggleDetails(asset.id)} aria-expanded={expanded === asset.id} className="mt-2 min-h-9 text-sm font-semibold text-accent hover:underline">{expanded === asset.id ? "Hide version and review history" : "Version and review history"}</button>
              {expanded === asset.id && <div className="mt-3 rounded-xl border border-line bg-paper p-3 text-xs">
                {!assetDetail ? <p>Loading history…</p> : <>
                  <dl className="grid gap-2 sm:grid-cols-2"><div><dt className="text-muted">Source</dt><dd>{String(assetDetail.asset.sourceReference || "Not provided")}</dd></div><div><dt className="text-muted">Usage rights</dt><dd>{String(assetDetail.asset.usageRights || "Not provided")}</dd></div><div><dt className="text-muted">Alternative text</dt><dd>{String(assetDetail.asset.altText || "Not provided")}</dd></div><div><dt className="text-muted">Photo category</dt><dd>{String(assetDetail.asset.roomTag || "Unspecified")}</dd></div><div><dt className="text-muted">Association</dt><dd>{asset.linked_type ? `${title(asset.linked_type)} · ${asset.linked_id}` : "Not associated"}</dd></div></dl>
                  <p className="mt-3 font-semibold">Versions</p><ul className="mt-1 space-y-1">{assetDetail.versions.map(version => <li key={version.version}>v{version.version} · {title(version.mimeType)} · {version.roomTag || "Unspecified category"} · {version.caption || "No caption"} · {indianNumber.format(version.byteSize)} bytes · {version.published ? "published" : "private/review"} · SHA-256 {version.checksum.slice(0, 12)}…</li>)}</ul>
                  <p className="mt-3 font-semibold">Review history</p><ul className="mt-1 space-y-1">{assetDetail.reviews.map((review, index) => <li key={`${review.version}-${review.createdAt}-${index}`}>v{review.version} · {title(review.decision)} · {dateFormat.format(new Date(review.createdAt))}{review.reason ? ` · ${review.reason}` : ""}</li>)}</ul>
                </>}
              </div>}
              {view === "list" && <div className="mt-3 flex flex-wrap gap-2">{isImage || asset.mime_type === "application/pdf" ? <a href={fileUrl} target="_blank" rel="noreferrer" className="min-h-10 rounded-lg border border-line px-3 py-2 text-sm font-medium">Private preview</a> : null}
                {canReview && asset.review_status === "pending_review" && asset.uploaded_by !== undefined && <><button disabled={busy} onClick={() => reviewAction(asset, "approve")} className="min-h-10 rounded-lg border border-line px-3 text-sm">Approve</button><button disabled={busy} onClick={() => reviewAction(asset, "request_changes")} className="min-h-10 rounded-lg border border-line px-3 text-sm">Request changes</button><button disabled={busy} onClick={() => reviewAction(asset, "reject")} className="min-h-10 rounded-lg border border-line px-3 text-sm">Reject</button></>}
                {canPublish && asset.review_status === "approved" && asset.current_version !== asset.published_version && <button disabled={busy} onClick={() => action({ intent: "publish", id: asset.id })} className="min-h-10 rounded-lg bg-forest px-3 text-sm font-semibold text-white">Publish approved version</button>}
                {canReview && asset.archived_at && <button disabled={busy} onClick={() => { const reason = window.prompt("Why should this asset be restored?"); if (reason && reason.trim().length >= 4) void action({ intent: "restore", id: asset.id, reason: reason.trim() }); }} className="min-h-10 rounded-lg border border-line px-3 text-sm">Restore</button>}
                {canReview && !asset.archived_at && asset.publication_status !== "published" && <button disabled={busy} onClick={() => { const reason = window.prompt("Why should this asset be archived?"); if (reason && reason.trim().length >= 4) void action({ intent: "archive", id: asset.id, reason: reason.trim() }); }} className="min-h-10 rounded-lg border border-line px-3 text-sm">Archive</button>}
              </div>}
            </div>
            {view === "grid" && <div className="flex flex-wrap gap-2 border-t border-line p-3">{isImage || asset.mime_type === "application/pdf" ? <a href={fileUrl} target="_blank" rel="noreferrer" className="min-h-10 rounded-lg border border-line bg-paper px-3 py-2 text-sm font-medium">Private preview</a> : null}
              {canReview && asset.review_status === "pending_review" && <><button disabled={busy} onClick={() => reviewAction(asset, "approve")} className="min-h-10 rounded-lg border border-line bg-paper px-3 text-sm">Approve</button><button disabled={busy} onClick={() => reviewAction(asset, "request_changes")} className="min-h-10 rounded-lg border border-line bg-paper px-3 text-sm">Request changes</button><button disabled={busy} onClick={() => reviewAction(asset, "reject")} className="min-h-10 rounded-lg border border-line bg-paper px-3 text-sm">Reject</button></>}
              {canPublish && asset.review_status === "approved" && asset.current_version !== asset.published_version && <button disabled={busy} onClick={() => action({ intent: "publish", id: asset.id })} className="min-h-10 rounded-lg bg-forest px-3 text-sm font-semibold text-white">Publish version</button>}
              {canReview && asset.archived_at && <button disabled={busy} onClick={() => { const reason = window.prompt("Why should this asset be restored?"); if (reason && reason.trim().length >= 4) void action({ intent: "restore", id: asset.id, reason: reason.trim() }); }} className="min-h-10 rounded-lg border border-line bg-paper px-3 text-sm">Restore</button>}
              {canReview && !asset.archived_at && asset.publication_status !== "published" && <button disabled={busy} onClick={() => { const reason = window.prompt("Why should this asset be archived?"); if (reason && reason.trim().length >= 4) void action({ intent: "archive", id: asset.id, reason: reason.trim() }); }} className="min-h-10 rounded-lg border border-line bg-paper px-3 text-sm">Archive</button>}
            </div>}
          </li>;
        })}
      </ul>}
      <p className="mt-4 text-xs text-muted">Showing the latest 25 records. Sensitive document objects are stored in private storage; previews use short-lived signed access.</p>
    </section>
  </div>;
}
