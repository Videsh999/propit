import { z } from "zod";
import { can, staffSession } from "@/lib/operations/server";
import { makeCsv } from "@/lib/imports/csv";

export const dynamic = "force-dynamic";

export async function GET(_request:Request,{params}:{params:Promise<{id:string}>}) {
  const session=await staffSession();
  if(session.state!=="staff"||!can(session,"imports.read")) return new Response("Staff access required",{status:403});
  const id=z.uuid().safeParse((await params).id); if(!id.success) return new Response("Not found",{status:404});
  const {data,error}=await session.database.rpc("admin_import_workspace",{job_key:id.data});
  if(error||!data||typeof data!=="object") return new Response("Import not found",{status:404});
  const detail=data as {job?:{filename?:string};rows?:Array<{rowNumber:number;source:Record<string,string>;values:Record<string,unknown>;issues:Array<{field:string;message:string;severity:string}>;status:string;error:string}>};
  if(!detail.job||!detail.rows) return new Response("Import not found",{status:404});
  const csv=makeCsv(["row_number","status","field","severity","issue","source_values","normalized_values","processing_error"],detail.rows.map(row=>{
    const issues=row.issues.length?row.issues:[{field:"",message:"",severity:""}];
    return issues.map(issue=>[row.rowNumber,row.status,issue.field,issue.severity,issue.message,JSON.stringify(row.source),JSON.stringify(row.values),row.error]);
  }).flat());
  const filename=(detail.job.filename??"import").replace(/[^a-zA-Z0-9._-]/g,"_").slice(0,80);
  return new Response(csv,{headers:{"Content-Type":"text/csv; charset=utf-8","Content-Disposition":`attachment; filename="${filename}-report.csv"`,"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
}
