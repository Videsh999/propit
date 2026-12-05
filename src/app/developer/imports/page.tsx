import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { isDemoDeployment } from "@/lib/deployment";
import { serverDatabase } from "@/lib/supabase/server";
import { DeveloperCsvForm } from "./csv-form";

export const metadata = { title: "Developer observation imports", robots: { index: false, follow: false } };

export default async function DeveloperImportsPage({searchParams}:{
  searchParams:Promise<Record<string,string|string[]|undefined>>;
}) {
  if (isDemoDeployment()) notFound();
  const params=await searchParams;
  const organization=z.uuid().safeParse(params.organization).data;
  const project=z.uuid().safeParse(params.project).data;
  if (!organization || !project) redirect(organization ? `/developer/projects?organization=${organization}` : "/developer");
  const database=await serverDatabase();
  if (!database) return <main className="p-6">CSV imports are unavailable.</main>;
  const current=`/developer/imports?organization=${organization}&project=${project}`;
  if (!(await database.auth.getUser()).data.user) redirect(`/login?next=${encodeURIComponent(current)}`);
  const {data,error}=await database.rpc("developer_inventory",{org_id:organization,project_key:project,filters:{offset:0}});
  if (error?.code==="42501" || (!error && !(data?.canPrice || data?.canAvailability))) notFound();
  if (error || !data) return <main className="p-6">The project could not be loaded.</main>;
  return <main className="mx-auto max-w-4xl space-y-5 px-5 py-10">
    <Link className="underline" href={`/developer/inventory?organization=${organization}&project=${project}`}>← {data.projectName} inventory</Link>
    <h1 className="text-3xl font-semibold">Import observations</h1>
    <p>Upload up to 200 CSV rows for this project. Use unit IDs from PropIT. After staff review, the entire batch is applied in one transaction.</p>
    <DeveloperCsvForm organization={organization} project={project} canPrice={data.canPrice} canAvailability={data.canAvailability} />
  </main>;
}
