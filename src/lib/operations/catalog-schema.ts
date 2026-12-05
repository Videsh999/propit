import { z } from "zod";
import { projectPublicDetailsFromForm, publicDetailsSchema } from "./project-public-details";

export const catalogKinds = ["developer", "project"] as const;
export const catalogKindSchema = z.enum(catalogKinds);
export type CatalogKind = z.infer<typeof catalogKindSchema>;
const states = ["draft", "submitted", "under_review", "approved", "changes_requested", "rejected", "archived"] as const;

const recordSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  status: z.enum(states),
  description: z.string(),
  revision: z.number().int().positive(),
  updated_at: z.iso.datetime({ offset: true }),
  legal_name: z.string().optional(),
  website: z.string().nullable().optional(),
  developer_id: z.uuid().optional(),
  developer_name: z.string().optional(),
  locality: z.string().optional(),
  public_details: publicDetailsSchema.optional(),
  regulatory_reference: z.string().nullable().optional(),
});
export type CatalogRecord = z.infer<typeof recordSchema>;

export const catalogSchema = z.object({
  records: z.array(recordSchema).max(26),
  history: z.array(z.object({
    id: z.number().int().positive(),
    action: z.string(),
    previous_status: z.enum(states).nullable(),
    status: z.enum(states),
    created_at: z.iso.datetime({ offset: true }),
  })).max(25),
});
export const catalogStatusLabels: Record<CatalogRecord["status"], string> = {
  draft: "Draft", submitted: "Submitted", under_review: "Under review", approved: "Approved", changes_requested: "Changes requested",
  rejected: "Rejected", archived: "Archived",
};

export const catalogOperations = ["create", "edit", "submit", "review", "approve", "request_changes", "reject", "archive", "restore"] as const;
export type CatalogOperation = typeof catalogOperations[number];
export const catalogOperationLabels: Record<CatalogOperation, string> = {
  create: "Create draft", edit: "Save draft", submit: "Submit for review", review:"Start review", approve: "Approve",
  request_changes: "Request changes", reject: "Reject", archive: "Archive", restore: "Restore as draft",
};
export const reviewOperations: CatalogOperation[] = ["review", "approve", "request_changes", "reject", "archive", "restore"];
export const statusActions: Record<CatalogRecord["status"], CatalogOperation[]> = {
  draft: ["edit", "submit", "archive"],
  submitted: ["approve", "request_changes", "reject"],
  under_review: ["approve", "request_changes", "reject"],
  approved: ["edit", "archive"],
  changes_requested: ["edit", "submit", "archive"],
  rejected: ["archive"],
  archived: ["restore"],
};

const name = z.string().trim().min(2).max(160);
const fields = z.object({ name, description: z.string().trim().max(2000) });
const developerFields = fields.extend({
  legalName: z.string().trim().min(2).max(240),
  website: z.union([z.literal(""), z.url({protocol: /^https$/}).max(500)]),
});
const projectFields = fields.extend({
  developerId: z.uuid(),
  locality: name,
  regulatoryReference: z.string().trim().max(120),
});

export function parseCatalogForm(form: FormData) {
  const kind = catalogKindSchema.parse(form.get("kind"));
  const operation = z.enum(catalogOperations).parse(form.get("operation"));
  const isNew = operation === "create";
  const id = isNew ? null : z.uuid().parse(form.get("id"));
  const revision = isNew ? null : z.coerce.number().int().positive().parse(form.get("revision"));
  const parser = kind === "developer" ? developerFields : projectFields;
  const base = isNew || operation === "edit" ? parser.parse(Object.fromEntries(form)) : null;
  const publicDetails = base && kind === "project" ? projectPublicDetailsFromForm(form) : undefined;
  const values = base && publicDetails ? {...base,publicDetails} : base;
  return { kind, operation, id, revision, values };
}
