import Link from "next/link";
import { notFound } from "next/navigation";
import { isDemoDeployment } from "@/lib/deployment";
import { loadDeveloperPortal } from "@/lib/operations/developer-portal";
import { serverDatabase } from "@/lib/supabase/server";
import { submitDeveloperChange } from "../actions";
import { publicDetailsSchema } from "@/lib/operations/project-public-details";
import { ProjectProposal } from "../projects/project-proposal";

export const dynamic="force-dynamic";
type Submission={application:unknown;snapshotId:string|null;projectId:string|null;id:string;type:string;status:string;revision:number;submittedBy:string;feedback:string;updatedAt:string;payload:Record<string,unknown>|null;events:Array<{action:string;revision:number;createdAt:string}>};
const example={
  project:{name:"Example residential project",locality:"Kokapet",description:"Project description",regulatoryReference:"",propertyType:"apartment",coordinates:{latitude:17.4,longitude:78.3}},
  project_revision:{name:"Example residential project",locality:"Kokapet",description:"Proposed description",regulatoryReference:""},
  company_profile:{brandName:"Example developer",description:"Proposed public company description",website:"https://example.com",operatingCities:["Hyderabad"]},
  unit:{projectId:"",floorId:"",unitNumber:"A-101",configuration:"2 BHK",carpetSqft:1100,originalAreaValue:1100,originalAreaUnit:"sqft"},
  inventory_revision:{projectId:"",unitId:"",configuration:"3 BHK"},
  price_observation:{projectId:"",unitId:"",price:12000000,currency:"INR",priceBasis:"total",measurementBasis:null,observedOn:"2026-12-05",source:"Builder price list"},
  availability_observation:{projectId:"",unitId:"",availability:"unconfirmed",observedOn:"2026-12-05",source:"Builder inventory"},
  property_draft:{projectId:"",propertyId:"",areaMeasurementType:"carpet",area:1100,carpetAreaSqft:1100},
  media:{projectId:"",assetId:"",note:"Request review of this media revision"},
  document:{projectId:"",assetId:"",note:"Request review of this document revision"},
  import:{type:"units",fileName:"inventory.csv",sourceId:"",rowCount:0},
} as const;
const types=Object.keys(example) as Array<keyof typeof example>;
const pretty=(value:unknown)=>JSON.stringify(value,null,2);
const dateFormat=new Intl.DateTimeFormat("en-IN",{dateStyle:"medium",timeZone:"Asia/Kolkata"});

