import { notFound } from "next/navigation";
import { isDemoDeployment } from "@/lib/deployment";
import { can, staffSession } from "@/lib/operations/server";
import { MediaStudio } from "./media-studio";

export const dynamic = "force-dynamic";
export const metadata = { title: "Media Studio", robots: { index: false, follow: false } };

export default async function MediaPage() {
  if (isDemoDeployment()) notFound();
  const session = await staffSession();
  if (session.state !== "staff" || !can(session, "media.read")) return <main className="mx-auto max-w-3xl px-6 py-16"><h1 className="text-3xl font-semibold">Media Studio</h1><p className="mt-3 text-muted">Sign in with a staff account that has media access to continue.</p></main>;
  if (session.staff.requiresMfa) return <main className="mx-auto max-w-3xl px-6 py-16"><h1 className="text-3xl font-semibold">Verify your staff session</h1><p className="mt-3 text-muted">Complete staff MFA before opening media records.</p></main>;
  return <main data-staff-workspace className="mx-auto min-h-screen max-w-[1440px] space-y-6 px-4 py-8 sm:px-8">
    <header className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-sm text-muted">PropIT Command Center / Media</p><h1 className="mt-2 text-3xl font-semibold">Media Studio</h1><p className="mt-2 max-w-2xl text-sm text-muted">Manage approved property photography, plans and media versions.</p></div><nav className="flex gap-3 text-sm font-medium"><a href="/admin" className="min-h-11 content-center">Command Center</a><a href="/admin/documents" className="min-h-11 content-center">Documents</a></nav></header>
    <MediaStudio workspace="media" canReview={can(session, "media.review")} canPublish={can(session, "media.publish")} canWrite={can(session, "media.write")} />
  </main>;
}
