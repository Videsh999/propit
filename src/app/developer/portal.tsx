import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { isDemoDeployment } from "@/lib/deployment";
import { authPageHref } from "@/lib/auth/email-link";
import { loadDeveloperPortal } from "@/lib/operations/developer-portal";

export const portalMetadata = { title: "Developer portal", robots: { index: false, follow: false } };

function PortalLayout({ children }: { children: ReactNode }) {
  return <main className="mx-auto max-w-5xl px-5 py-8 sm:px-8">
    <header className="mb-6"><h1 className="text-3xl font-semibold">Developer portal</h1></header>
    {children}
  </main>;
}

export async function DeveloperPortal({ organization = null, page = 0 }: { organization?: string | null; page?: number }) {
  if (isDemoDeployment()) notFound();
  const access = await loadDeveloperPortal(organization, page);
  if (access.state === "anonymous") return <PortalLayout>
    <p>Sign in with an account assigned to an approved developer organization.</p>
    <Link className="inline-flex min-h-11 items-center font-semibold text-accent" href={authPageHref("login", "/developer")}>Sign in</Link>
  </PortalLayout>;
  if (access.state !== "ready") return <PortalLayout>
    <p role="status">{access.state === "forbidden" ? "This account has no access to the requested developer organization."
      : "The developer portal is unavailable for this environment."}</p>
    {organization && <Link href="/developer" className="inline-flex min-h-11 items-center font-semibold text-accent">Back to organizations</Link>}
  </PortalLayout>;

  const current = access.organizations.find(item => item.id === organization);
  const projectPath = (id: string, targetPage = 0) => "/developer/projects?" + new URLSearchParams({ organization: id, page: String(targetPage) });
  return <PortalLayout>
    {current ? <>
      <Link href="/developer" className="inline-flex min-h-11 items-center font-semibold text-accent">All my organizations</Link>
      <section className="rounded-2xl border border-line bg-raised p-5" aria-label="Approved projects">
        <h2 className="text-xl font-semibold">{current.name} projects</h2>
        {access.projects.length ? <ul className="mt-3 divide-y divide-line">{access.projects.slice(0, 25).map(project =>
          <li key={project.id} className="py-3"><strong>{project.name}</strong><p>{project.locality}</p></li>
        )}</ul> : <p className="mt-3">No approved projects on this page.</p>}
        {(page > 0 || access.projects.length > 25) && <nav className="flex gap-4" aria-label="Project pages">
          {page > 0 && <Link className="inline-flex min-h-11 items-center text-accent" href={projectPath(current.id, page - 1)}>Previous page</Link>}
          {page < 4000 && access.projects.length > 25 &&
            <Link className="inline-flex min-h-11 items-center text-accent" href={projectPath(current.id, page + 1)}>Next page</Link>}
        </nav>}
      </section>
    </> : <section className="rounded-2xl border border-line bg-raised p-5">
      <h2 className="text-xl font-semibold">My organizations</h2>
      <ul className="mt-3 divide-y divide-line">{access.organizations.map(item => <li key={item.id} className="py-3">
        <Link className="font-semibold text-accent" href={projectPath(item.id)}>{item.name}</Link>
        <p>{item.legal_name} · {item.role.replaceAll("_", " ")}</p>
      </li>)}</ul>
    </section>}
    <form action="/auth/signout" method="post" className="mt-4">
      <button className="min-h-11 font-semibold text-accent">Sign out</button>
    </form>
  </PortalLayout>;
}