export default async function DeveloperSubmissionsPage({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
  if(isDemoDeployment())notFound();
  const params=await searchParams;const requested=typeof params.organization==="string"?params.organization:null;
  const access=await loadDeveloperPortal(requested,0);
  if(access.state==="anonymous")return <main className="mx-auto max-w-5xl px-5 py-10"><h1 className="text-3xl font-semibold">Submissions</h1><p className="mt-3">Sign in with an approved developer organization.</p><Link className="mt-3 inline-block underline" href="/login?next=%2Fdeveloper%2Fsubmissions">Sign in</Link></main>;
  if(access.state!=="ready")return <main className="mx-auto max-w-5xl px-5 py-10"><h1 className="text-3xl font-semibold">Submissions</h1><p className="mt-3">The organization workspace could not be loaded.</p><Link className="mt-3 inline-block underline" href="/developer/onboarding">Apply for an organization</Link></main>;
  if(!requested)return <main className="mx-auto max-w-5xl px-5 py-10"><h1 className="text-3xl font-semibold">Choose an organization</h1><ul className="mt-5 divide-y divide-line rounded-2xl border border-line bg-paper-raised">{access.organizations.map(org=><li className="p-4" key={org.id}><Link className="font-semibold text-accent underline" href={`/developer/submissions?organization=${org.id}`}>{org.name}</Link><p className="text-sm text-muted">{org.role.replaceAll("_"," ")}</p></li>)}</ul></main>;
  const current=access.organizations.find(item=>item.id===requested);if(!current)notFound();
  const database=await serverDatabase();let submissions:Submission[]=[];
  const currentUser = (await database?.auth.getUser())?.data.user?.id;
  if(database){const response=await database.rpc("developer_submission_read",{org_id:requested,page_offset:0});if(!response.error&&response.data&&typeof response.data==="object"){const data=response.data as {submissions?:Submission[]};submissions=data.submissions??[];}}
  return <main className="mx-auto max-w-5xl space-y-6 px-5 py-10 sm:px-8">
    <Link href={`/developer?organization=${requested}`} className="min-h-11 content-center text-sm font-medium text-accent">← {current.name} workspace</Link>
    <header><p className="text-xs font-semibold uppercase tracking-wider text-accent">Developer OS / {current.name}</p><h1 className="mt-2 text-3xl font-semibold">Submissions</h1><p className="mt-2 text-sm text-muted">Proposed changes stay private while under review. Staff acceptance records review status; public catalogue changes still use the existing staff publication workflow.</p></header>
    {["submitted","saved","cancelled"].includes(String(params.status)) && <p role="status" className="rounded-xl border border-line bg-paper-raised p-4">
      {params.status==="saved" ? "Proposal draft saved." : params.status==="cancelled" ? "Proposal cancelled." : "Submission sent for staff review."}
    </p>}
    {params.error&&<p role="alert" className="rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-900">{params.error==="forbidden"?"Your organization role cannot create this submission.":"The submission could not be saved. Check the payload fields and try again."}</p>}
    {access.canCreateProject && <section className="space-y-4 rounded-2xl border border-line bg-paper-raised p-5">
      <h2 className="text-xl font-semibold">New project proposal</h2>
      <ProjectProposal organization={requested} />
    </section>}
    <section className="rounded-2xl border border-line bg-paper-raised p-5"><h2 className="text-xl font-semibold">Create a proposed change</h2><p className="mt-2 text-sm text-muted">Submit structured information for staff review. Media and document proposals reference a ready asset already linked to your organization or project. Staff upload and review files through Media Studio.</p>
      <form action={submitDeveloperChange} className="mt-5 grid gap-4"><input type="hidden" name="organization" value={requested}/>
        <label className="grid gap-2 text-sm font-medium">Submission type<select name="kind" className="min-h-11 rounded-xl border border-line bg-paper px-3">{types.map(type=><option key={type} value={type}>{type.replaceAll("_"," ")}</option>)}</select></label>
        <label className="grid gap-2 text-sm font-medium">Proposed values in JSON<textarea required name="payload" rows={14} defaultValue={pretty(example.project)} maxLength={20000} spellCheck={false} className="rounded-xl border border-line bg-paper p-4 font-mono text-xs leading-5"/><span className="font-normal text-muted">Project submissions require a name and locality. Measurement values must state their measurement type and original unit.</span></label>
        <button className="min-h-11 justify-self-start rounded-xl bg-accent px-5 font-semibold text-accent-ink">Submit for review</button>
      </form>
    </section>
    <section className="overflow-hidden rounded-2xl border border-line bg-paper-raised"><header className="border-b border-line p-5"><h2 className="text-xl font-semibold">Submission history</h2></header>
      {submissions.length?<ul className="divide-y divide-line">{submissions.map(item=><li key={item.id} className="space-y-2 p-5"><div className="flex flex-wrap justify-between gap-2"><h3 className="font-semibold">{item.type.replaceAll("_"," ")}</h3><span className="rounded-full bg-paper px-3 py-1 text-sm">{item.status==="approved" ? "Approved · awaiting application" : item.status.replaceAll("_"," ")}</span></div><p className="text-xs text-muted">Revision {item.revision} · Updated {dateFormat.format(new Date(item.updatedAt))} · {item.id}</p>{item.feedback&&<p className="rounded-lg bg-paper p-3 text-sm">Staff feedback: {item.feedback}</p>}{item.submittedBy === currentUser && ["project","project_revision"].includes(item.type) && ["draft","changes_requested"].includes(item.status) && item.payload && <details className="py-2">
      <summary className="cursor-pointer underline">Edit this proposal</summary>
      <ProjectProposal organization={requested} projectId={item.projectId ?? undefined}
        draft={{id:item.id,revision:item.revision,kind:item.type}}
        values={{name:String(item.payload.name ?? ""),locality:String(item.payload.locality ?? ""),
          description:String(item.payload.description ?? ""),regulatoryReference:String(item.payload.regulatoryReference ?? ""), publicDetails:publicDetailsSchema.safeParse(item.payload.publicDetails).data}} />
    </details>}{item.application != null && <details><summary className="cursor-pointer underline">Applied values</summary>
      <pre className="overflow-auto rounded-lg bg-paper p-3 text-xs">{pretty(item.application)}</pre>
      {item.snapshotId && <p className="text-sm">Published catalogue snapshot {item.snapshotId}</p>}
    </details>}
    {item.submittedBy===currentUser && !["project","project_revision","bulk_inventory"].includes(item.type)
      && ["draft","changes_requested"].includes(item.status) && item.payload && <details className="py-2">
        <summary className="cursor-pointer underline">Correct and resubmit proposal</summary>
        <form action={submitDeveloperChange} className="grid gap-3 py-3">
          <input type="hidden" name="organization" value={requested}/>
          <input type="hidden" name="kind" value={item.type}/>
          <input type="hidden" name="submissionId" value={item.id}/>
          <input type="hidden" name="revision" value={item.revision}/>
          <label className="grid gap-1">Revised proposal values<textarea name="payload" defaultValue={pretty(item.payload)}
            required rows={8} maxLength={20000} className="rounded-lg border border-line bg-paper p-3 font-mono text-xs"/></label>
          <button className="min-h-11 justify-self-start rounded-lg border border-line px-4">Submit revised proposal</button>
        </form>
      </details>}
    {item.type==="bulk_inventory" && item.status==="changes_requested" && item.projectId && <p>
      Staff requested changes. <Link className="underline" href={`/developer/inventory?organization=${requested}&project=${item.projectId}`}>Prepare a new validated batch</Link>.
    </p>}
    <details><summary className="min-h-10 cursor-pointer content-center text-sm underline">Proposed data and history</summary><pre className="overflow-auto rounded-lg bg-paper p-3 text-xs">{pretty(item.payload)}</pre><ol className="mt-3 space-y-1 text-xs text-muted">{item.events.map((event,index)=><li key={`${event.revision}-${index}`}>{event.action.replaceAll("_"," ")} · revision {event.revision} · {dateFormat.format(new Date(event.createdAt))}</li>)}</ol></details></li>)}</ul>:<p className="p-6 text-sm text-muted">No proposed changes yet.</p>}
    </section>
  </main>;
}
