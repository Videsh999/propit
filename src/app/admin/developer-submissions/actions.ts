"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { can,staffSession } from "@/lib/operations/server";

export async function reviewDeveloperApplication(form:FormData){
  const session=await staffSession();
  if(session.state!=="staff"||!can(session,"catalog.review"))redirect("/admin/developer-submissions?error=forbidden");
  const id=String(form.get("id")??"");const revision=Number(form.get("revision"));
  const decision=String(form.get("decision")??"");const note=String(form.get("note")??"").trim();
  if(!id||!Number.isInteger(revision)||note.length<4||note.length>2000)redirect("/admin/developer-submissions?error=invalid");
  const {error}=await session.database.rpc("admin_developer_application_review",{app_id:id,expected_revision:revision,decision,note});
  if(error)redirect(`/admin/developer-submissions?error=${error.code==="P0004"?"stale":"review"}`);
  revalidatePath("/admin/developer-submissions");revalidatePath("/developer");
  redirect("/admin/developer-submissions?status=reviewed");
}

export async function reviewDeveloperSubmission(form:FormData){
  const session=await staffSession();
  if(session.state!=="staff"||!can(session,"catalog.review"))redirect("/admin/developer-submissions?error=forbidden");
  const id=String(form.get("id")??"");const revision=Number(form.get("revision"));
  const decision=String(form.get("decision")??"");const checksum=String(form.get("checksum")??"");const note=String(form.get("note")??"").trim();
  if(!id||!Number.isInteger(revision)||!checksum||note.length<4||note.length>2000)redirect("/admin/developer-submissions?error=invalid");
  const {error}=await session.database.rpc("admin_developer_submission_review",{submission_id:id,expected_revision:revision,decision,note,expected_checksum:checksum});
  if(error)redirect(`/admin/developer-submissions?error=${error.code==="P0004"?"stale":"review"}`);
  revalidatePath("/admin/developer-submissions");revalidatePath("/developer/submissions");
  redirect("/admin/developer-submissions?status=reviewed");
}
