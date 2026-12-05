import { notFound } from "next/navigation";
import { isDemoDeployment } from "@/lib/deployment";
import { can, staffSession } from "@/lib/operations/server";
import { MediaStudio } from "../media/media-studio";

export const dynamic = "force-dynamic";
export const metadata = { title: "Private Documents", robots: { index: false, follow: false } };

export default async function DocumentsPage() {
  if (isDemoDeployment()) notFound();
  const session = await staffSession();
  if (session.state !== "staff" || !can(session, "documents.read")) return <main className="mx-auto max-w-3xl px-6 py-16"><h1 className="text-3xl font-semibold">Private documents</h1><p className="mt-3 text-muted">Sign in with a staff account authorized to review private documents.</p></main>;
  if (session.staff.requiresMfa) return <main className="mx-auto max-w-3xl px-6 py-16"><h1 className="text-3xl font-semibold">Verify your staff session</h1><p className="mt-3 text-muted">Complete staff MFA before opening private documents.</p></main>;
  return <main data-staff-workspace className="mx-auto min-h-screen max-w-[1440px] space-y-6 px-4 py-8 sm:px-8">
    <header className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-sm text-muted">PropIT Command Center / Documents</p><h1 className="mt-2 text-3xl font-semibold">Private document center</h1><p className="mt-2 max-w-2xl text-sm text-muted">Restricted verification and business records, with staff-only preview and an access audit.</p></div><nav className="flex gap-3 text-sm font-medium"><a href="/admin" className="min-h-11 content-center">Command Center</a><a href="/admin/media" className="min-h-11 content-center">Media Studio</a></nav></header>
    <MediaStudio workspace="documents" canReview={can(session, "media.review")} canPublish={false} canWrite={can(session, "media.write")} />
  </main>;
}
