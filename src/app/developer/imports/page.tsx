import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { isDemoDeployment } from "@/lib/deployment";
import { serverDatabase } from "@/lib/supabase/server";
import type { DeveloperImportKind } from "@/lib/imports/developer-fields";
import { cancelDeveloperImport } from "./actions";
import { DeveloperCsvForm } from "./csv-form";

export const metadata = { title: "Developer CSV imports", robots: { index: false, follow: false } };
const categories: Record<string,DeveloperImportKind> = {csv_projects:"projects",csv_units:"units",csv_price:"price_observations",csv_availability:"availability_observations"};
type Import = {
  id:string;revision:number;status:string;projectId:string|null;feedback:string;submittedBy:string;
  payload:{mode:string;csv:{filename:string};rows:unknown[]};events:{action:string;createdAt:string}[];
  application?:{records?:unknown[]}|null;
};

export default async function DeveloperImportsPage({searchParams}:{
  searchParams:Promise<Record<string,string|string[]|undefined>>;
}) {
  if (isDemoDeployment()) notFound();
  const params=await searchParams;
  const organization=z.uuid().safeParse(params.organization).data;
  const project=z.uuid().safeParse(params.project).data ?? null;
  if (!organization) redirect("/developer");
  const database=await serverDatabase();
  if (!database) return <main className="p-6">CSV imports are unavailable.</main>;
  const base=`/developer/imports?organization=${organization}`;
  const current=project ? base+`&project=${project}` : base;
  const {data:auth}=await database.auth.getUser();
  if (!auth.user) redirect(`/login?next=${encodeURIComponent(current)}`);
  const [catalogue,history] = await Promise.all([
    project ? database.rpc("developer_inventory",{org_id:organization,project_key:project,filters:{offset:0}}) :
      database.rpc("developer_portal",{organization,page_offset:0}),
    database.rpc("developer_submission_read",{org_id:organization,page_offset:0}),
  ]);
  if (catalogue.error?.code==="42501" || history.error?.code==="42501") notFound();
  if (catalogue.error || history.error || !catalogue.data) return <main className="p-6">The import workspace could not be loaded.</main>;
  const data=catalogue.data;
  const batches=((history.data?.submissions ?? []) as Import[]).filter(item=>item.payload?.csv?.filename && item.projectId===project);
  const recovery=batches.find(item=>item.id===params.recover && item.status==="changes_requested" && item.submittedBy===auth.user.id);
  const canCreate=project ? (data.canPrice || data.canAvailability || data.canMetadata) : data.canCreateProject;
  return <main className="mx-auto max-w-4xl space-y-5 px-5 py-10">
    <Link className="underline" href={project ? `/developer/inventory?organization=${organization}&project=${project}` : `/developer?organization=${organization}`}>← {project ? data.projectName+" inventory" : "Developer workspace"}</Link>
    <h1 className="text-3xl font-semibold">{project ? "Import units and observations" : "Import new projects"}</h1>
    <p>Upload up to 200 rows. Staff review the batch before application. An application failure rolls back the entire batch.</p>
    {project && <p>New units require an existing tower and floor in this project. Observation rows require the PropIT unit ID.</p>}
    {params.status && <p role="status">{params.status==="cancelled" ? "Import cancelled." : "Cancellation was unavailable for this revision."}</p>}
    {canCreate && <DeveloperCsvForm key={recovery?.id ?? "new"} organization={organization} project={project}
      canPrice={Boolean(project && data.canPrice)} canAvailability={Boolean(project && data.canAvailability)}
      canUnits={Boolean(project && data.canMetadata)} recovery={recovery ? {id:recovery.id,revision:recovery.revision,category:categories[recovery.payload.mode]} : undefined} />}
    <section className="space-y-3">
      <h2 className="text-xl font-semibold">Recent imports</h2>
      {batches.length===0 && <p>No imports in this scope.</p>}
      {batches.map(item=><article key={item.id} className="space-y-2 rounded-xl border border-line p-4">
        <h3 className="break-all font-medium">{item.payload.csv.filename}</h3>
        <p>{item.payload.rows.length} rows · Revision {item.revision} · {item.status.replaceAll("_"," ")}</p>
        {item.feedback && <p>Staff feedback: {item.feedback}</p>}
        {item.application?.records && <details><summary className="cursor-pointer underline">Created records</summary>
          <pre className="overflow-auto text-xs">{JSON.stringify(item.application.records,null,2)}</pre>
        </details>}
        <details><summary className="cursor-pointer underline">Review and application history</summary>
          <ul>{item.events.map((event,index)=><li key={index}>{event.action.replaceAll("_"," ")} · {event.createdAt.slice(0,10)}</li>)}</ul>
        </details>
        {item.submittedBy===auth.user.id && item.status==="changes_requested" && <Link className="underline" href={current+`&recover=${item.id}`}>Upload corrected CSV for this import</Link>}
        {item.submittedBy===auth.user.id && ["submitted","changes_requested","draft"].includes(item.status) && <form action={cancelDeveloperImport} className="flex flex-wrap items-center gap-2">
          <input type="hidden" name="organization" value={organization}/><input type="hidden" name="project" value={project ?? ""}/>
          <input type="hidden" name="id" value={item.id}/><input type="hidden" name="revision" value={item.revision}/>
          <input type="hidden" name="mode" value={item.payload.mode}/>
          <label><input type="checkbox" name="confirm" required/> Confirm cancellation</label>
          <button className="rounded-lg border border-line p-2">Cancel import</button>
        </form>}
      </article>)}
    </section>
  </main>;
}
