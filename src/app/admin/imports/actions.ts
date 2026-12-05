"use server";

import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { can, staffSession } from "@/lib/operations/server";
import { CsvParseError, parseCsv } from "@/lib/imports/csv";
import { importTypes, mappingIssues, transformRows, type ImportType } from "@/lib/imports/engine";

type ActionResult = { ok: true; [key: string]: unknown } | { ok: false; message: string };
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

function safeMapping(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Choose a valid field mapping.");
  return Object.fromEntries(Object.entries(value).filter(([key, entry]) => typeof key === "string" && typeof entry === "string"));
}

export async function createImportDraft(form: FormData): Promise<ActionResult> {
  const session = await staffSession();
  if (session.state !== "staff" || !can(session, "imports.write")) return { ok: false, message: "Sign in with an active staff account that has import access and MFA." };
  const type = form.get("type");
  const sourceId = form.get("sourceId");
  const delimiter = form.get("delimiter");
  const file = form.get("file");
  if (!importTypes.includes(type as ImportType) || typeof sourceId !== "string" || typeof file === "string" || !(file instanceof File)) return { ok: false, message: "Select an import type, source, and CSV file." };
  if (!file.name.toLowerCase().endsWith(".csv") || file.size < 1 || file.size > 10 * 1024 * 1024) return { ok: false, message: "Upload a CSV file no larger than 10 MB." };
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const table = parseCsv(content, { delimiter: typeof delimiter === "string" ? delimiter : ",", maxRows: 5_000, maxBytes: 10 * 1024 * 1024 });
    const { data, error } = await session.database.rpc("admin_import_create", {
      fields: { type, sourceId, filename: file.name.slice(0, 255), checksum: createHash("sha256").update(bytes).digest("hex"), fileBytes: bytes.byteLength, headers: table.headers },
      raw_rows: table.rows,
    });
    if (error || typeof data !== "string") return { ok: false, message: "The import could not be saved. Check the file size and source selection." };
    return { ok: true, jobId: data, type, headers: table.headers, rows: table.rows.slice(0, 5) };
  } catch (error) {
    return { ok: false, message: error instanceof CsvParseError ? error.message : "The file is not valid UTF-8 CSV or could not be saved." };
  }
}

export async function validateImport(jobId: string, revision: number, mappingValue: unknown, dateFormat: "ISO" | "DMY" | "MDY"): Promise<ActionResult> {
  const session = await staffSession();
  if (session.state !== "staff" || !can(session, "imports.write")) return { ok: false, message: "Active staff permission and MFA are required." };
  try {
    const mapping = safeMapping(mappingValue);
    const { data, error } = await session.database.rpc("admin_import_source_rows", { job_key: jobId });
    if (error || !data || typeof data !== "object") return { ok: false, message: "The saved import is unavailable. Reload the workspace." };
    const value = data as { type?: ImportType; headers?: string[]; rows?: Record<string, string>[] };
    if (!value.type || !value.headers || !value.rows) return { ok: false, message: "The saved import is incomplete." };
    const mappingErrors = mappingIssues(value.type, value.headers, mapping);
    if (mappingErrors.length) return { ok: false, message: mappingErrors.join(" ") };
    const rows = transformRows(value.type, value.rows, mapping, { dateFormat });
    const validationChecksum = digest({ type: value.type, mapping, dateFormat, rows });
    const response = await session.database.rpc("admin_import_validate", {
      job_key: jobId, mapping_fields: { ...mapping, dateFormat }, transformed: rows, validation_hash: validationChecksum, expected_revision: revision,
    });
    if (response.error || typeof response.data !== "number") return { ok: false, message: response.error?.code === "P0004" ? "This import changed. Reload its current version before validating again." : "The validated preview could not be saved." };
    revalidatePath("/admin/imports");
    return { ok: true, revision: response.data, status: rows.some(row => row.issues.some(issue => issue.severity === "error")) ? "validation_failed" : "awaiting_approval",
      total: rows.length, valid: rows.filter(row => !row.issues.some(issue => issue.severity === "error")).length,
      invalid: rows.filter(row => row.issues.some(issue => issue.severity === "error")).length, rows: rows.slice(0, 250) };
  } catch {
    return { ok: false, message: "The mapping or date format is invalid." };
  }
}

export async function approveImport(jobId: string, revision: number): Promise<ActionResult> {
  const session = await staffSession();
  if (session.state !== "staff" || !can(session, "imports.approve")) return { ok: false, message: "Import approval permission and MFA are required." };
  const { data, error } = await session.database.rpc("admin_import_approve", { job_key: jobId, expected_revision: revision });
  if (error || typeof data !== "number") return { ok: false, message: error?.code === "42501" ? "A different authorized staff member must approve this import." : "The import changed or is no longer awaiting approval." };
  revalidatePath("/admin/imports");
  return { ok: true, revision: data, status: "approved" };
}

