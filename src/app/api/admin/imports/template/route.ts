import { can, staffSession } from "@/lib/operations/server";
import { importFields, importTypes, type ImportType } from "@/lib/imports/engine";
import { makeCsv } from "@/lib/imports/csv";

export const dynamic = "force-dynamic";

export async function GET(request:Request) {
  const session=await staffSession();
  if(session.state!=="staff"||!can(session,"imports.read")) return new Response("Staff access required",{status:403});
  const value=new URL(request.url).searchParams.get("type");
  if(!importTypes.includes(value as ImportType)) return new Response("Unknown import type",{status:400});
  const type=value as ImportType;
  const csv=makeCsv(importFields[type].map(field=>field.key),[]);
  return new Response(csv,{headers:{"Content-Type":"text/csv; charset=utf-8","Content-Disposition":`attachment; filename="propit-${type}-template.csv"`,"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
}
