import "server-only";

import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { apiError, checkSameOrigin, HttpError } from "@/lib/api/http";
import { serviceDatabase } from "@/lib/supabase/admin";
import { serverDatabase } from "@/lib/supabase/server";
import { can, staffSession } from "@/lib/operations/server";
import { detectMediaMime, MEDIA_MAX_BYTES, safeOriginalFilename } from "@/lib/media/validation";

function uploadRpcError(error: {code?:string} | null, action:string) {
  if (!error) return;
  if (error.code==="42501") throw new HttpError(403,"This account cannot upload to the selected record.","forbidden");
  if (error.code==="53300") throw new HttpError(429,"Upload limit reached. Try again later.","upload_limit");
  if (["P0002","P0004","23503","22023"].includes(error.code ?? ""))
    throw new HttpError(409,"The target or file is no longer eligible for this upload.","upload_conflict");
  throw new HttpError(503,`${action} could not be completed.`,"upload_unavailable");
}

async function boundedMediaForm(request:Request, limit:number) {
  const length=request.headers.get("content-length");
  if (length && (!/^\d+$/.test(length) || Number(length)>limit)) throw new HttpError(413,"The upload exceeds the size limit.","file_too_large");
  const type=request.headers.get("content-type") ?? "";
  if (!type.startsWith("multipart/form-data;")) throw new HttpError(415,"Send a multipart upload.","unsupported_type");
  const reader=request.body?.getReader();
  if (!reader) throw new HttpError(400,"Choose a file to upload.","missing_file");
  const parts:Buffer[]=[];
  let count=0;
  try {
    while (true) {
      const {done,value}=await reader.read();
      if (done) break;
      count+=value.byteLength;
      if (count>limit) {
        await reader.cancel();
        throw new HttpError(413,"The upload exceeds the size limit.","file_too_large");
      }
      parts.push(Buffer.from(value));
    }
    return await new Response(Buffer.concat(parts),{headers:{"content-type":type}}).formData();
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400,"The multipart upload could not be read.","invalid_upload");
  }
}

const categories = ["property_photo", "project_photo", "developer_logo", "developer_cover", "architectural_render", "master_plan", "floor_plan", "brochure", "property_video", "construction_photo", "locality_photo", "verification_document", "business_document", "supporting_document"] as const;
const fieldsSchema = z.object({
  category: z.enum(categories), classification: z.enum(["photograph", "developer_render", "conceptual_illustration", "document", "video"]),
  targetType: z.enum(["property", "project", "developer"]).optional().or(z.literal("")), targetId: z.string().uuid().optional().or(z.literal("")),
  role: z.enum(["cover", "gallery", "floor_plan", "brochure", "logo", "construction", "other"]).default("gallery"),
  order: z.coerce.number().int().min(0).max(500).default(0), caption: z.string().max(240).default(""), altText: z.string().max(500).default(""),
  sourceReference: z.string().max(1000).default(""), usageRights: z.string().max(1000).default(""),
  replaceAssetId: z.uuid().optional().or(z.literal("")),
  expectedVersion:z.coerce.number().int().positive().optional(),
  expiryDate:z.iso.date().optional().or(z.literal("")),
  roomTag: z.string().max(80).default(""),
});

export async function processMediaUpload(request: Request, developer = false) {
  let sessionId: string | undefined;
  let objectBucket: string | undefined;
  let actorId: string | undefined;
  const uploadedPaths: string[] = [];
  try {
    checkSameOrigin(request);
    const staff = developer ? null : await staffSession();
    if (!developer && (staff?.state !== "staff" || !can(staff, "media.write"))) {
      throw new HttpError(403, "Media upload access is required.", "forbidden");
    }
    const database = developer ? await serverDatabase() : staff?.state === "staff" ? staff.database : null;
    if (!database) throw new HttpError(503,"Upload access is unavailable.","upload_unavailable");
    const {data:userData,error:userError}=await database.auth.getUser();
    if (userError || !userData.user) throw new HttpError(401,"Sign in again to upload media.","unauthenticated");
    actorId=userData.user.id;
    const fileLimit=developer ? 4_000_000 : MEDIA_MAX_BYTES;
    const form = await boundedMediaForm(request,fileLimit+64_000);
    const file = form.get("file");
    if (!(file instanceof File) || file.size < 1 || file.size > fileLimit) throw new HttpError(413, "The file exceeds the upload limit.", "file_too_large");
    const fields = fieldsSchema.parse(Object.fromEntries(["category", "classification", "targetType", "targetId", "role", "order", "caption", "altText", "sourceReference", "usageRights", "replaceAssetId", "expectedVersion", "expiryDate", "roomTag"].map(key => [key, form.get(key) ?? undefined])));
    const bytes = new Uint8Array(await file.arrayBuffer());
    const detected = detectMediaMime(bytes);
    if (!detected || detected !== file.type) throw new HttpError(415, "The file contents do not match a supported image, PDF or MP4 type.", "invalid_file_signature");
    const filename = safeOriginalFilename(file.name);
    const values = { ...fields, targetType: fields.targetType || null, targetId: fields.targetId || null, filename, mimeType: detected, size: bytes.byteLength };
    const orgId = developer ? z.uuid().parse(form.get("organization")) : null;
    const {data:authorization,error:startError}=developer
      ? await database.rpc("developer_media_upload_start",{org_id:orgId,fields:values})
      : await database.rpc("admin_media_upload_start",{fields:values});
    uploadRpcError(startError, "Upload authorization");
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
      session_key: uploadSessionId, actor: actorId,
      verified: { mimeType: detected, byteSize: verifiedBytes.byteLength, checksum: originalHash, width: width ?? null, height: height ?? null, variants },
    });
    uploadRpcError(completeError, "Upload finalization");
    if (!z.uuid().safeParse(assetId).success) throw new HttpError(503,"The upload could not be confirmed.","upload_unconfirmed");
    revalidatePath("/admin/media");
    if (developer) revalidatePath("/developer","layout");
    return Response.json({ id: assetId, status: "pending_review" }, { status: 201, headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (sessionId && objectBucket && actorId) {
      try {
        const service = serviceDatabase();
        const {data:cleanup}=await service.rpc("admin_media_claim_upload_cleanup",{session_key:sessionId,actor:actorId});
        if (cleanup===true && uploadedPaths.length) await service.storage.from(objectBucket).remove(uploadedPaths);
      } catch { /* Keep the original failure; expired upload sessions are not usable. */ }
    }
    return apiError(error);
  }
}
