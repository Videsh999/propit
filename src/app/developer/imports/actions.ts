"use server";

import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { parseCsv } from "@/lib/imports/csv";
import { mappingIssues, suggestMappings, transformRows } from "@/lib/imports/engine";
import { serverDatabase } from "@/lib/supabase/server";

const category = z.enum(["price_observations","availability_observations"]);

export type ImportResult = {
  message: string;
  mapping?: Record<string,string>;
  headers?: string[];
  checksum?: string;
  submitted?: boolean;
  errors?: {rowNumber:number; reason:string}[];
  rows?: {
    rowNumber:number; current:{unitNumber:string; askingPrice:number|null; availability:string|null};
    askingPrice:number; availability:string|null;
  }[];
};

export async function validateDeveloperCsv(organization: string, project: string, form: FormData): Promise<ImportResult> {
  const database = await serverDatabase();
  if (!database || !(await database.auth.getUser()).data.user) return { message: "Sign in to import observations." };
  const type = category.safeParse(form.get("category"));
  const file = form.get("csv");
  const operation = form.get("operation");
  if (!z.uuid().safeParse(organization).success || !z.uuid().safeParse(project).success || !type.success
    || !["map","preview","submit"].includes(String(operation)) || !(file instanceof File) || file.size < 1 || file.size > 256_000 || !file.name.toLowerCase().endsWith(".csv")) {
    return { message: "Choose a CSV file smaller than 256 KB." };
  }
  const bytes = Buffer.from(await file.arrayBuffer());
  const content = bytes.toString("utf8");
  const digest = createHash("sha256").update(bytes).digest("hex");
  let table;
  try { table = parseCsv(content, { maxRows:200, maxBytes:256_000 }); }
  catch (error) { return { message: error instanceof Error ? error.message : "The CSV could not be read." }; }

  if (operation === "map") return { message:"", mapping:suggestMappings(type.data,table.headers), headers:table.headers };
  const mapping = Object.fromEntries([...form.entries()].filter(([key,value])=>key.startsWith("column:") && typeof value==="string")
    .map(([key,value])=>[key.slice(7),String(value)]));
  const issues = mappingIssues(type.data,table.headers,mapping);
  if (issues.length) return { message:issues.join(" ") };
  const normalized = transformRows(type.data,table.rows,mapping);
  const errors = normalized.flatMap(row => row.issues.filter(issue=>issue.severity==="error")
    .map(issue=>({rowNumber:row.rowNumber,reason:issue.message})));
  const seen = new Set<unknown>();
  for (const row of normalized) {
    if (seen.has(row.values.unitId)) errors.push({rowNumber:row.rowNumber,reason:"This unit appears more than once."});
    seen.add(row.values.unitId);
  }
  if (errors.length || !normalized.length) return {message:"Correct the CSV and preview again.",errors};
  const payload = {
    projectId:project, mode:type.data==="price_observations" ? "csv_price" : "csv_availability",
    csv:{filename:file.name.slice(0,180),sha256:digest},
    csvRows:normalized.map(({rowNumber,values})=>({
      rowNumber, unitId:values.unitId, source:values.source, observedOn:values.observedOn,
      currency:"INR", price:values.askingPrice, priceBasis:values.priceBasis,
      measurementBasis:values.priceBasis==="per_sqft" ? "carpet" : null, availability:values.availability,
    })),
  };
  if (operation==="submit") {
    const checksum=z.string().regex(/^[a-f0-9]{32}$/).safeParse(form.get("checksum"));
    if (!checksum.success) return {message:"Preview the CSV before submitting it."};
    const {error}=await database.rpc("developer_submission_write",{
      org_id:organization, submission_id:null, expected_revision:0, kind:"bulk_inventory", operation:"submit",
      payload:{...payload,previewChecksum:checksum.data},
    });
    if (error) return {message:"The CSV or target records changed. Preview it again before submitting."};
    revalidatePath("/developer/submissions");
    revalidatePath("/developer/inventory");
    return {message:"CSV batch submitted for staff review.",submitted:true};
  }
  const {data,error}=await database.rpc("developer_bulk_inventory_preview",{org_id:organization,project_key:project,request:payload});
  if (error || !data) return {message:"The CSV could not be validated against this project's inventory."};
  return {message:"",checksum:data.checksum,rows:data.rows,errors:data.errors};
}
