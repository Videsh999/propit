import { notFound } from "next/navigation";
import { isDemoDeployment } from "@/lib/deployment";
import { can,staffSession } from "@/lib/operations/server";
import { QualityCenter } from "./quality-center";

export const dynamic="force-dynamic";
export const metadata={title:"PropIT Data Quality",robots:{index:false,follow:false}};

export default async function DataQualityPage(){
  if(isDemoDeployment()) notFound();
  const session=await staffSession();
  if(session.state==="staff"&&session.staff.requiresMfa) return <main className="mx-auto max-w-3xl px-6 py-16"><h1 className="text-3xl font-semibold">Verify your staff session</h1><p className="mt-3 text-muted">Complete MFA before opening quality records.</p></main>;
  if(session.state!=="staff"||!can(session,"quality.read")) return <main className="mx-auto max-w-3xl px-6 py-16"><h1 className="text-3xl font-semibold">Data Quality Center</h1><p className="mt-3 text-muted">Sign in with a staff account that has data quality access.</p></main>;
  const {data,error}=await session.database.rpc("admin_data_quality_read");
  const value=data&&typeof data==="object"?data as Record<string,unknown>:{};
  return <main data-staff-workspace className="mx-auto min-h-screen max-w-[1440px] space-y-6 px-4 py-8 sm:px-8"><header className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-sm text-muted">PropIT Command Center / Data intelligence</p><h1 className="mt-2 text-3xl font-semibold">Data Quality Center</h1><p className="mt-2 max-w-2xl text-sm text-muted">Actionable checks use the live administrative database. Inventory freshness is currently measured against a 30-day observation window.</p></div><nav className="flex flex-wrap gap-4 text-sm font-medium"><a href="/admin/imports" className="min-h-11 content-center underline">Data imports</a><a href="/admin/data-sources" className="min-h-11 content-center underline">Data sources</a></nav></header>{error?<p role="status" className="rounded-xl border border-line bg-paper-raised p-5">Quality metrics could not be loaded.</p>:<QualityCenter metrics={value.metrics as Record<string,number>} issues={Array.isArray(value.issues)?value.issues as never[]:[]} canResolve={can(session,"quality.resolve")} />}</main>;
}