export async function processImportBatch(jobId: string, revision: number): Promise<ActionResult> {
  const session = await staffSession();
  if (session.state !== "staff" || !can(session, "imports.process") || !can(session, "catalog.write")) return { ok: false, message: "Inventory write permission, import processing permission, and MFA are required." };
  const { data, error } = await session.database.rpc("admin_import_process_batch", { job_key: jobId, expected_revision: revision, batch_limit: 100 });
  if (error || !data || typeof data !== "object") return { ok: false, message: "The import batch could not be confirmed. Reload the job before retrying." };
  revalidatePath("/admin/imports"); revalidatePath("/admin");
  return { ok: true, ...(data as Record<string, unknown>) };
}

export async function cancelImport(jobId: string, revision: number): Promise<ActionResult> {
  const session = await staffSession();
  if (session.state !== "staff" || !can(session, "imports.write")) return { ok: false, message: "Import cancellation permission and MFA are required." };
  const { data, error } = await session.database.rpc("admin_import_cancel", { job_key: jobId, expected_revision: revision });
  if (error || typeof data !== "string") return { ok: false, message: error?.code === "P0004" ? "This import changed or can no longer be cancelled. Reload its current status." : "The import could not be cancelled." };
  revalidatePath("/admin/imports");
  return { ok: true, status: data };
}

export async function retryFailedImportRows(jobId: string, revision: number): Promise<ActionResult> {
  const session = await staffSession();
  if (session.state !== "staff" || !can(session, "imports.process") || !can(session, "catalog.write")) return { ok: false, message: "Import processing permission and MFA are required." };
  const { data, error } = await session.database.rpc("admin_import_retry_failed", { job_key: jobId, expected_revision: revision });
  if (error || typeof data !== "number") return { ok: false, message: "No eligible failed rows could be queued. Reload the job and review its errors." };
  revalidatePath("/admin/imports");
  return { ok: true, revision: data };
}

export async function createDataSource(form: FormData): Promise<ActionResult> {
  const session = await staffSession();
  if (session.state !== "staff" || !can(session, "sources.write")) return { ok: false, message: "Data source management permission and MFA are required." };
  const fields = Object.fromEntries(form.entries());
  const name = String(fields.name ?? "").trim(); const authorizedUsage = String(fields.authorizedUsage ?? "").trim();
  if (name.length < 2 || name.length > 160 || authorizedUsage.length < 4 || authorizedUsage.length > 1000) return { ok: false, message: "Enter a source name and describe its authorized usage." };
  const { error } = await session.database.rpc("admin_data_source_write", { fields: {
    operation: "create", name, type: fields.type, organization: String(fields.organization ?? "").trim(),
    authorizedUsage, url: String(fields.url ?? "").trim(), reliability: fields.reliability, frequency: fields.frequency,
    limitations: String(fields.limitations ?? "").trim(),
  } });
  if (error) return { ok: false, message: error.code === "23505" ? "A source with that name already exists." : "The source could not be saved. Check its fields and HTTPS URL." };
  revalidatePath("/admin/data-sources"); revalidatePath("/admin/imports");
  return { ok: true };
}

export async function updateDataSourceStatus(id: string, active: boolean): Promise<ActionResult> {
  const session = await staffSession();
  if (session.state !== "staff" || !can(session, "sources.write")) return { ok: false, message: "Data source management permission and MFA are required." };
  const { error } = await session.database.rpc("admin_data_source_write", { fields: { operation: "set_active", id, active } });
  if (error) return { ok: false, message: "The source status could not be changed." };
  revalidatePath("/admin/data-sources"); revalidatePath("/admin/imports");
  return { ok: true };
}

export async function scanDataQuality(): Promise<ActionResult> {
  const session = await staffSession();
  if (session.state !== "staff" || !can(session, "quality.resolve")) return { ok: false, message: "Quality scan permission and MFA are required." };
  const { data, error } = await session.database.rpc("admin_data_quality_scan");
  if (error) return { ok: false, message: "The database quality scan failed." };
  revalidatePath("/admin/data-quality");
  return { ok: true, checked: data };
}

export async function updateQualityIssue(key: string, status: string, notes: string): Promise<ActionResult> {
  const session = await staffSession();
  if (session.state !== "staff" || !can(session, "quality.resolve")) return { ok: false, message: "Quality issue resolution permission and MFA are required." };
  const { error } = await session.database.rpc("admin_data_quality_resolve", { issue_key_arg: key, status_arg: status, notes_arg: notes, assignee: null });
  if (error) return { ok: false, message: "Add a resolution note and choose a supported issue status." };
  revalidatePath("/admin/data-quality");
  return { ok: true };
}
