import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { isDemoDeployment } from "@/lib/deployment";
import { serverDatabase } from "@/lib/supabase/server";
import type { ProjectPublicDetails } from "@/components/project/project-public-fields";
import { ProjectProposal } from "../project-proposal";

export const metadata = { title: "Project workspace", robots: { index: false, follow: false } };

type Workspace = {
  id: string; name: string; locality: string; status: string; description: string;
  publicDetails?:ProjectPublicDetails; regulatoryReference: string | null; canPropose: boolean; phases: string[]; towers: string[]; floors: number;
  inventory: { units: number; available: number } | null;
  submissions: { id: string; status: string; revision: number; feedback: string; payload: Record<string, unknown> | null }[];
};

export default async function ProjectWorkspace({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (isDemoDeployment()) notFound();
  const [route, query] = await Promise.all([params, searchParams]);
  const projectId = z.uuid().safeParse(route.id).data;
  const organization = z.uuid().safeParse(query.organization).data;
  if (!projectId || !organization) notFound();
  const database = await serverDatabase();
  if (!database) return <main className="mx-auto max-w-5xl p-6">Project workspace is unavailable.</main>;
  const { data: session } = await database.auth.getUser();
  if (!session.user) redirect(`/login?next=${encodeURIComponent(`/developer/projects/${projectId}?organization=${organization}`)}`);
  const [{data,error},{data:publication}]=await Promise.all([
    database.rpc("developer_project_workspace",{org_id:organization,project_key:projectId}),
    database.rpc("developer_project_publication",{org_id:organization,project_key:projectId}),
  ]);
  if (error?.code === "42501" || (!error && !data)) notFound();
  if (error) return <main className="mx-auto max-w-5xl p-6">The project could not be loaded. Try again shortly.</main>;
  const project = data as Workspace;

  return <main className="mx-auto max-w-5xl space-y-7 px-5 py-10">
    <Link className="underline" href={`/developer/projects?organization=${organization}`}>← Project portfolio</Link>
    <header className="space-y-2"><h1 className="text-3xl font-semibold">{project.name}</h1>
      <p>{project.locality} · Working status {project.status.replaceAll("_", " ")}</p>
      {publication?.publishedRevision && publication.slug ? <Link className="underline" href={`/project/${publication.slug}`}>View public revision {publication.publishedRevision}</Link>
        : <p>{publication?.withdrawn ? "Withdrawn from public discovery" : project.status==="approved" ? "Approved · awaiting publication" : "No published revision"}</p>}
      {publication?.lastPublicationFailed && <p role="status">The last publication attempt was blocked. Staff can inspect the requirements.</p>}
      {publication?.history?.length>0 && <details><summary className="cursor-pointer underline">Publication history</summary>
        <ul>{(publication.history as {action:string;revision:number;occurredAt:string}[]).map((entry,index)=><li key={index}>
          {entry.action} · Revision {entry.revision} · {entry.occurredAt.slice(0,10)}
        </li>)}</ul>
      </details>}
      {publication?.qualityIssues?.length>0 && <details><summary className="cursor-pointer underline">Project quality findings</summary>
        <ul>{(publication.qualityIssues as {title:string;status:string}[]).map(issue=><li key={issue.title}>{issue.title} · {issue.status}</li>)}</ul>
      </details>}
    </header>
    <section className="space-y-3 rounded-2xl border border-line p-5">
      <h2 className="text-xl font-semibold">Project record</h2>
      <p>{project.description || "No description recorded."}</p>
      <dl className="grid gap-4 sm:grid-cols-2">
        <div><dt className="font-medium">Regulatory reference</dt><dd>{project.regulatoryReference || "Not recorded"}</dd></div>
        <div><dt className="font-medium">Phases</dt><dd>{project.phases.join(", ") || "None recorded"}</dd></div>
        <div><dt className="font-medium">Towers</dt><dd>{project.towers.join(", ") || "None recorded"}</dd></div>
        <div><dt className="font-medium">Floors</dt><dd>{project.floors}</dd></div>
        {project.inventory && <><div><dt className="font-medium">Units on record</dt><dd>{project.inventory.units}</dd></div>
          <div><dt className="font-medium">Available within 30-day freshness window</dt><dd>{project.inventory.available}</dd></div></>}
      </dl>
    </section>

    <nav className="flex flex-wrap gap-4" aria-label="Project file workspaces">
      <Link className="underline" href={`/developer/media?organization=${organization}&project=${projectId}`}>Project media</Link>
      <Link className="underline" href={`/developer/documents?organization=${organization}&project=${projectId}`}>Project documents</Link>
    </nav>

    {project.inventory && <Link className="inline-block underline" href={`/developer/inventory?organization=${organization}&project=${projectId}`}>Open inventory, pricing and availability</Link>}

    {project.canPropose && <section className="space-y-3 rounded-2xl border border-line p-5">
      <h2 className="text-xl font-semibold">Propose a project update</h2>
      <p>Staff review applies before a proposal can affect the catalogue.</p>
      <ProjectProposal organization={organization} projectId={projectId} values={project} />
    </section>}

    <section className="space-y-3">
      <h2 className="text-xl font-semibold">Recent project proposals</h2>
      {project.submissions.length ? <ul className="space-y-3">{project.submissions.map(item => <li key={item.id} className="space-y-2 rounded-xl border border-line p-4">
        <p className="font-medium">{item.status.replaceAll("_", " ")} · Revision {item.revision}</p>
        {item.feedback && <p>Staff feedback: {item.feedback}</p>}
        {item.payload && <details>
          <summary className="cursor-pointer underline">Compare with project record</summary>
          <dl className="grid gap-2 pt-3">{(["name", "locality", "description", "regulatoryReference"] as const).map(key =>
            <div key={key}><dt className="font-medium">{({ name: "Name", locality: "Locality", description: "Description", regulatoryReference: "Regulatory reference" })[key]}</dt>
              <dd>Current: {project[key] || "Not recorded"}</dd>
              <dd>Proposed: {typeof item.payload?.[key] === "string" ? String(item.payload[key]) || "Blank" : "No value submitted"}</dd>
            </div>)}
          </dl>
        </details>}
      </li>)}</ul> : <p>No project proposals yet.</p>}
      <Link className="underline" href={`/developer/submissions?organization=${organization}`}>Open submission history</Link>
    </section>
  </main>;
}
