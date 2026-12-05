import "server-only";

import { z } from "zod";
import { serverDatabase } from "@/lib/supabase/server";

const portalSchema = z.object({
  organizations: z.array(z.object({
    id: z.uuid(), name: z.string(), legal_name: z.string(), role: z.enum(["representative", "organization_administrator"]),
  })),
  projects: z.array(z.object({ id: z.uuid(), name: z.string(), locality: z.string(), status: z.literal("approved") })).max(26),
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

    const { data, error } = await database.rpc("developer_portal", { organization, page_offset: page * 25 });
    if (error) return { state: error.code === "42501" ? "forbidden" : "unavailable" } as const;
    const portal = portalSchema.parse(data);
    if (!portal.organizations.length) return { state: "forbidden" } as const;
    return { state: "ready", ...portal } as const;
  } catch {
    return { state: "unavailable" } as const;
  }
}
