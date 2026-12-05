import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { apiError, checkSameOrigin, HttpError, readJson } from "@/lib/api/http";
import { serviceDatabase } from "@/lib/supabase/admin";
import { can, staffSession } from "@/lib/operations/server";
import { detectMediaMime, MEDIA_MAX_BYTES, safeOriginalFilename } from "@/lib/media/validation";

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

const categories = ["property_photo", "project_photo", "developer_logo", "developer_cover", "architectural_render", "master_plan", "floor_plan", "brochure", "property_video", "construction_photo", "locality_photo", "verification_document", "business_document", "supporting_document"] as const;
const fieldsSchema = z.object({
  category: z.enum(categories), classification: z.enum(["photograph", "developer_render", "conceptual_illustration", "document", "video"]),
  targetType: z.enum(["property", "project", "developer"]).optional().or(z.literal("")), targetId: z.string().uuid().optional().or(z.literal("")),
  role: z.enum(["cover", "gallery", "floor_plan", "brochure", "logo", "construction", "other"]).default("gallery"),
  order: z.coerce.number().int().min(0).max(500).default(0), caption: z.string().max(240).default(""), altText: z.string().max(500).default(""),
  sourceReference: z.string().max(1000).default(""), usageRights: z.string().max(1000).default(""),
  replaceAssetId: z.uuid().optional().or(z.literal("")),
  roomTag: z.string().max(80).default(""),
});

