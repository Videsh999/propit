import { revalidatePath } from "next/cache";
import { z } from "zod";
import { apiError, HttpError, readJson } from "@/lib/api/http";
import { serviceDatabase } from "@/lib/supabase/admin";
import { can, staffSession } from "@/lib/operations/server";
import { processMediaUpload } from "@/lib/media/upload";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function rpcError(error: { code?: string } | null, action = "Media request") {
  if (!error) return;
  if (error.code === "42501") throw new HttpError(403, "Your staff account cannot perform this media action.", "forbidden");
  if (["P0002", "P0004", "23503", "22023"].includes(error.code ?? "")) throw new HttpError(409, "The media record or requested change is no longer valid.", "stale_media");
  throw new HttpError(503, `${action} could not be completed.`, "media_unavailable");
}

export async function GET(request: Request) {
  try {
    const session = await staffSession();
    if (session.state !== "staff" || !can(session, "media.read")) throw new HttpError(403, "Media staff access is required.", "forbidden");
    const url = new URL(request.url);
    const detailId = url.searchParams.get("detail");
    if (detailId) {
      const validId = z.uuid().safeParse(detailId);
      if (!validId.success) throw new HttpError(400, "Choose a valid media record.", "invalid_media_id");
      const { data, error } = await session.database.rpc("admin_media_detail", { asset_key: validId.data });
      rpcError(error, "Media detail");
      return Response.json(data, { headers: { "Cache-Control": "private, no-store" } });
    }
    const filters = Object.fromEntries(["q", "category", "status", "mimeType", "project", "developer", "property", "from", "to", "page"]
      .map(key => [key, url.searchParams.get(key) ?? ""]));
    if (url.searchParams.get("options") === "1") {
      if (!can(session, "media.read")) throw new HttpError(403, "Media access is required.", "forbidden");
      const { data, error } = await session.database.rpc("admin_media_options");
      rpcError(error);
      return Response.json(data, { headers: { "Cache-Control": "private, no-store" } });
    }
    const workspace = url.searchParams.get("workspace") === "documents" ? "documents" : "media";
    if (workspace === "documents" && !can(session, "documents.read")) throw new HttpError(403, "Document access is required.", "forbidden");
    const { data, error } = await session.database.rpc("admin_media_workspace", { workspace, filters });
    rpcError(error);
    return Response.json(data, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return apiError(error); }
}

export async function POST(request: Request) {
  return processMediaUpload(request);
}

const actionSchema = z.discriminatedUnion("intent", [
  z.object({ intent: z.literal("review"), id: z.uuid(), version: z.number().int().positive(), decision: z.enum(["approve", "request_changes", "reject"]), reason: z.string().max(1000).default("") }),
  z.object({ intent: z.literal("link"), id: z.uuid(), targetType: z.enum(["property", "project", "developer"]), targetId: z.uuid(), role: z.enum(["cover", "gallery", "floor_plan", "brochure", "logo", "construction", "other"]), order: z.number().int().min(0).max(500) }),
  z.object({ intent: z.literal("archive"), id: z.uuid(), reason: z.string().min(4).max(1000) }),
  z.object({ intent: z.literal("restore"), id: z.uuid(), reason: z.string().min(4).max(1000) }),
  z.object({ intent: z.literal("publish"), id: z.uuid() }),
]);

export async function PATCH(request: Request) {
  try {
    const body = actionSchema.parse(await readJson(request));
    const session = await staffSession();
    if (session.state !== "staff") throw new HttpError(403, "Staff access is required.", "forbidden");
    if (body.intent === "review") {
      if (!can(session, "media.review")) throw new HttpError(403, "Media review access is required.", "forbidden");
      const { error } = await session.database.rpc("admin_media_review", { asset_key: body.id, operation: body.decision, expected_version: body.version, reason_text: body.reason });
      rpcError(error, "Review");
    } else if (body.intent === "link") {
      if (!can(session, "media.write")) throw new HttpError(403, "Media editing access is required.", "forbidden");
      const { error } = await session.database.rpc("admin_media_link", { asset_key: body.id, target_kind: body.targetType, target_key: body.targetId, link_role: body.role, display_position: body.order });
      rpcError(error, "Media association");
    } else if (body.intent === "archive") {
      if (!can(session, "media.review")) throw new HttpError(403, "Media review access is required.", "forbidden");
      const { error } = await session.database.rpc("admin_media_archive", { asset_key: body.id, reason_text: body.reason });
      rpcError(error, "Archival");
    } else if (body.intent === "restore") {
      if (!can(session, "media.review")) throw new HttpError(403, "Media review access is required.", "forbidden");
      const { error } = await session.database.rpc("admin_media_restore", { asset_key: body.id, reason_text: body.reason });
      rpcError(error, "Restore");
    } else {
      if (!can(session, "media.publish")) throw new HttpError(403, "Media publication access is required.", "forbidden");
      const { data: authData, error: authError } = await session.database.auth.getUser();
      if (authError || !authData.user) throw new HttpError(401, "Sign in again to publish media.", "unauthenticated");
      const { data: prepared, error: prepareError } = await session.database.rpc("admin_media_publish_prepare", { asset_key: body.id });
      rpcError(prepareError, "Publication authorization");
      const service = serviceDatabase();
      const published: Array<Record<string, unknown>> = [];
      const paths: string[] = [];
      try {
        for (const variant of (prepared?.variants ?? []) as Array<{ role: string; path: string; mimeType: string; bucket?: string }>) {
          const ext = variant.mimeType === "video/mp4" ? "mp4" : variant.mimeType === "application/pdf" ? "pdf" : "webp";
          const path = `media/${body.id}/v${prepared.version}/${variant.role}.${ext}`;
          const sourceBucket = typeof variant.bucket === "string" ? variant.bucket : "propit-media-incoming";
          const { data: object, error: readError } = await service.storage.from(sourceBucket).download(variant.path);
          if (readError || !object) throw new HttpError(503, "An approved media variant is unavailable.", "media_variant_missing");
          const buffer = new Uint8Array(await object.arrayBuffer());
          const { error: copyError } = await service.storage.from("propit-public-media").upload(path, buffer, { contentType: variant.mimeType, upsert: false });
          if (copyError) throw new HttpError(503, "An approved media variant could not be published.", "media_publish_failed");
          paths.push(path);
          const { data: publicData } = service.storage.from("propit-public-media").getPublicUrl(path);
          published.push({ role: variant.role, path, url: publicData.publicUrl, mimeType: variant.mimeType });
        }
        const { error } = await service.rpc("admin_media_publish_complete", { asset_key: body.id, actor: authData.user.id, public_variants: published });
        rpcError(error, "Publication");
      } catch (error) {
        if (paths.length) await service.storage.from("propit-public-media").remove(paths);
        throw error;
      }
    }
    revalidatePath("/admin/media"); revalidatePath("/admin/documents"); revalidatePath("/");
    return Response.json({ ok: true }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return apiError(error); }
}
