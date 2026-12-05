import { z } from "zod";
import { apiError, HttpError } from "@/lib/api/http";
import { serverDatabase } from "@/lib/supabase/server";
import { serviceDatabase } from "@/lib/supabase/admin";

export const runtime = "nodejs";

export async function GET(request:Request,{params}:{params:Promise<{id:string}>}) {
  try {
    const query=new URL(request.url).searchParams;
    const id=z.uuid().parse((await params).id);
    const organization=z.uuid().parse(query.get("organization"));
    const target=z.uuid().parse(query.get("target"));
    const kind=z.enum(["project","property","developer"]).parse(query.get("kind"));
    const rawVersion=query.get("version");
    const version=rawVersion ? z.coerce.number().int().positive().parse(rawVersion) : null;
    const database=await serverDatabase();
    if (!database || !(await database.auth.getUser()).data.user) throw new HttpError(401,"Sign in to open this file.");
    const {data,error}=await database.rpc("developer_media_location",{
      org_id:organization,target_kind:kind,target_key:target,asset_key:id,version_key:version,
    });
    if (error || !data?.bucket || !data?.path) throw new HttpError(404,"This file is unavailable.");
    const {data:signed,error:storageError}=await serviceDatabase().storage.from(data.bucket).createSignedUrl(data.path,60);
    if (storageError || !signed?.signedUrl) throw new HttpError(503,"A secure file link could not be created.");
    return new Response(null,{status:302,headers:{Location:signed.signedUrl,"Cache-Control":"private, no-store","Referrer-Policy":"no-referrer"}});
  } catch (error) { return apiError(error); }
}
