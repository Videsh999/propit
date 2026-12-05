import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { isDemoDeployment } from "@/lib/deployment";
import { serverDatabase } from "@/lib/supabase/server";

export const metadata = { title: "Developer notifications", robots: { index: false, follow: false } };

type Notification = { id: number; event: string; created_at: string; read_at: string | null; submission_id: string | null; project_id?:string|null };
const titles: Record<string, string> = {
  project_published:"A project was published",
  project_approved:"A project revision was approved",
  project_archived:"A project was withdrawn",
  project_publication_failed:"A project publication was blocked",
  project_quality_issue:"A project data quality issue needs attention",
  media_correction_requested:"Staff requested a media correction",
  media_approved:"A media revision was approved",
  document_correction_requested:"Staff requested a document correction",
  invitation_accepted: "A teammate accepted your invitation",
  membership_activated: "Your team membership is active",
  membership_update: "Your role or project access changed",
  membership_restore: "Your team membership was restored",
  membership_suspend: "Your team membership was suspended",
  membership_revoke: "Your team membership was revoked",
  submitted: "Proposal submitted",
  cancelled: "Proposal cancelled",
  changes_requested: "Staff requested proposal changes",
  approved: "Staff approved a proposal",
  rejected: "Staff rejected a proposal",
  applied: "Approved changes were applied",
  application_conflict: "A proposal needs an updated revision",
  application_failed: "A proposal application failed",
  publication_failed: "A catalogue publication could not be completed",
  ownership_transfer_requested: "An ownership transfer was requested",
  ownership_transfer_cancelled: "An ownership transfer was cancelled",
  ownership_transfer_completed: "An ownership transfer was accepted and completed",
  published: "A proposal was published",
};
const date = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });

async function markRead(organization: string, notification: number) {
  "use server";
  if (isDemoDeployment()) notFound();
  const database = await serverDatabase();
  if (!database || !(await database.auth.getUser()).data.user) return;
  const {error} = await database.rpc("developer_notification_list", { org_id: organization, mark_id: notification });
  if (!error) revalidatePath("/developer/notifications");
}

export default async function DeveloperNotifications({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (isDemoDeployment()) notFound();
  const organization = z.uuid().safeParse((await searchParams).organization).data;
  if (!organization) redirect("/developer");
  const database = await serverDatabase();
  if (!database) return <main className="mx-auto max-w-4xl p-6">Notifications are unavailable.</main>;
  if (!(await database.auth.getUser()).data.user) redirect(`/login?next=${encodeURIComponent(`/developer/notifications?organization=${organization}`)}`);
  const { data, error } = await database.rpc("developer_notification_list", { org_id: organization, mark_id: null });
  if (error?.code === "42501") notFound();
  if (error) return <main className="mx-auto max-w-4xl p-6">Notifications could not be loaded. Try again shortly.</main>;
  const items = data as Notification[];

  return <main className="mx-auto max-w-4xl space-y-5 px-5 py-10">
    <Link href={`/developer?organization=${organization}`} className="underline">← Developer workspace</Link>
    <h1 className="text-3xl font-semibold">Notifications</h1>
    {items.length ? <ul className="divide-y divide-line rounded-xl border border-line">{items.map(item => <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
      <div><p className={item.read_at ? "" : "font-semibold"}>{titles[item.event]}</p>
        <p className="text-sm text-muted">{date.format(new Date(item.created_at))} IST · {item.read_at ? "Read" : "Unread"}</p>
        {item.event.startsWith("ownership_transfer_") && <Link href={`/developer/settings/security?organization=${organization}`} className="text-sm underline">Open organization security</Link>}
        {item.project_id && <Link href={`/developer/projects/${item.project_id}?organization=${organization}`} className="text-sm underline">Open project workspace</Link>}
        {item.submission_id && <Link href={`/developer/submissions?organization=${organization}`} className="text-sm underline">Open submissions</Link>}
      </div>
      {!item.read_at && <form action={markRead.bind(null, organization, item.id)}>
        <button className="min-h-11 rounded-lg border border-line px-3">Mark as read</button>
      </form>}
    </li>)}</ul> : <p>No recent notifications.</p>}
  </main>;
}
