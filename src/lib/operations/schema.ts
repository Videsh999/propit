import { z } from "zod";

export const permissions = ["listings.read", "listings.review", "sources.read", "audit.read",
  "catalog.read", "catalog.write", "catalog.review", "catalog.publish",
  "media.read", "media.write", "media.review", "media.publish", "documents.read",
  "imports.read", "imports.write", "imports.approve", "imports.process", "sources.write", "quality.read", "quality.resolve"] as const;
export const roles = ["operations_administrator", "property_manager", "data_analyst",
  "verification_officer", "super_administrator"] as const;
export const accessSchema = z.object({
  role: z.enum(roles),
  requiresMfa: z.boolean(),
  permissions: z.array(z.enum(permissions)),
}).nullable();

export type StaffAccess = NonNullable<z.infer<typeof accessSchema>>;
export type Permission = typeof permissions[number];

export const statuses = ["pending", "approved", "rejected"] as const;
export const statusSchema = z.enum(statuses);
export type ListingStatus = z.infer<typeof statusSchema>;

export const reasonLabels = {
  intake_complete: "Intake requirements met",
  duplicate: "Duplicate submission",
  incomplete: "Required information missing",
  inconsistent: "Submitted information is inconsistent",
} as const;
const reasonSchema = z.enum(["intake_complete", "duplicate", "incomplete", "inconsistent"]);
export const reviewSchema = z.object({
  id: z.uuid(),
  decision: z.enum(["approved", "rejected"]),
  reason: reasonSchema,
}).refine(({ decision, reason }) => (decision === "approved") === (reason === "intake_complete"), {
  message: "Choose a reason that matches the decision.",
});
export type ReviewInput = z.infer<typeof reviewSchema>;

export const cursorSchema = z.object({
  beforeAt: z.iso.datetime({ offset: true }),
  beforeId: z.uuid(),
});
export type Cursor = z.infer<typeof cursorSchema>;

const pageItem = z.object({ id: z.uuid(), created_at: z.iso.datetime({ offset: true }) });
export const queueSchema = z.object({
  items: z.array(pageItem.extend({
    status: statusSchema,
    title: z.string().nullable(),
    locality: z.string().nullable(),
    listing_type: z.string().nullable(),
    property_type: z.string().nullable(),
    area_sqft: z.string().nullable(),
    asking_price: z.string().nullable(),
  })).max(26),
  totals: z.object({ pending: z.number().int().nonnegative(), approved: z.number().int().nonnegative(), rejected: z.number().int().nonnegative() }),
});
export const auditSchema = z.object({
  items: z.array(pageItem.extend({
    actor_id: z.uuid(),
    listing_id: z.uuid(),
    from_status: z.literal("pending"),
    to_status: z.enum(["approved", "rejected"]),
    reason: reasonSchema,
  })).max(26),
});
export const sourceSchema = z.object({
  source: z.string(),
  recordedAt: z.iso.datetime({ offset: true }),
  listings: z.number().int().nonnegative().nullable(),
  projects: z.number().int().nonnegative().nullable(),
  developers: z.number().int().nonnegative().nullable(),
}).nullable();

export const views = [
  { key: "listings", name: "Listing review", permission: "listings.read" },
  { key: "sources", name: "Published source", permission: "sources.read" },
  { key: "audit", name: "Review history", permission: "audit.read" },
] as const;
export type WorkspaceView = typeof views[number]["key"];
