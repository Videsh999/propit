import Link from "next/link";
import { notFound } from "next/navigation";
import { isDemoDeployment } from "@/lib/deployment";
import { can,staffSession } from "@/lib/operations/server";
import { reviewDeveloperApplication,reviewDeveloperSubmission } from "./actions";

export const dynamic="force-dynamic";
type Application={id:string;applicantId:string;status:string;revision:number;payload:Record<string,unknown>;feedback:string;createdAt:string};
type Submission={memberRole:string|null;memberProjects:string[]|null;currentProject:Record<string,unknown>|null;
  history:{id:number;actor_id:string;action:string;revision:number;details:Record<string,unknown>;created_at:string}[];id:string;organizationId:string;developerName:string;projectId:string|null;type:string;status:string;revision:number;submittedBy:string;feedback:string;payload:Record<string,unknown>;checksum:string;createdAt:string};
const dateFormat=new Intl.DateTimeFormat("en-IN",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Kolkata"});
const value=(payload:Record<string,unknown>,key:string)=>typeof payload[key]==="string"?payload[key] as string:JSON.stringify(payload[key]??"");
const noteLabel={under_review:"Start review",changes_requested:"Request changes",rejected:"Reject",approved:"Approve application"};

export default async function DeveloperReviewPage(){
  if(isDemoDeployment())notFound();
  const session=await staffSession();
  if(session.state!=="staff"||!can(session,"catalog.review"))return <main className="mx-auto max-w-5xl px-5 py-12"><h1 className="text-3xl font-semibold">Developer review center</h1><p className="mt-3">Sign in with staff review permission and MFA to inspect private developer submissions.</p><Link href="/admin" className="mt-4 inline-block underline">Command Center</Link></main>;
  const [applicationResult,submissionResult]=await Promise.all([
    session.database.rpc("admin_developer_application_read",{status_filter:"all",page_offset:0}),
    session.database.rpc("admin_developer_submission_read",{status_filter:"all",page_offset:0}),
  ]);
  const applications=applicationResult.error?[]:((applicationResult.data as {applications?:Application[]}|null)?.applications??[]);
  const submissions=submissionResult.error?[]:((submissionResult.data as {submissions?:Submission[]}|null)?.submissions??[]);
  return <main className="mx-auto max-w-6xl space-y-7 px-5 py-10 sm:px-8">
    <Link href="/admin" className="min-h-11 content-center text-sm font-medium text-accent">← Command Center</Link>
    <header><p className="text-xs font-semibold uppercase tracking-wider text-accent">PropIT Admin / Organizations</p><h1 className="mt-2 text-3xl font-semibold">Developer review center</h1><p className="mt-2 text-sm text-muted">Review applications and private change proposals. Submission approval records staff review; catalogue publishing remains a separate controlled action.</p></header>
    <nav className="flex flex-wrap gap-4 text-sm underline"><a href="#applications">Organization applications</a><a href="#submissions">Change submissions</a></nav>
    <section id="applications" className="space-y-4"><div><h2 className="text-2xl font-semibold">Organization applications</h2><p className="text-sm text-muted">{applications.length} pending or decided applications in this page.</p></div>
      {applications.length?applications.map(app=><article key={app.id} className="space-y-4 rounded-2xl border border-line bg-paper-raised p-5">
        <div className="flex flex-wrap justify-between gap-3"><div><h3 className="text-lg font-semibold">{value(app.payload,"brandName")}</h3><p className="text-sm text-muted">{value(app.payload,"legalName")} · {value(app.payload,"businessEmail")}</p></div><span className="rounded-full bg-paper px-3 py-1 text-sm">{app.status.replaceAll("_"," ")} · r{app.revision}</span></div>
        <dl className="grid gap-3 text-sm sm:grid-cols-2">{[["Representative",value(app.payload,"representativeName")],["Designation",value(app.payload,"designation")],["Website",value(app.payload,"website")],["Cities",Array.isArray(app.payload.operatingCities)?app.payload.operatingCities.join(", "):""],["Registration reference",value(app.payload,"registrationReference")],["Regulatory reference",value(app.payload,"regulatoryReference")],["Document reference",value(app.payload,"supportingDocumentReference")]].map(([label,entry])=><div key={label}><dt className="text-xs text-muted">{label}</dt><dd className="mt-1 break-words">{entry||"Not provided"}</dd></div>)}</dl>
        <p className="text-xs text-muted">Submitted {dateFormat.format(new Date(app.createdAt))} · Applicant {app.applicantId} · Uploaded references are not independent proof of legal status.</p>
        {!['approved','rejected','suspended'].includes(app.status)&&<form action={reviewDeveloperApplication} className="grid gap-3 border-t border-line pt-4 sm:grid-cols-[1fr_2fr_auto]"><input type="hidden" name="id" value={app.id}/><input type="hidden" name="revision" value={app.revision}/><label className="grid gap-1 text-xs text-muted">Decision<select name="decision" className="min-h-10 rounded-lg border border-line bg-paper px-2 text-sm text-ink">{Object.entries(noteLabel).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label><label className="grid gap-1 text-xs text-muted">Review note<input required minLength={4} maxLength={2000} name="note" className="min-h-10 rounded-lg border border-line bg-paper px-3 text-sm text-ink"/></label><button className="min-h-10 self-end rounded-lg bg-accent px-4 text-sm font-semibold text-accent-ink">Save decision</button></form>}
      </article>):<p className="rounded-xl bg-paper-raised p-5 text-sm text-muted">No organization applications are available.</p>}
    </section>
    <section id="submissions" className="space-y-4"><div><h2 className="text-2xl font-semibold">Change submissions</h2><p className="text-sm text-muted">Proposed company, project, inventory, price, availability, media, document and import metadata.</p></div>
      {submissions.length?submissions.map(item=><article key={item.id} className="space-y-4 rounded-2xl border border-line bg-paper-raised p-5"><div className="flex flex-wrap justify-between gap-3"><div><h3 className="text-lg font-semibold">{item.developerName} · {item.type.replaceAll("_"," ")}</h3><p className="text-xs text-muted">{item.id} · {item.projectId??"Organization-level submission"} · revision {item.revision}</p></div><span className="rounded-full bg-paper px-3 py-1 text-sm">{item.status.replaceAll("_"," ")}</span></div><div className="grid gap-3 sm:grid-cols-2">
          {item.currentProject && <div><h4 className="mb-1 font-medium">Current project record</h4><pre className="max-h-80 overflow-auto rounded-xl bg-paper p-4 text-xs">{JSON.stringify(item.currentProject,null,2)}</pre></div>}
          <div><h4 className="mb-1 font-medium">Proposed values</h4><pre className="max-h-80 overflow-auto rounded-xl bg-paper p-4 text-xs">{JSON.stringify(item.payload,null,2)}</pre></div>
        </div>
        <p className="text-sm">Current member role: {item.memberRole?.replaceAll("_"," ") ?? "No membership recorded"}. Project scope: {item.memberProjects === null ? (item.memberRole ? "All projects" : "Unavailable") : item.memberProjects.join(", ") || "None assigned"}.</p>
        {item.history.length > 0 && <details><summary className="cursor-pointer underline">Review history</summary>
          <ol className="mt-2 space-y-2">{item.history.map(event => <li key={event.id}>
            {event.action.replaceAll("_"," ")} · Revision {event.revision} · {dateFormat.format(new Date(event.created_at))}
            <p className="text-xs text-muted">Actor {event.actor_id}</p>
            {typeof event.details.note === "string" && <p>{event.details.note}</p>}
          </li>)}</ol>
        </details>}<p className="text-xs text-muted">Submitted {dateFormat.format(new Date(item.createdAt))} · Developer member {item.submittedBy}</p>
        {['submitted','under_review'].includes(item.status)&&<form action={reviewDeveloperSubmission} className="grid gap-3 border-t border-line pt-4 sm:grid-cols-[1fr_2fr_auto]"><input type="hidden" name="id" value={item.id}/><input type="hidden" name="revision" value={item.revision}/><input type="hidden" name="checksum" value={item.checksum}/><label className="grid gap-1 text-xs text-muted">Decision<select name="decision" className="min-h-10 rounded-lg border border-line bg-paper px-2 text-sm text-ink">{[["under_review","Start review"],["changes_requested","Request changes"],["rejected","Reject"],["approved","Accept submission"]].map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label><label className="grid gap-1 text-xs text-muted">Review note<input required minLength={4} maxLength={2000} name="note" className="min-h-10 rounded-lg border border-line bg-paper px-3 text-sm text-ink"/></label><button className="min-h-10 self-end rounded-lg bg-accent px-4 text-sm font-semibold text-accent-ink">Save decision</button></form>}
      </article>):<p className="rounded-xl bg-paper-raised p-5 text-sm text-muted">No developer submissions are available.</p>}
    </section>
  </main>;
}
