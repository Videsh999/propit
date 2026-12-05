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

export async function executeDeveloperProposal(form: FormData) {
  const session = await staffSession();
  const operation = form.get("operation");
  const path = "/admin/developer-submissions";
  if (operation !== "apply" && operation !== "publish") redirect(path + "?error=invalid");
  if (session.state !== "staff" || !can(session, operation === "apply" ? "catalog.write" : "catalog.publish")) {
    redirect(path + "?error=forbidden");
  }
  const id = String(form.get("id") ?? "");
  const revision = Number(form.get("revision"));
  const checksum = String(form.get("checksum") ?? "");
  if (!id || !Number.isInteger(revision) || !/^[a-f0-9]{32}$/.test(checksum) || form.get("confirm") !== "on") {
    redirect(path + "?error=invalid");
  }
  const { data, error } = await session.database.rpc("admin_execute_developer_proposal", {
    submission_key: id, expected_revision: revision, expected_checksum: checksum, operation,
  });
  if (error || !data) redirect(path + "?error=" + (error?.code === "P0004" ? "stale" : "execution"));
  revalidatePath(path);
  revalidatePath("/developer", "layout");
  if (data.status === "published") revalidatePath("/", "layout");
  redirect(path + "?status=" + encodeURIComponent(data.status) + "#proposal-" + encodeURIComponent(id));
}
