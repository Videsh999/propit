"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { parsePropertyForm } from "@/lib/operations/property-schema";
import { can, staffSession } from "@/lib/operations/server";

export async function saveProperty(_state: { message: string }, form: FormData) {
  let input;
  try { input = parsePropertyForm(form); }
  catch { return { message: "Check the required fields, date, coordinates and amounts." }; }
  const session = await staffSession();
  const operation = input.operation;
  const writing = operation === "create" || operation === "edit" || operation === "submit";
  if (session.state !== "staff" || !can(session, writing ? "catalog.write" : "catalog.review")
    || (operation === "publish" && !can(session,"catalog.publish"))) return {message:"Staff permission and MFA are required."};

  const {data,error} = await session.database.rpc("admin_property_write",input);
  if (error || typeof data!=="string") {
    if (error?.code==="42501") return {message:"This action requires additional permissions or a separate reviewer."};
    if (error?.code==="P0004") return {message:"The record changed. Reload to see its current status."};
    if (error?.code==="23503") return {message:"Choose an approved developer project and a unit from that project."};
    if (error?.code==="P0002" || error?.code==="P0003")
      return {message:"Publication requires a current catalogue and exactly one matching public developer and project."};
    return {message:"The change could not be saved. Verify the fields and try again."};
  }
  revalidatePath("/admin/properties");
  if (operation==="publish" || operation==="archive") revalidatePath("/","layout");
  redirect("/admin/properties?id="+data);
}
