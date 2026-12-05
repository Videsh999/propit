import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { isDemoDeployment } from "@/lib/deployment";
import { serverDatabase } from "@/lib/supabase/server";
import { StaffMfa } from "@/app/admin/staff-mfa";

export const metadata = { title: "Organization security", robots: { index: false, follow: false } };

type Transfer = {
  id: string; previous_owner_email: string; recipient_email: string; expires_at: string; status: string;
  can_accept: boolean; can_cancel: boolean;
};
type Security = { organizationName:string; owner: boolean; freshMfa: boolean; eligible: { id: string; email: string }[]; transfers: Transfer[] };

async function changeOwnership(organization: string, form: FormData) {
  "use server";
  if (isDemoDeployment()) notFound();
  const path = "/developer/settings/security?organization=" + encodeURIComponent(organization);
  const database = await serverDatabase();
  if (!database || !(await database.auth.getUser()).data.user) redirect("/login?next=" + encodeURIComponent(path));
  const operation = z.enum(["initiate", "accept", "cancel"]).safeParse(form.get("operation"));
  const target = z.uuid().safeParse(form.get("target"));
  if (!operation.success || !target.success || form.get("confirm") !== "on") redirect(path + "&error=invalid");
  const { data, error } = await database.rpc("ownership_transfer", { org_id: organization, operation: operation.data, target: target.data });
  if (error || !data) redirect(path + "&error=" + (error?.code === "23505" ? "pending" : "transfer"));
  redirect(path + "&status=" + encodeURIComponent(data.status));
}

export default async function SecurityPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (isDemoDeployment()) notFound();
  const params = await searchParams;
  const organization = z.uuid().safeParse(params.organization).data;
  if (!organization) redirect("/developer");
  const database = await serverDatabase();
  if (!database) return <main className="p-6">Organization security is unavailable.</main>;
  if (!(await database.auth.getUser()).data.user) redirect("/login?next=" + encodeURIComponent("/developer/settings/security?organization=" + organization));
  const { data, error } = await database.rpc("ownership_security", { org_id: organization });
  if (error?.code === "42501") notFound();
  if (error || !data) return <main className="p-6">Organization security could not be loaded.</main>;
  const security = data as Security;
  const hasPending = security.transfers.some(item => item.status === "pending");
  const action = changeOwnership.bind(null, organization);
  const button = "min-h-11 rounded-lg border border-line px-4 disabled:opacity-50";
  const date = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });

  return <main className="mx-auto max-w-4xl space-y-6 px-5 py-10">
    <Link className="underline" href={`/developer?organization=${organization}`}>← Developer workspace</Link>
    <h1 className="text-3xl font-semibold">Organization security</h1>
    <p>{security.organizationName}</p>
    {security.owner && <Link className="inline-block underline" href={`/developer/team?organization=${organization}`}>Team, invitations and security activity</Link>}
    {params.status && <p role="status" className="rounded-xl border border-line p-3">Transfer status: {params.status}.</p>}
    {params.error && <p role="alert" className="rounded-xl border border-line p-3">{params.error === "pending"
      ? "An ownership transfer is already pending." : "The transfer could not be changed. Refresh and verify your authenticator and membership status."}</p>}
    {(security.owner || security.transfers.some(item => item.can_accept)) && !security.freshMfa && <section className="space-y-3 rounded-xl border border-line p-4">
      <h2 className="font-semibold">Verify your identity</h2>
      <StaffMfa purpose="change organization ownership" />
    </section>}
    {security.owner && !hasPending && <section className="space-y-3 rounded-xl border border-line p-4">
      <h2 className="text-xl font-semibold">Transfer ownership</h2>
      <p>Choose an active administrator with verified email and access to all projects. They have 24 hours to accept. Upon acceptance, your role becomes organization administrator.</p>
      {security.eligible.length ? <form action={action} className="grid gap-3">
        <input type="hidden" name="operation" value="initiate" />
        <label className="grid gap-1">Recipient<select className={button} name="target" required defaultValue="">
          <option value="">Choose administrator</option>
          {security.eligible.map(item => <option key={item.id} value={item.id}>{item.email}</option>)}
        </select></label>
        <label className="flex gap-2"><input type="checkbox" name="confirm" required />I confirm this ownership transfer request.</label>
        <button className={`${button} justify-self-start`} disabled={!security.freshMfa}>Request ownership transfer</button>
      </form> : <p>No eligible administrators.</p>}
    </section>}
    <section className="space-y-3">
      <h2 className="text-xl font-semibold">Ownership transfer history</h2>
      {security.transfers.length ? <ul className="space-y-3">{security.transfers.map(item => <li className="space-y-3 rounded-xl border border-line p-4" key={item.id}>
        <p className="font-medium">{item.status}</p><p className="break-words text-sm">From {item.previous_owner_email} to {item.recipient_email}</p><p className="text-sm">Expires {date.format(new Date(item.expires_at))} IST</p>
        {item.can_cancel && <form action={action} className="space-y-3">
          <input type="hidden" name="target" value={item.id} />
          <label className="flex gap-2"><input type="checkbox" name="confirm" required />I confirm the selected action.</label>
          <div className="flex flex-wrap gap-3">
            {item.can_accept && <button className={button} name="operation" value="accept" disabled={!security.freshMfa}>Accept ownership</button>}
            <button className={button} name="operation" value="cancel">Cancel transfer</button>
          </div>
        </form>}
      </li>)}</ul> : <p>No ownership transfers involving this account.</p>}
    </section>
  </main>;
}
