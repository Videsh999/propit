import { apiError, HttpError } from "@/lib/api/http";
import { can, staffSession } from "@/lib/operations/server";
import { serviceDatabase } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const session = await staffSession();
    if (session.state !== "staff") throw new HttpError(403, "Staff access is required.", "forbidden");
    const { data: userData } = await session.database.auth.getUser();
    if (!userData.user) throw new HttpError(401, "Sign in again to view this file.", "unauthenticated");
    const isDocument = new URL(_request.url).searchParams.get("workspace") === "documents";
    if (isDocument && !can(session, "documents.read")) throw new HttpError(403, "Document access is required.", "forbidden");
    if (!isDocument && !can(session, "media.read")) throw new HttpError(403, "Media access is required.", "forbidden");
    const { data: location, error } = await session.database.rpc(isDocument ? "admin_media_document_location" : "admin_media_location", { asset_key: id });
    if (error || !location?.bucket || !location?.path) throw new HttpError(404, "This file is unavailable to your staff account.", "file_unavailable");
    const { data: signed, error: signError } = await serviceDatabase().storage.from(location.bucket).createSignedUrl(location.path, 120, { download: false });
    if (signError || !signed?.signedUrl) throw new HttpError(503, "A secure preview could not be created.", "preview_unavailable");
    return Response.redirect(signed.signedUrl, 302);
  } catch (error) { return apiError(error); }
}
