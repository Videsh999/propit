"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { serverDatabase } from "@/lib/supabase/server";

const applicationSchema = z.object({
  legalName:z.string().trim().min(2).max(240), brandName:z.string().trim().min(2).max(160),
  website:z.union([z.literal(""),z.url().refine(value=>value.startsWith("https://"))]).default(""),
  registeredOffice:z.string().trim().min(4).max(500), operatingCities:z.array(z.string().trim().min(2).max(80)).min(1).max(30),
  establishedYear:z.number().int().min(1800).max(new Date().getFullYear()).nullable(), description:z.string().max(2000),
  representativeName:z.string().trim().min(2).max(160), businessEmail:z.email(), phone:z.string().trim().min(7).max(30),
  designation:z.string().trim().min(2).max(120), authorityConfirmed:z.boolean(), registrationReference:z.string().max(200),
  regulatoryReference:z.string().max(200), supportingDocumentReference:z.string().max(500),
});

export async function saveDeveloperApplication(form: FormData) {
  const database=await serverDatabase();
  if(!database) redirect("/developer/onboarding?error=unavailable");
  const {data:{user},error:authError}=await database.auth.getUser();
  if(authError||!user) redirect("/login?next=%2Fdeveloper%2Fonboarding");
  const cityValues=String(form.get("operatingCities")??"").split(",").map(value=>value.trim()).filter(Boolean);
  const parsed=applicationSchema.safeParse({
    legalName:form.get("legalName"),brandName:form.get("brandName"),website:form.get("website")??"",
    registeredOffice:form.get("registeredOffice"),operatingCities:cityValues,
    establishedYear:String(form.get("establishedYear")??"").trim()?Number(form.get("establishedYear")):null,
    description:form.get("description")??"",representativeName:form.get("representativeName"),
    businessEmail:form.get("businessEmail"),phone:form.get("phone"),designation:form.get("designation"),
    authorityConfirmed:form.get("authorityConfirmed")==="on",registrationReference:form.get("registrationReference")??"",
    regulatoryReference:form.get("regulatoryReference")??"",supportingDocumentReference:form.get("supportingDocumentReference")??"",
  });
  if(!parsed.success||!parsed.data.authorityConfirmed) redirect("/developer/onboarding?error=details");
  const appId=String(form.get("applicationId")??"").trim()||null;
  const revision=Number(form.get("revision")??0);
  const submit=form.get("intent")==="submit";
  const {error}=await database.rpc("developer_application_save",{
    app_id:appId,expected_revision:revision,fields:parsed.data,submit,
  });
  if(error) redirect(`/developer/onboarding?error=${error.code==="P0004"?"stale":"save"}`);
  revalidatePath("/developer");revalidatePath("/developer/onboarding");
  redirect(`/developer/onboarding?status=${submit?"submitted":"saved"}`);
}

const submissionKinds=["company_profile","project","project_revision","unit","inventory_revision","price_observation","availability_observation","property_draft","media","document","import"] as const;
const payloadSchema=z.record(z.string(),z.unknown()).refine(value=>Object.keys(value).length<=80);
export async function submitDeveloperChange(form: FormData) {
  const database=await serverDatabase();
  if(!database) redirect("/developer/submissions?error=unavailable");
  const {data:{user},error:authError}=await database.auth.getUser();
  if(authError||!user) redirect("/login?next=%2Fdeveloper%2Fsubmissions");
  const organization=String(form.get("organization")??"");
  const kind=String(form.get("kind")??"");
  const raw=String(form.get("payload")??"");
  if(raw.length>20000||!submissionKinds.includes(kind as typeof submissionKinds[number])) redirect("/developer/submissions?error=invalid");
  let payload:unknown;
  try { payload=JSON.parse(raw); } catch { redirect("/developer/submissions?error=invalid"); }
  const parsed=payloadSchema.safeParse(payload);
  if(!parsed.success) redirect("/developer/submissions?error=invalid");
  if(kind==="project"||kind==="project_revision") {
    const required=z.object({name:z.string().trim().min(2).max(160),locality:z.string().trim().min(2).max(160)}).safeParse(parsed.data);
    if(!required.success) redirect("/developer/submissions?error=fields");
  }
  const {error}=await database.rpc("developer_submission_write",{
    org_id:organization,submission_id:null,expected_revision:0,kind,payload:parsed.data,operation:"submit",
  });
  if(error) redirect(`/developer/submissions?organization=${encodeURIComponent(organization)}&error=${error.code==="42501"?"forbidden":"save"}`);
  revalidatePath("/developer");revalidatePath("/developer/submissions");
  redirect(`/developer/submissions?organization=${encodeURIComponent(organization)}&status=submitted`);
}
