import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { isDemoDeployment } from "@/lib/deployment";
import { loadDeveloperPortal } from "@/lib/operations/developer-portal";
import { serverDatabase } from "@/lib/supabase/server";
import { TeamForm } from "./team-form";

export const metadata = { title: "Developer team", robots: { index: false, follow: false } };
type Project = { id: string; name: string };
type Member = {
  id: string; email: string; name: string; role: string; project_ids: string[] | null;
  created_at: string; invited_by: string | null; revision: number; status: string; manageable: boolean;
};
type Invite = Omit<Member, "name" | "revision"> & { expires_at: string };
type Team = {
  role: string; permissions: Record<string, string[]>; projects: Project[]; members: Member[]; invitations: Invite[];
  events: { id: number; actor_id: string; target_id: string; action: string; created_at: string }[];
};

const field = "min-h-11 rounded-lg border border-line bg-paper px-3";
const label = (value: string) => value.replaceAll("_", " ");
const date = (value: string) => new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" }).format(new Date(value));

function Assignment({ roles, projects, member }: { roles: string[]; projects: Project[]; member?: Member }) {
  return <>
    <label className="grid gap-1">Role<select name="role" className={field} defaultValue={member?.role ?? "read_only_analyst"}>
      {roles.map(role => <option key={role} value={role}>{label(role)}</option>)}
    </select></label>
    <label className="grid gap-1">Project access<select name="scope" className={field} defaultValue={member?.project_ids ? "assigned" : "all"}>
      <option value="all">All projects</option><option value="assigned">Selected projects only</option>
    </select></label>
    <fieldset className="max-h-40 overflow-auto rounded-lg border border-line p-3">
      <legend>Projects for selected access</legend>
      {projects.length ? projects.map(project => <label key={project.id} className="flex gap-2 py-1">
        <input type="checkbox" name="project" value={project.id} defaultChecked={member?.project_ids?.includes(project.id)} />{project.name}
      </label>) : <p>No projects in this organization.</p>}
    </fieldset>
  </>;
}

function Confirmation() {
  return <label className="flex gap-2"><input name="confirm" type="checkbox" required />I confirm this access change.</label>;
}