export async function POST(request: Request) {
  let sessionId: string | undefined;
  let objectBucket: string | undefined;
  let actorId: string | undefined;
  const uploadedPaths: string[] = [];
  try {
    checkSameOrigin(request);
    const session = await staffSession();
    if (session.state !== "staff" || !can(session, "media.write")) throw new HttpError(403, "Media upload access is required.", "forbidden");
    const length = request.headers.get("content-length");
    if (length && (!/^\d+$/.test(length) || Number(length) > MEDIA_MAX_BYTES + 64_000)) throw new HttpError(413, "Files must be 20 MB or smaller.", "file_too_large");
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File) || file.size < 1 || file.size > MEDIA_MAX_BYTES) throw new HttpError(413, "Choose a file between 1 byte and 20 MB.", "file_too_large");
    const fields = fieldsSchema.parse(Object.fromEntries(["category", "classification", "targetType", "targetId", "role", "order", "caption", "altText", "sourceReference", "usageRights", "replaceAssetId", "roomTag"].map(key => [key, form.get(key) ?? undefined])));
    const bytes = new Uint8Array(await file.arrayBuffer());
    const detected = detectMediaMime(bytes);
    if (!detected || detected !== file.type) throw new HttpError(415, "The file contents do not match a supported image, PDF or MP4 type.", "invalid_file_signature");
    const filename = safeOriginalFilename(file.name);
    const { data: userData, error: userError } = await session.database.auth.getUser();
    if (userError || !userData.user) throw new HttpError(401, "Sign in again to upload media.", "unauthenticated");
    actorId = userData.user.id;
    const { data: authorization, error: startError } = await session.database.rpc("admin_media_upload_start", {
      fields: { ...fields, targetType: fields.targetType || null, targetId: fields.targetId || null, filename, mimeType: detected, size: bytes.byteLength },
    });
    rpcError(startError, "Upload authorization");
    if (!authorization?.id || !authorization?.bucket || !authorization?.path) throw new HttpError(503, "Upload authorization was incomplete.", "upload_session_failed");
    const uploadSessionId: string = authorization.id;
    const uploadBucket: string = authorization.bucket;
    sessionId = uploadSessionId; objectBucket = uploadBucket;
    const storage = serviceDatabase().storage;
    const originalHash = createHash("sha256").update(bytes).digest("hex");
    const { error: uploadError } = await storage.from(uploadBucket).upload(authorization.path, bytes, { contentType: detected, upsert: false });
    if (uploadError) throw new HttpError(503, "The private upload could not be saved.", "storage_upload_failed");
    uploadedPaths.push(authorization.path);

    const { data: stored, error: downloadError } = await storage.from(uploadBucket).download(authorization.path);
    if (downloadError || !stored) throw new HttpError(503, "The uploaded object could not be verified.", "storage_verify_failed");
    const verifiedBytes = new Uint8Array(await stored.arrayBuffer());
    if (verifiedBytes.byteLength !== bytes.byteLength || createHash("sha256").update(verifiedBytes).digest("hex") !== originalHash || detectMediaMime(verifiedBytes) !== detected) {
      throw new HttpError(409, "The stored file did not match the upload.", "storage_integrity_failed");
    }

    const variants: Array<Record<string, unknown>> = [];
    let width: number | undefined, height: number | undefined;
    if (detected.startsWith("image/")) {
      const sharp = (await import("sharp")).default;
      const input = sharp(Buffer.from(verifiedBytes), { limitInputPixels: 50_000_000, failOn: "error" });
      const metadata = await input.metadata();
      if (!metadata.width || !metadata.height || metadata.width * metadata.height > 50_000_000) throw new HttpError(415, "This image has invalid or excessive dimensions.", "invalid_image_dimensions");
      width = metadata.width; height = metadata.height;
      const specs = [{ role: "thumbnail", width: 480 }, { role: "card", width: 960 }, { role: "gallery", width: 1920 }];
      for (const spec of specs) {
        const converted = await sharp(Buffer.from(verifiedBytes), { limitInputPixels: 50_000_000, failOn: "error" })
          .rotate().resize({ width: spec.width, height: spec.width, fit: "inside", withoutEnlargement: true })
          .webp({ quality: 82, effort: 4 }).toBuffer({ resolveWithObject: true });
        const path = `variants/${uploadSessionId}/${spec.role}.webp`;
        const { error } = await storage.from(uploadBucket).upload(path, converted.data, { contentType: "image/webp", upsert: false });
        if (error) throw new HttpError(503, "An image variant could not be processed.", "image_processing_failed");
        uploadedPaths.push(path);
        variants.push({ role: spec.role, bucket: uploadBucket, path, mimeType: "image/webp", width: converted.info.width, height: converted.info.height,
          byteSize: converted.data.byteLength, checksum: createHash("sha256").update(converted.data).digest("hex") });
      }
    } else if (detected === "video/mp4") {
      const path = `variants/${uploadSessionId}/gallery.mp4`;
      const { error } = await storage.from(uploadBucket).upload(path, verifiedBytes, { contentType: detected, upsert: false });
      if (error) throw new HttpError(503, "The video preview could not be prepared.", "video_processing_failed");
      uploadedPaths.push(path);
      variants.push({ role: "gallery", bucket: objectBucket, path, mimeType: detected, byteSize: verifiedBytes.byteLength,
        checksum: originalHash });
    } else if (detected === "application/pdf") {
      const publicDocument = ["floor_plan", "master_plan", "brochure"].includes(fields.category);
      const privateDocument = ["verification_document", "business_document", "supporting_document"].includes(fields.category);
      if (!publicDocument && !privateDocument) {
        throw new HttpError(415, "PDFs are supported for floor plans, master plans and brochures.", "invalid_document_category");
      }
      if (publicDocument) variants.push({ role: "gallery", bucket: objectBucket, path: authorization.path, mimeType: detected,
        byteSize: verifiedBytes.byteLength, checksum: originalHash });
    }

    const { data: assetId, error: completeError } = await serviceDatabase().rpc("admin_media_upload_complete", {
      session_key: uploadSessionId, actor: userData.user.id,
      verified: { mimeType: detected, byteSize: verifiedBytes.byteLength, checksum: originalHash, width: width ?? null, height: height ?? null, variants },
    });
    rpcError(completeError, "Upload finalization");
    revalidatePath("/admin/media");
    return Response.json({ id: assetId, status: "pending_review" }, { status: 201, headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (sessionId && objectBucket) {
      try {
        const service = serviceDatabase();
        if (uploadedPaths.length) await service.storage.from(objectBucket).remove(uploadedPaths);
        if (actorId) await service.rpc("admin_media_upload_failed", { session_key: sessionId, actor: actorId });
      } catch { /* Keep the original failure; expired upload sessions are not usable. */ }
    }
    return apiError(error);
  }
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
