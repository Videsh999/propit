import "server-only";

import { z } from "zod";
import { serverDatabase } from "@/lib/supabase/server";

const portalSchema = z.object({
  organizations: z.array(z.object({
    id: z.uuid(), name: z.string(), legal_name: z.string(), role: z.enum(["organization_owner","organization_administrator","project_manager","inventory_manager","sales_manager","sales_representative","document_manager","marketing_manager","read_only_analyst","representative"]),
  })),
  canCreateProject: z.boolean().optional(),
  projects: z.array(z.object({
    id: z.uuid(), name: z.string(), locality: z.string(), status: z.literal("approved"),
    units: z.number().nullish(), available: z.number().nullish(), stale: z.number().nullish(),
    pending_proposals: z.number().optional(), quality_issues: z.number().optional(),
  })).max(26),
  dashboard: z.object({
    developerName:z.string(), projects:z.object({total:z.number(),approved:z.number(),draft:z.number(),underReview:z.number()}),
    units:z.object({total:z.number(),available:z.number(),reserved:z.number(),sold:z.number(),unconfirmed:z.number(),stale:z.number()}),
    pendingSubmissions:z.number(),recentActivity:z.array(z.object({type:z.string(),status:z.string(),updatedAt:z.string()})),
    customerEnquiriesAvailable:z.boolean(),analyticsAvailable:z.boolean(),
  }).nullable().optional(),
});

export async function loadDeveloperPortal(organization: string | null, page: number) {
  try {
    const database = await serverDatabase();
    if (!database) return { state: "unavailable" } as const;

    const { data: user, error: authError } = await database.auth.getUser();
    if (authError && authError.name !== "AuthSessionMissingError" && authError.status !== 401 && authError.status !== 403) {
      return { state: "unavailable" } as const;
    }
    if (!user.user) return { state: "anonymous" } as const;

    const [{ data, error }, dashboardResponse] = await Promise.all([
      database.rpc("developer_portal", { organization, page_offset: page * 25 }),
      organization ? database.rpc("developer_dashboard", { org_id: organization }) : Promise.resolve({ data: null, error: null }),
    ]);
    if (error) return { state: error.code === "42501" ? "forbidden" : "unavailable" } as const;
    const portal = portalSchema.parse({ ...(data as object), dashboard: dashboardResponse.error ? null : dashboardResponse.data });
    if (!portal.organizations.length) return { state: "forbidden" } as const;
    return { state: "ready", ...portal } as const;
  } catch {
    return { state: "unavailable" } as const;
  }
}
