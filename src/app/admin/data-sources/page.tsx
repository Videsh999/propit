import { notFound } from "next/navigation";
import { isDemoDeployment } from "@/lib/deployment";
import { can,staffSession } from "@/lib/operations/server";
import { DataSources } from "./sources";

export const dynamic="force-dynamic";
export const metadata={title:"PropIT Data Sources",robots:{index:false,follow:false}};

export default async function DataSourcesPage(){
  if(isDemoDeployment()) notFound();
  const session=await staffSession();
  if(session.state==="staff"&&session.staff.requiresMfa) return <main className="mx-auto max-w-3xl px-6 py-16"><h1 className="text-3xl font-semibold">Verify your staff session</h1><p className="mt-3 text-muted">Complete MFA before opening data sources.</p></main>;
  if(session.state!=="staff"||!can(session,"sources.read")) return <main className="mx-auto max-w-3xl px-6 py-16"><h1 className="text-3xl font-semibold">Data Sources</h1><p className="mt-3 text-muted">Sign in with a staff account that has source access.</p></main>;
  const {data,error}=await session.database.rpc("admin_data_sources_read");
  const sources=data&&typeof data==="object"&&Array.isArray((data as {sources?:unknown}).sources)?(data as {sources:never[]}).sources:[];
  return <main data-staff-workspace className="mx-auto min-h-screen max-w-[1440px] space-y-6 px-4 py-8 sm:px-8"><header className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-sm text-muted">PropIT Command Center / Data intelligence</p><h1 className="mt-2 text-3xl font-semibold">Data Sources</h1><p className="mt-2 max-w-2xl text-sm text-muted">Record authorized usage, source ownership, reliability, refresh timing, and known limitations.</p></div><nav className="flex flex-wrap gap-4 text-sm font-medium"><a href="/admin/imports" className="min-h-11 content-center underline">Data imports</a><a href="/admin/data-quality" className="min-h-11 content-center underline">Data quality</a></nav></header>{error?<p role="status" className="rounded-xl border border-line bg-paper-raised p-5">Data sources are unavailable right now.</p>:<DataSources sources={sources} canWrite={can(session,"sources.write")} />}</main>;
}
