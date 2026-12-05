import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { isDemoDeployment } from "@/lib/deployment";
import { serverDatabase } from "@/lib/supabase/server";
import { DeveloperUploadForm } from "./upload-form";

type Asset = {
  id:string;category:string;original_filename:string;review_status:string;published_version:number|null;
  current_version:number;expiry_date:string|null;correction:string|null;can_replace:boolean;
  versions:{version:number;createdAt:string}[];
};

export async function DeveloperMediaWorkspace({searchParams,documents=false}:{
  searchParams:Promise<Record<string,string|string[]|undefined>>;documents?:boolean;
}) {
  if (isDemoDeployment()) notFound();
  const params=await searchParams;
  const organization=z.uuid().safeParse(params.organization).data;
  const project=z.uuid().safeParse(params.project).data;
  const property=z.uuid().safeParse(params.property).data;
  if (!organization) redirect("/developer");
  if (documents && property) notFound();
  const database=await serverDatabase();
  if (!database) return <main className="p-6">File submissions are unavailable in this environment.</main>;
  const url=`/developer/${documents ? "documents" : "media"}?${new URLSearchParams({organization,...(project ? {project} : {}),...(property ? {property} : {})})}`;
  if (!(await database.auth.getUser()).data.user) redirect("/login?next="+encodeURIComponent(url));
  let target=property ?? project;
  const kind=property ? "property" : project ? "project" : "developer";
  if (!target) {
    const result=await database.rpc("developer_dashboard",{org_id:organization});
    target=z.uuid().safeParse(result.data?.developerId).data;
  }
  if (!target) notFound();
  const {data,error}=await database.rpc("developer_media_workspace",{org_id:organization,target_kind:kind,target_key:target,documents});
  if (error?.code==="42501") return <main className="mx-auto max-w-4xl p-6">
    <p>This file workspace requires permission for the selected organization or project.</p>
    <Link className="underline" href={`/developer?organization=${organization}`}>Back to developer workspace</Link>
  </main>;
  if (error || !data) return <main className="p-6">The file workspace could not be loaded.</main>;
  const assets=data.assets as Asset[];
  const preview=(asset:string,version:number)=>`/api/developer/media/${asset}/file?${new URLSearchParams({
    organization,target,kind,version:String(version),
  })}`;
  return <main className="mx-auto max-w-4xl space-y-6 px-5 py-10">
    <Link className="underline" href={project ? `/developer/projects/${project}?organization=${organization}` : `/developer?organization=${organization}`}>← Workspace</Link>
    <h1 className="text-3xl font-semibold">{documents ? "Private documents" : "Media submissions"}</h1>
    <p>{documents ? "Documents are private. Uploading a file does not verify its legal status." : "New uploads enter independent staff review. An existing public revision remains live while a replacement is reviewed."}</p>
    <section className="space-y-3 rounded-xl border border-line p-4">
      <h2 className="text-xl font-semibold">Submit new file</h2>
      <DeveloperUploadForm organization={organization} target={target} kind={kind} documents={documents}/>
    </section>
    <section className="space-y-3">
      <h2 className="text-xl font-semibold">Submission history</h2>
      {assets.length===0 && <p>No files submitted in this workspace.</p>}
      {assets.map(asset=><article className="space-y-2 rounded-xl border border-line p-4" key={asset.id}>
        <h3 className="break-words font-semibold">{asset.original_filename}</h3>
        <p className="text-sm">{asset.category.replaceAll("_"," ")} · {asset.review_status.replaceAll("_"," ")} · Revision {asset.current_version}
          {asset.published_version && ` · Public revision ${asset.published_version}`}{asset.expiry_date && ` · Expires ${asset.expiry_date}`}
        </p>
        {asset.correction && <p>Staff correction request: {asset.correction}</p>}
        <details><summary className="cursor-pointer underline">Open file versions</summary>
          <ul>{asset.versions.map(version=><li key={version.version}><Link className="underline" href={preview(asset.id,version.version)} prefetch={false}>
            Revision {version.version} · {version.createdAt.slice(0,10)}
          </Link></li>)}</ul>
        </details>
        {asset.can_replace && <details><summary className="cursor-pointer underline">Upload replacement</summary>
          <DeveloperUploadForm key={asset.current_version} organization={organization} target={target} kind={kind} documents={documents}
            replacement={{id:asset.id,category:asset.category,version:asset.current_version}}/>
        </details>}
      </article>)}
    </section>
  </main>;
}
