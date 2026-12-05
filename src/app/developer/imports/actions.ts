"use server";

import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { parseCsv } from "@/lib/imports/csv";
import { areaToSquareFeet, normalizeArea, normalizeDate, normalizeKey, suggestMappings, transformRows } from "@/lib/imports/engine";
import { serverDatabase } from "@/lib/supabase/server";

import { developerImportFields, developerImportKinds } from "@/lib/imports/developer-fields";
import { publicDetailsSchema } from "@/lib/operations/project-public-details";

const category = z.enum(developerImportKinds);

export type ImportResult = {
  message: string;
  mapping?: Record<string,string>;
  headers?: string[];
  checksum?: string;
  submitted?: boolean;
  errors?: {rowNumber:number; reason:string}[];
  rows?: {
    rowNumber:number; name?:string; unitNumber?:string; locality?:string; current?:{unitNumber:string; askingPrice:number|null; availability:string|null};
    askingPrice:number; availability:string|null;
  }[];
};

export async function validateDeveloperCsv(organization: string, project: string | null, form: FormData): Promise<ImportResult> {
  const database = await serverDatabase();
  if (!database || !(await database.auth.getUser()).data.user) return { message: "Sign in to import observations." };
  const type = category.safeParse(form.get("category"));
  const file = form.get("csv");
  const operation = form.get("operation");
  if (!z.uuid().safeParse(organization).success || !type.success || (type.data==="projects" ? project!==null : !z.uuid().safeParse(project).success)
    || !["map","preview","submit"].includes(String(operation)) || !(file instanceof File) || file.size < 1 || file.size > 256_000 || !file.name.toLowerCase().endsWith(".csv")) {
    return { message: "Choose a CSV file smaller than 256 KB." };
  }
  const bytes = Buffer.from(await file.arrayBuffer());
  const content = bytes.toString("utf8");
  const digest = createHash("sha256").update(bytes).digest("hex");
  let table;
  try { table = parseCsv(content, { maxRows:200, maxBytes:256_000 }); }
  catch (error) { return { message: error instanceof Error ? error.message : "The CSV could not be read." }; }

  const definitions=developerImportFields[type.data];
  const allowed=new Set(definitions.map(entry=>entry.key));
  if (operation === "map") {
    const mapping=suggestMappings(type.data,table.headers);
    for (const definition of definitions) {
      const matched=table.headers.find(header=>normalizeKey(header)===normalizeKey(definition.key));
      if (matched) mapping[definition.key]=matched;
    }
    return {message:"",mapping:Object.fromEntries(Object.entries(mapping).filter(([key])=>allowed.has(key))),headers:table.headers};
  }
  const mapping = Object.fromEntries([...form.entries()].filter(([key,value])=>key.startsWith("column:") && typeof value==="string")
    .map(([key,value])=>[key.slice(7),String(value)]));
  const issues=definitions.filter(field=>field.required && !table.headers.includes(mapping[field.key] ?? ""))
    .map(field=>`${field.label} needs a mapped column.`);
  const selected=Object.entries(mapping).filter(([key,column])=>allowed.has(key) && column);
  if (new Set(selected.map(([,column])=>column)).size!==selected.length) issues.push("Each source column can be mapped only once.");
  if (issues.length) return { message:issues.join(" ") };
  // The database resolves the project developer from the authenticated organization.
  const normalized=transformRows(type.data,table.rows,mapping,{
    boundDeveloperId:type.data==="projects" ? organization : undefined,
    boundProjectId:project ?? undefined,
  });
  const errors=normalized.flatMap(row=>row.issues.filter(issue=>issue.severity==="error").map(issue=>({rowNumber:row.rowNumber,reason:issue.message})));
  const seen=new Set<unknown>();
  const csvRows=normalized.map(({rowNumber,values,raw})=>{
    const get=(key:string)=>(raw[mapping[key] ?? ""] ?? "").normalize("NFKC").trim();
    try {
      if (type.data==="projects") {
        const {name,locality,description,regulatoryReference,externalId,sourceReference}=values;
        const sourceDate=get("observation_date"), possession=get("possession_date");
        if (get("city") && normalizeKey(get("city"))!=="hyderabad") {
          errors.push({rowNumber,reason:"Project CSV intake currently serves Hyderabad."});
        }
        const list=(key:string)=>get(key).split("|").map(item=>item.trim()).filter(Boolean);
        const range=(key:string)=>get(key) ? list(key).map(value=>normalizeArea(value,"sqft")) : undefined;
        const publicDetails=publicDetailsSchema.parse({
          address:get("project_address") || undefined,
          lat:get("latitude") ? Number(get("latitude")) : undefined,
          lng:get("longitude") ? Number(get("longitude")) : undefined,
          constructionStatus:get("construction_status") || undefined,
          observedOn:sourceDate ? normalizeDate(sourceDate) : undefined,
          possessionDate:possession ? normalizeDate(possession) : undefined,
          phases:list("phases"),towers:list("towers"),configurations:list("configurations"),amenities:list("amenities"),
          carpetRange:range("carpet_range"),builtUpRange:range("built_up_range"),saleableRange:range("saleable_range"),
        });
        return {rowNumber,name,locality,description,regulatoryReference,externalId,sourceReference,publicDetails};
      }
      if (type.data==="units") {
        const suppliedUnit=normalizeKey(get("area_unit"));
        const ratio=areaToSquareFeet[suppliedUnit];
        const unitName=Object.entries({sqft:1,sqm:areaToSquareFeet.sqm,sqyd:areaToSquareFeet.sqyd,acre:areaToSquareFeet.acre})
          .find(([,factor])=>factor===ratio)?.[0];
        const builtUpSqft=get("built_up_area") ? normalizeArea(get("built_up_area"),suppliedUnit) : undefined;
        const saleableSqft=get("saleable_area") ? normalizeArea(get("saleable_area"),suppliedUnit) : undefined;
        return {...values,rowNumber,builtUpSqft,saleableSqft,originalAreaUnit:unitName,
          originalAreaValue:unitName ? Number(get("carpet_area").replaceAll(",","")) : undefined};
      }
    } catch {
      errors.push({rowNumber,reason:"Check coordinates, dates, construction status and area measurements."});
    }
    if (seen.has(values.unitId)) errors.push({rowNumber,reason:"This unit appears more than once."});
    seen.add(values.unitId);
    return {
      rowNumber,unitId:values.unitId,source:values.source,observedOn:values.observedOn,
      currency:"INR",price:values.askingPrice,priceBasis:values.priceBasis,
      measurementBasis:values.priceBasis==="per_sqft" ? "carpet" : null,availability:values.availability,
    };
  });
  if (errors.length || !normalized.length) return {message:"Correct the CSV and preview again.",errors};
  const mode={projects:"csv_projects",units:"csv_units",price_observations:"csv_price",availability_observations:"csv_availability"}[type.data];
  const payload={projectId:project,mode,csv:{filename:file.name.slice(0,180),sha256:digest},csvRows};
  if (operation==="submit") {
    const checksum=z.string().regex(/^[a-f0-9]{32}$/).safeParse(form.get("checksum"));
    if (!checksum.success) return {message:"Preview the CSV before submitting it."};
    const {error}=await database.rpc("developer_submission_write",{
      org_id:organization,
      submission_id:z.uuid().safeParse(form.get("submissionId")).data ?? null,
      expected_revision:z.coerce.number().int().nonnegative().safeParse(form.get("revision")).data ?? 0,
      kind:"bulk_inventory", operation:"submit",
      payload:{...payload,previewChecksum:checksum.data},
    });
    if (error) return {message:"The CSV or target records changed. Preview it again before submitting."};
    revalidatePath("/developer/submissions");
    revalidatePath("/developer/inventory");
    return {message:"CSV batch submitted for staff review.",submitted:true};
  }
  const {data,error}=await database.rpc("developer_bulk_inventory_preview",{org_id:organization,project_key:project,request:payload});
  if (error || !data) return {message:"The CSV could not be validated for the selected organization or project."};
  return {message:"",checksum:data.checksum,rows:data.rows,errors:data.errors};
}

export async function cancelDeveloperImport(form:FormData) {
  const organization=z.uuid().safeParse(form.get("organization")).data;
  const submission=z.uuid().safeParse(form.get("id")).data;
  const project=z.uuid().safeParse(form.get("project")).data ?? null;
  const revision=z.coerce.number().int().positive().safeParse(form.get("revision")).data;
  const mode=z.enum(["csv_projects","csv_units","csv_price","csv_availability"]).safeParse(form.get("mode")).data;
  const database=await serverDatabase();
  if (!database || !(await database.auth.getUser()).data.user || !organization || !submission || !revision || !mode || form.get("confirm")!=="on") return;
  const {error}=await database.rpc("developer_submission_write",{
    org_id:organization,submission_id:submission,expected_revision:revision,kind:"bulk_inventory",operation:"cancel",
    payload:{projectId:project,mode},
  });
  const {redirect}=await import("next/navigation");
  const query=new URLSearchParams({organization,...(project ? {project} : {}),status:error?"cancel_failed":"cancelled"});
  revalidatePath("/developer/imports");
  redirect("/developer/imports?"+query);
}