export default async function TeamPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (isDemoDeployment()) notFound();
  const params = await searchParams;
  const organization = z.uuid().safeParse(params.organization).data ?? null;
  const access = await loadDeveloperPortal(organization, 0);
  if (access.state === "anonymous") return <main className="mx-auto max-w-5xl p-6">
    <h1 className="text-3xl font-semibold">Team</h1><Link className="underline" href="/login?next=%2Fdeveloper%2Fteam">Sign in</Link>
  </main>;
  if (access.state !== "ready") return <main className="mx-auto max-w-5xl p-6"><p role="status">Team access is unavailable.</p><Link href="/developer" className="underline">Developer workspace</Link></main>;
  const selected = access.organizations.find(org => org.id === organization);
  if (!selected) return <main className="mx-auto max-w-5xl space-y-3 p-6"><h1 className="text-3xl font-semibold">Choose an organization</h1>
    {access.organizations.filter(org => ["organization_owner", "organization_administrator"].includes(org.role)).map(org =>
      <p key={org.id}><Link href={`/developer/team?organization=${org.id}`} className="underline">{org.name}</Link></p>
    )}
  </main>;

  const page = z.coerce.number().int().min(0).max(4000).safeParse(params.page).data ?? 0;
  const query = typeof params.q === "string" ? params.q.slice(0, 100) : "";
  const roleFilter = typeof params.role === "string" ? params.role : "";
  const statusFilter = z.enum(["active", "suspended", "revoked"]).safeParse(params.status).data ?? "";
  const projectFilter = z.uuid().safeParse(params.project).data ?? "";
  const sort = params.sort === "newest" ? "newest" : "email";
  const database = await serverDatabase();
  const response = await database?.rpc("team_read", {
    org_id: selected.id, filters: { q: query, role: roleFilter, status: statusFilter, project: projectFilter, sort, offset: page * 25 },
  });
  if (response?.error || !response?.data) return <main className="mx-auto max-w-5xl p-6">
    <p role="status">The team could not be loaded. Confirm you have team management permissions.</p>
    <Link href={`/developer?organization=${selected.id}`} className="underline">Back to workspace</Link>
  </main>;

  const team = response.data as Team;
  const roles = Object.keys(team.permissions).filter(role => role !== "organization_owner" &&
    (role !== "organization_administrator" || team.role === "organization_owner"));
  const projectNames = (ids: string[] | null) => ids === null ? "All projects" :
    ids.map(id => team.projects.find(project => project.id === id)?.name ?? "Unavailable project").join(", ") || "None assigned";
  const pageUrl = (next: number) => `/developer/team?${new URLSearchParams({
    organization: selected.id, q: query, role: roleFilter, status: statusFilter, project: projectFilter, sort, page: String(next),
  })}`;

  return <main className="mx-auto max-w-6xl space-y-7 px-5 py-10">
    <Link className="underline" href={`/developer?organization=${selected.id}`}>← {selected.name}</Link>
    <h1 className="text-3xl font-semibold">Team</h1>
    <nav className="flex flex-wrap gap-5"><a href="#invite" className="underline">Invite a member</a><a href="#invitations" className="underline">Invitations</a>
      <Link href="/developer/team" className="underline">Switch organization</Link>
    </nav>
    <section className="space-y-4">
      <h2 className="text-xl font-semibold">Members</h2>
      <form className="flex flex-wrap items-end gap-3">
        <input type="hidden" name="organization" value={selected.id} />
        <label className="grid gap-1">Name or email<input name="q" className={field} defaultValue={query} maxLength={100} /></label>
        <label className="grid gap-1">Role<select name="role" className={field} defaultValue={roleFilter}>
          <option value="">All roles</option>{Object.keys(team.permissions).map(role => <option key={role} value={role}>{label(role)}</option>)}
        </select></label>
        <label className="grid gap-1">Status<select name="status" className={field} defaultValue={statusFilter}>
          <option value="">All statuses</option>{["active", "suspended", "revoked"].map(value => <option key={value}>{value}</option>)}
        </select></label>
        <label className="grid gap-1">Project<select name="project" className={field} defaultValue={projectFilter}>
          <option value="">All projects</option>{team.projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
        </select></label>
        <label className="grid gap-1">Sort<select name="sort" className={field} defaultValue={sort}><option value="email">Email</option><option value="newest">Recently joined</option></select></label>
        <button className={field}>Apply filters</button>
      </form>
      {team.members.length ? <div className="overflow-x-auto rounded-2xl border border-line">
        <table className="w-full text-left text-sm">
          <thead><tr>{["Member", "Role", "Status", "Projects", "Joined", "Actions"].map(heading => <th key={heading} scope="col" className="p-3">{heading}</th>)}</tr></thead>
          <tbody>{team.members.slice(0, 25).map(member => <tr key={member.id} className="border-t border-line align-top">
            <td className="p-3"><strong>{member.name}</strong><p>{member.email}</p>
              {member.invited_by && <p className="text-xs text-muted">Invited by {team.members.find(person => person.id === member.invited_by)?.name ?? member.invited_by}</p>}
            </td>
            <td className="p-3">{label(member.role)}</td><td className="p-3">{member.status}</td>
            <td className="p-3">{projectNames(member.project_ids)}</td><td className="p-3">{date(member.created_at)}</td>
            <td className="min-w-52 p-3">{member.manageable ? <details>
              <summary className="cursor-pointer underline">Manage access</summary>
              <TeamForm label="Save confirmed change">
                <input type="hidden" name="organization" value={selected.id} /><input type="hidden" name="target" value={member.id} />
                <input type="hidden" name="revision" value={member.revision} />
                <label className="grid gap-1">Action<select name="operation" className={field}>
                  <option value="update">Change role or projects</option>
                  {member.status === "active" ? <option value="suspend">Suspend membership</option> : <option value="restore">Restore membership</option>}
                  <option value="revoke">Revoke membership permanently</option>
                </select></label>
                <Assignment roles={roles} projects={team.projects} member={member} /><Confirmation />
              </TeamForm>
            </details> : "—"}</td>
          </tr>)}</tbody>
        </table>
      </div> : <p>No members match the current filters.</p>}
      <nav className="flex gap-4" aria-label="Member pages">
        {page > 0 && <Link className="underline" href={pageUrl(page - 1)}>Previous</Link>}
        {team.members.length > 25 && page < 4000 && <Link className="underline" href={pageUrl(page + 1)}>Next</Link>}
      </nav>
    </section>

    <section id="invite" className="max-w-xl space-y-4 rounded-2xl border border-line p-5">
      <h2 className="text-xl font-semibold">Invite a member</h2>
      <p>Email delivery is unavailable. Copy the private link after creating it and share it with the intended recipient.</p>
      <TeamForm label="Create invitation">
        <input type="hidden" name="organization" value={selected.id} /><input type="hidden" name="operation" value="invite" />
        <label className="grid gap-1">Business email<input name="email" type="email" required maxLength={254} className={field} /></label>
        <Assignment roles={roles} projects={team.projects} />
        <label className="grid gap-1">Expires in hours<input name="hours" type="number" required min={1} max={168} defaultValue={72} className={field} /></label>
      </TeamForm>
    </section>
    <section id="invitations" className="space-y-4">
      <h2 className="text-xl font-semibold">Recent invitations</h2>
      {team.invitations.length ? <ul className="divide-y divide-line rounded-2xl border border-line">{team.invitations.map(invite => <li className="space-y-2 p-4" key={invite.id}>
        <p className="break-all font-medium">{invite.email}</p>
        <p>{label(invite.role)} · {invite.status} · {projectNames(invite.project_ids)} · Expires {date(invite.expires_at)}</p>
        {invite.manageable && <details><summary className="cursor-pointer underline">Manage invitation</summary>
          <TeamForm label="Save confirmed change">
            <input type="hidden" name="organization" value={selected.id} /><input type="hidden" name="target" value={invite.id} />
            <label className="grid max-w-sm gap-1">Action<select name="operation" className={field}>
              <option value="rotate">Replace link (valid for 72 hours)</option><option value="revoke_invitation">Revoke invitation</option>
            </select></label><Confirmation />
          </TeamForm>
        </details>}
      </li>)}</ul> : <p>No invitations yet.</p>}
    </section>
    {team.role === "organization_owner" && <section className="space-y-4">
      <h2 className="text-xl font-semibold">Security activity</h2>
      {team.events.length ? <ul className="divide-y divide-line rounded-2xl border border-line">{team.events.map(event =>
        <li key={event.id} className="break-words p-3"><strong>{label(event.action)}</strong> · {date(event.created_at)}<p className="text-xs text-muted">Actor {event.actor_id} · Target {event.target_id}</p></li>
      )}</ul> : <p>No recorded changes yet.</p>}
    </section>}
    <details><summary className="cursor-pointer underline">Role permissions</summary>
      <dl className="mt-3 space-y-3">{Object.entries(team.permissions).map(([role, permissions]) =>
        <div key={role}><dt className="font-medium">{label(role)}</dt><dd className="text-sm text-muted">{permissions.join(", ")}</dd></div>
      )}</dl>
    </details>
  </main>;
}
