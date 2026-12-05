"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { HttpError } from "@/lib/api/http";
import { requestBudget } from "@/lib/api/rate-limit";
import { accessSchema } from "@/lib/operations/schema";
import { serverDatabase } from "@/lib/supabase/server";

const credentialsSchema = z.object({
  email: z.string().trim().max(254).email(),
  password: z.string().min(1).max(1024),
});
const signInFailed = "Check your staff email and password and try again.";
const unavailable = "Staff sign-in is temporarily unavailable. Try again shortly.";

export async function signInStaff(_previous: string, formData: FormData): Promise<string> {
  const credentials = credentialsSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });
  if (!credentials.success) return signInFailed;

  try {
    await requestBudget({ headers: await headers() }, "staffSignIn");
  } catch (error) {
    return error instanceof HttpError && error.status === 429 ? error.message : unavailable;
  }

  const database = await serverDatabase();
  if (!database) return unavailable;

  const { data, error } = await database.auth.signInWithPassword(credentials.data);
  if (error || !data.session) return error?.status === 429 ? "Too many attempts. Try again shortly." : signInFailed;

  const capabilities = await database.rpc("admin_capabilities");
  const staff = accessSchema.safeParse(capabilities.data);
  if (capabilities.error || !staff.success || !staff.data) {
    await database.auth.signOut({ scope: "local" });
    return capabilities.error || !staff.success ? unavailable : signInFailed;
  }
  redirect("/admin");
}
