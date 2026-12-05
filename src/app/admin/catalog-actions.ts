"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { can, staffSession } from "@/lib/operations/server";
import { parseCatalogForm } from "@/lib/operations/catalog-schema";
import { parseInventoryForm } from "@/lib/operations/inventory-schema";
import { writeCatalog, writeInventory } from "@/lib/operations/catalog-server";

export type CatalogState = { message: string };

export async function saveCatalog(_previous: CatalogState, form: FormData): Promise<CatalogState> {
  let input;
  try {
    input = parseCatalogForm(form);
  } catch {
    return { message: "Check the required fields and use an HTTPS website address if supplied." };
  }

  if (input.operation==="archive" && form.get("confirm")!=="on") return {message:"Confirm archival first."};
  const result = await writeCatalog(input).catch(() => ({ error: "unavailable" }));
  if ("error" in result) {
    switch (result.error) {
      case "42501": return { message: "This action requires staff permission and MFA. A separate staff member must review submissions." };
      case "23505": return { message: "That name is already in use for this developer or project." };
      case "23503": return { message: "Check the linked developer and any approved projects before retrying." };
      case "P0002":
      case "P0004": return { message: "Record status or revision changed. Reload and check the current record." };
      default: return { message: "The change could not be confirmed. Reload the record before retrying." };
    }
  }

  revalidatePath("/admin");
  if (input.operation==="archive") revalidatePath("/","layout");
  redirect(`/admin?view=${input.kind}s&id=${result.id}`);
}

export async function saveInventory(_previous: CatalogState, form: FormData): Promise<CatalogState> {
  let input;
  try {
    input = parseInventoryForm(form);
  } catch {
    return { message: "Check the required fields and numeric ranges." };
  }

  const error = await writeInventory(input).catch(() => "unavailable");
  switch (error) {
    case null:
      revalidatePath("/admin");
      return { message: "Inventory saved." };
    case "42501": return { message: "Verify your permission to edit this project’s inventory." };
    case "23505": return { message: "A record already uses that identifier in this project." };
    case "23503":
    case "P0002":
    case "P0004": return { message: "The project, tower, floor or unit changed. Reload before retrying." };
    case "22023": return { message: "Check that the observation date is today or earlier." };
    default: return { message: "The save could not be confirmed. Reload before retrying." };
  }
}

export async function publishProject(form: FormData) {
  const id=z.uuid().safeParse(form.get("id")).data;
  const revision=z.coerce.number().int().positive().safeParse(form.get("revision")).data;
  const session=await staffSession();
  const path=id ? `/admin?view=projects&id=${id}` : "/admin?view=projects";
  if (!id || !revision || form.get("confirm")!=="on" || session.state!=="staff" || !can(session,"catalog.publish"))
    redirect(path + "&publication=error");
  const {data,error}=await session.database.rpc("admin_project_publication",{project_key:id,expected_revision:revision});
  if (error || data?.status!=="published") redirect(path + "&publication=" + (data?.status==="blocked" ? "blocked" : "error"));
  revalidatePath("/","layout");
  redirect(path + "&publication=published");
}
