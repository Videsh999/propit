import "server-only";

import { serverDatabase } from "@/lib/supabase/server";
import {
  accessSchema, auditSchema, queueSchema, sourceSchema, views,
  type Cursor, type ListingStatus, type Permission, type ReviewInput, type StaffAccess, type WorkspaceView,
} from "./schema";

type Database = NonNullable<Awaited<ReturnType<typeof serverDatabase>>>;
export type Authorized = { state: "staff"; database: Database; staff: StaffAccess };
type StaffSession = Authorized | { state: "unconfigured" | "anonymous" | "forbidden" | "unavailable" };

export async function staffSession(): Promise<StaffSession> {
  try {
    const database = await serverDatabase();
    if (!database) return { state: "unconfigured" };
    const { data, error } = await database.auth.getUser();
    if (error) {
      if (error.name === "AuthSessionMissingError" || error.status === 401 || error.status === 403) {
        return { state: "anonymous" };
      }
      return { state: "unavailable" };
    }
    if (!data.user) return { state: "anonymous" };

    const response = await database.rpc("admin_capabilities");
    if (response.error) return { state: "unavailable" };

    const staff = accessSchema.parse(response.data);
    if (!staff) return { state: "forbidden" };
    return { state: "staff", database, staff };
  } catch {
    return { state: "unavailable" };
  }
}

export function can(session: Authorized, permission: Permission) {
  return !session.staff.requiresMfa && session.staff.permissions.includes(permission);
}

export async function readWorkspace(session: Authorized, view: WorkspaceView, status: ListingStatus, cursor?: Cursor) {
  const definition = views.find(candidate => candidate.key === view);
  if (!definition || !can(session, definition.permission)) throw new Error("Staff permission required");

  const { data, error } = await session.database.rpc("admin_read_workspace", {
    workspace_view: view,
    queue_status: status,
    before_at: cursor?.beforeAt ?? null,
    before_id: cursor?.beforeId ?? null,
  });
  if (error) throw new Error("Workspace data unavailable");

  switch (view) {
    case "listings": return { view, data: queueSchema.parse(data) } as const;
    case "sources": return { view, data: sourceSchema.parse(data) } as const;
    case "audit": return { view, data: auditSchema.parse(data) } as const;
  }
}

export async function reviewListing(input: ReviewInput) {
  const session = await staffSession();
  if (session.state !== "staff" || !can(session, "listings.review")) return "forbidden";

  const { error } = await session.database.rpc("admin_review_listing", {
    submission_id: input.id,
    decision: input.decision,
    reason_code: input.reason,
  });
  if (!error) return "saved";
  if (error.code === "P0004" || error.code === "P0002") return "outdated";
  if (error.code === "42501") return "forbidden";
  return "unavailable";
}
