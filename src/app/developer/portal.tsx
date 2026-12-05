import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { isDemoDeployment } from "@/lib/deployment";
import { authPageHref } from "@/lib/auth/email-link";
import { loadDeveloperPortal } from "@/lib/operations/developer-portal";

export const portalMetadata = { title: "Developer portal", robots: { index: false, follow: false } };

function PortalLayout({ children, title = "Developer portal" }: { children: ReactNode; title?: string }) {
  return <main className="mx-auto max-w-5xl px-5 py-8 sm:px-8">
    <header className="mb-6"><h1 className="text-3xl font-semibold">{title}</h1></header>
    {children}
  </main>;
}

export async function DeveloperPortal({ organization = null, page = 0, portfolio = false }: { organization?: string | null; page?: number; portfolio?: boolean }) {
  if (isDemoDeployment()) notFound();
  const access = await loadDeveloperPortal(organization, page);
  if (access.state === "anonymous") return <PortalLayout>
    <p>Sign in with an approved developer account, or submit an organization application for staff review.</p>
    <Link className="inline-flex min-h-11 items-center font-semibold text-accent" href={authPageHref("login", "/developer")}>Sign in</Link>
    <Link className="ml-4 inline-flex min-h-11 items-center font-semibold text-accent" href="/developer/onboarding">Apply to join PropIT</Link>
  </PortalLayout>;
  if (access.state !== "ready") return <PortalLayout>
    <p role="status">{access.state === "forbidden" ? "This account has no access to the requested developer organization."
      : "The developer portal is unavailable for this environment."}</p>
    {access.state === "forbidden" && !organization && <Link href="/developer/onboarding" className="inline-flex min-h-11 items-center font-semibold text-accent">Submit an organization application</Link>}
    {organization && <Link href="/developer" className="inline-flex min-h-11 items-center font-semibold text-accent">Back to organizations</Link>}
  </PortalLayout>;

  const current = access.organizations.find(item => item.id === organization);
  const projectPath = (id: string, targetPage = 0) => "/developer/projects?" + new URLSearchParams({ organization: id, page: String(targetPage) });
  const workspacePath = (path:string,id:string)=>`${path}?${new URLSearchParams({organization:id})}`;
  return <PortalLayout title={portfolio ? "Project portfolio" : "Developer portal"}>
    {current ? <>
      <Link href="/developer" className="inline-flex min-h-11 items-center font-semibold text-accent">All my organizations</Link>
      {!portfolio && access.dashboard&&<section className="mb-4 rounded-2xl border border-line bg-raised p-5"><p className="text-xs font-semibold uppercase tracking-wider text-accent">Developer OS</p><h2 className="mt-1 text-2xl font-semibold">{access.dashboard.developerName} workspace</h2><div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">{[["Projects",access.dashboard.projects.total],["Approved",access.dashboard.projects.approved],["Units",access.dashboard.units.total],["Available",access.dashboard.units.available],["Reserved",access.dashboard.units.reserved],["Sold",access.dashboard.units.sold],["Unconfirmed",access.dashboard.units.unconfirmed],["Stale inventory",access.dashboard.units.stale],["Pending submissions",access.dashboard.pendingSubmissions]].map(([label,value])=><div key={String(label)} className="rounded-xl bg-paper p-3"><p className="text-xs text-muted">{label}</p><p className="mt-1 text-xl font-semibold tabular-nums">{Number(value).toLocaleString("en-IN")}</p></div>)}</div><nav className="mt-5 flex flex-wrap gap-3">{[["Projects","/developer/projects"],["Submissions","/developer/submissions"],["Imports","/developer/imports"],["Media","/developer/media"],["Documents","/developer/documents"],["Notifications","/developer/notifications"],["Security","/developer/settings/security"],...(["organization_owner","organization_administrator"].includes(current.role) ? [["Team","/developer/team"]] : [])].map(([label,path])=><Link key={label} className="inline-flex min-h-10 items-center rounded-lg border border-line px-3 text-sm font-medium" href={workspacePath(path,current.id)}>{label}</Link>)}</nav><p className="mt-3 text-xs text-muted">Metrics come from authorized organization records. Enquiries and analytics are unavailable until their data sources are connected.</p></section>}
      <section className="rounded-2xl border border-line bg-raised p-5" aria-label="Approved projects">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-semibold">{current.name} projects</h2>
          {access.canCreateProject && <Link className="text-accent underline" href={workspacePath("/developer/submissions",current.id)}>Propose a project</Link>}
        </div>
        {access.projects.length ? <ul className="mt-3 divide-y divide-line">{access.projects.slice(0, 25).map(project =>
          <li key={project.id} className="py-3"><Link className="font-semibold text-accent underline" href={workspacePath(`/developer/projects/${project.id}`, current.id)}>{project.name}</Link><p>{project.locality} · Approved record</p>
            <p className="mt-1 text-sm text-muted">{[
              project.units != null ? `${project.units} units · ${project.available} available · ${project.stale} need fresh observations` : null,
              project.pending_proposals != null ? `${project.pending_proposals} pending project proposals` : null,
              project.quality_issues != null ? `${project.quality_issues} open project quality issues` : null,
            ].filter(Boolean).join(" · ")}</p></li>
        )}</ul> : <p className="mt-3">No approved projects on this page.</p>}
        {(page > 0 || access.projects.length > 25) && <nav className="flex gap-4" aria-label="Project pages">
          {page > 0 && <Link className="inline-flex min-h-11 items-center text-accent" href={projectPath(current.id, page - 1)}>Previous page</Link>}
          {page < 4000 && access.projects.length > 25 &&
            <Link className="inline-flex min-h-11 items-center text-accent" href={projectPath(current.id, page + 1)}>Next page</Link>}
        </nav>}
      </section>
    </> : <section className="rounded-2xl border border-line bg-raised p-5">
      <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-xl font-semibold">My organizations</h2><Link className="inline-flex min-h-10 items-center rounded-lg bg-accent px-3 text-sm font-semibold text-accent-ink" href="/developer/onboarding">Apply for an organization</Link></div>
      <ul className="mt-3 divide-y divide-line">{access.organizations.map(item => <li key={item.id} className="py-3">
        <Link className="font-semibold text-accent" href={workspacePath("/developer",item.id)}>{item.name}</Link>
        <p>{item.legal_name} · {item.role.replaceAll("_", " ")}</p>
      </li>)}</ul>
    </section>}
    <form action="/auth/signout" method="post" className="mt-4">
      <button className="min-h-11 font-semibold text-accent">Sign out</button>
    </form>
  </PortalLayout>;
}
