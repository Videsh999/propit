import { notFound } from "next/navigation";
import { z } from "zod";
import { isDemoDeployment } from "@/lib/deployment";
import { can, staffSession } from "@/lib/operations/server";
import { ImportCenter } from "./import-center";

export const dynamic = "force-dynamic";
export const metadata = { title: "Data Import Center", robots: { index: false, follow: false } };
const idSchema = z.uuid();

export default async function ImportsPage({searchParams}:{searchParams:Promise<{id?:string}>}) {
  if (isDemoDeployment()) notFound();
  const session=await staffSession();
  if(session.state==="staff"&&session.staff.requiresMfa) return <main className="mx-auto max-w-3xl px-6 py-16"><h1 className="text-3xl font-semibold">Verify your staff session</h1><p className="mt-3 text-muted">Complete staff MFA before opening import records.</p></main>;
  if(session.state!=="staff"||!can(session,"imports.read")) return <main className="mx-auto max-w-3xl px-6 py-16"><h1 className="text-3xl font-semibold">Data Import Center</h1><p className="mt-3 text-muted">Sign in with an authorized PropIT staff account to view import jobs.</p></main>;
  const params=await searchParams; const jobId=idSchema.safeParse(params.id);
  const {data,error}=await session.database.rpc("admin_import_workspace",{job_key:jobId.success?jobId.data:null});
  const value=data&&typeof data==="object"?data as Record<string,unknown>:{};
  const sources=Array.isArray(value.sources)?value.sources as never[]:[];
  const jobs=Array.isArray(value.jobs)?value.jobs as never[]:[];
  const metrics=value.metrics&&typeof value.metrics==="object"?value.metrics as Record<string,number>:{total:0,completed:0,failed:0,awaitingApproval:0,needsCorrection:0};
  return <main data-staff-workspace className="mx-auto min-h-screen max-w-[1440px] space-y-6 px-4 py-8 sm:px-8">
    <header className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-sm text-muted">PropIT Command Center / Data intelligence</p><h1 className="mt-2 text-3xl font-semibold">Data Import Center</h1><p className="mt-2 max-w-2xl text-sm text-muted">Collect, standardize, review, and maintain property records with source provenance.</p></div><nav className="flex flex-wrap gap-4 text-sm font-medium"><a href="/admin" className="min-h-11 content-center underline">Command Center</a><a href="/admin/data-sources" className="min-h-11 content-center underline">Data sources</a><a href="/admin/data-quality" className="min-h-11 content-center underline">Data quality</a></nav></header>
    {error?<section role="status" className="rounded-xl border border-line bg-paper-raised p-5 text-sm">Import workspace could not be loaded. Check your connection and staff access.</section>:<ImportCenter sources={sources} jobs={jobs} metrics={metrics} detail={jobId.success&&value.job?value as never:null} canWrite={can(session,"imports.write")} canApprove={can(session,"imports.approve")} canProcess={can(session,"imports.process")&&can(session,"catalog.write")} />}
  </main>;
}
