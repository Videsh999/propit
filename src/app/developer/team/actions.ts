"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { isDemoDeployment } from "@/lib/deployment";
import { serverDatabase } from "@/lib/supabase/server";

export type TeamResult = { message: string; token?: string };
export type InviteResult = {
  status: string;
  organization?: string;
  organizationId?: string;
  role?: string;
  projects?: string[] | null;
  expiresAt?: string;
};

async function authenticatedDatabase() {
  if (isDemoDeployment()) return null;
  const database = await serverDatabase();
  if (!database) return null;
  const { data, error } = await database.auth.getUser();
  return error || !data.user ? null : database;
}

export async function changeTeam(_: TeamResult, form: FormData): Promise<TeamResult> {
  const database = await authenticatedDatabase();
  if (!database) return { message: "Sign in to manage your team." };

  const input = z.object({
    organization: z.uuid(),
    operation: z.enum(["invite", "rotate", "revoke_invitation", "update", "suspend", "restore", "revoke"]),
    target: z.uuid().optional(),
    role: z.string().max(80).optional(),
    revision: z.coerce.number().int().positive().optional(),
    email: z.string().trim().max(254).optional(),
    hours: z.coerce.number().int().min(1).max(168).default(72),
  }).safeParse(Object.fromEntries(form));
  const projects = z.array(z.uuid()).max(200).safeParse(form.getAll("project"));
  if (!input.success || !projects.success) return { message: "Check the team form and try again." };
  const { organization, operation, target, role, revision, email, hours } = input.data;
  const scope = form.get("scope") === "assigned" ? projects.data : null;
  if (operation !== "invite" && (!target || form.get("confirm") !== "on")) {
    return { message: "Confirm the access change before saving." };
  }

  if (operation === "invite" || operation === "rotate") {
    const { data, error } = await database.rpc("team_invite", {
      org_id: organization, email_address: email ?? null, member_role: role ?? null,
      projects: scope, valid_hours: hours, replace_id: target ?? null,
    });
    const token = z.string().regex(/^[a-f0-9]{64}$/).safeParse(data?.token).data;
    if (error || !token) {
      const message = error?.code === "23505" ? "This email already has a membership or a pending invitation."
        : error?.code === "P0004" ? "Invitation limit reached. Try again in an hour."
        : "The invitation could not be created. Check your access and the invitation details.";
      return { message };
    }
    revalidatePath("/developer/team");
    return { message: "Invitation created. Email delivery is unavailable. Share this link privately.", token };
  }

  const { error } = await database.rpc("team_change", {
    org_id: organization, target, operation, member_role: role ?? null,
    projects: scope, expected_revision: revision ?? null,
  });
  if (error) return { message: "The change could not be saved. Refresh to confirm your access and the current membership status." };
  revalidatePath("/developer/team");
  return { message: "Change saved." };
}

export async function respondToInvitation(token: string, operation: string): Promise<InviteResult> {
  const database = await authenticatedDatabase();
  if (!database) return { status: "signed_out" };
  if (!/^[a-f0-9]{64}$/.test(token) || !["inspect", "accept", "decline"].includes(operation)) {
    return { status: "unavailable" };
  }
  const { data, error } = await database.rpc("team_invitation", { secret: token, operation });
  return error || !data ? { status: "unavailable" } : data as InviteResult;
}
