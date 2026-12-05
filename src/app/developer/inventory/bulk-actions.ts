"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { serverDatabase } from "@/lib/supabase/server";
import { availabilityOptions } from "@/lib/operations/inventory-schema";

const requestSchema = z.object({
  unitIds: z.array(z.uuid()).min(1).max(200),
  mode: z.enum(["availability", "fixed", "per_sqft", "percent", "adjustment", "metadata"]),
  availability: z.enum(availabilityOptions).optional(),
  configuration: z.string().trim().max(100).optional(),
  value: z.number().finite().optional(),
  measurementBasis: z.enum(["carpet", "built_up", "super_built_up", "saleable", "plot"]).optional(),
  source: z.string().trim().min(2).max(240),
  observedOn: z.iso.date(),
  previewChecksum: z.string().regex(/^[a-f0-9]{32}$/).optional(),
});

export type BulkRequest = z.input<typeof requestSchema>;
export type BulkPreview = {
  checksum: string; selected: number;
  errors: { unitId: string; reason: string }[];
  rows: { unitId: string; current: {unitNumber: string; askingPrice: number | null; availability: string | null};
    askingPrice?: number; availability?: string | null; changes?: Record<string,string|number> }[];
};

export async function processBulkInventory(organization: string, project: string, request: BulkRequest): Promise<{
  message: string; preview?: BulkPreview; submitted?: boolean;
}> {
  const parsed = requestSchema.safeParse(request);
  if (!z.uuid().safeParse(organization).success || !z.uuid().safeParse(project).success || !parsed.success) {
    return { message: "Select units and enter a valid date, source and adjustment." };
  }
  const database = await serverDatabase();
  if (!database || !(await database.auth.getUser()).data.user) return { message: "Sign in to update inventory." };
  if (parsed.data.previewChecksum) {
    const { error } = await database.rpc("developer_submission_write", {
      org_id: organization, submission_id: null, expected_revision: 0, kind: "bulk_inventory",
      payload: { ...parsed.data, projectId: project }, operation: "submit",
    });
    if (error) return { message: "The preview is out of date or the units are no longer eligible. Refresh the preview before submitting." };
    revalidatePath("/developer/inventory");
    revalidatePath("/developer/submissions");
    return { message: "The batch was submitted for independent staff review.", submitted: true };
  }
  const { data, error } = await database.rpc("developer_bulk_inventory_preview", {
    org_id: organization, project_key: project, request: parsed.data,
  });
  if (error || !data) return { message: "The preview could not be prepared. Check your access, adjustment and source details." };
  return { message: "", preview: data as BulkPreview };
}

export async function selectFilteredUnits(organization: string, project: string, filters: Record<string,string>) {
  if (!z.uuid().safeParse(organization).success || !z.uuid().safeParse(project).success) return null;
  const parsed = z.record(z.string().max(40),z.string().max(100)).safeParse(filters);
  if (!parsed.success || Object.keys(parsed.data).length > 15) return null;
  const database = await serverDatabase();
  if (!database || !(await database.auth.getUser()).data.user) return null;
  const { data, error } = await database.rpc("developer_inventory", {
    org_id: organization, project_key: project, filters: { ...parsed.data, selection: "bulk", offset: 0 },
  });
  if (error || !data || !(data.canMetadata || data.canPrice || data.canAvailability)) return null;
  return z.array(z.object({id:z.uuid(),unit_number:z.string(),configuration:z.string()})).max(201).safeParse(data.units).data ?? null;
}
