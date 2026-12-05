import { z } from "zod";
import { listingTypeSchema, propertyTypeSchema, possessionSchema } from "@/lib/api/schema";

export const propertyOps = ["create","edit","submit","review","approve","request_changes","reject","publish","archive","restore"] as const;
export type PropertyOperation = typeof propertyOps[number];
const statuses = ["draft","submitted","under_review","approved","published","changes_requested","rejected","archived"] as const;
const id = z.uuid();
const text = (min: number, max: number) => z.string().trim().min(min).max(max);
const numeric = (min: number, max: number) => z.string().trim().min(1).pipe(z.coerce.number<string>().finite().min(min).max(max));
const optionalNumeric = (max=1_000_000) => z.union([z.literal(""),z.string().trim().pipe(z.coerce.number<string>().finite().min(0.01).max(max))]).transform(value=>value===""?null:value);
export const measurementTypes=["carpet","built_up","super_built_up","saleable","plot","legacy_unknown"] as const;
const areaUnits=["sqft","sqm","sqyd","acre","hectare"] as const;
const fields = z.object({
  projectId:id, unitId:z.union([id,z.literal("")]), title:text(3,160), address:text(3,240),
  latitude:numeric(-90,90), longitude:numeric(-180,180), price:numeric(1,100_000_000_000), area:numeric(1,1_000_000),
  areaMeasurementType:z.enum(measurementTypes),carpetAreaSqft:optionalNumeric(),builtUpAreaSqft:optionalNumeric(),
  superBuiltUpAreaSqft:optionalNumeric(),saleableAreaSqft:optionalNumeric(),plotAreaSqft:optionalNumeric(),
  balconyAreaSqft:optionalNumeric(),terraceAreaSqft:optionalNumeric(),originalAreaValue:optionalNumeric(1_000_000_000),
  originalAreaUnit:z.union([z.literal(""),z.enum(areaUnits)]),
  bedrooms:numeric(0,100).refine(Number.isInteger), bathrooms:numeric(0,100).refine(Number.isInteger),
  listingType:listingTypeSchema, propertyType:propertyTypeSchema, possession:possessionSchema, availableOn:z.iso.date(),
  imageUrl:text(1,2000).pipe(z.url({protocol:/^https$/})), description:text(0,4000), sourceReference:text(2,500),
  amenities:z.string().transform(value=>value.split(",").map(item=>item.trim()).filter(Boolean)).pipe(z.array(text(1,100)).max(25)),
});
export function parsePropertyForm(form: FormData) {
  const operation=z.enum(propertyOps).parse(form.get("operation"));
  const creating=operation==="create";
  return {operation, record_id:creating ? null : id.parse(form.get("id")),
    expected_revision:creating ? null : z.coerce.number().int().positive().parse(form.get("revision")),
    fields:creating || operation==="edit" ? fields.parse(Object.fromEntries(form)) : null};
}

export const propertyRecord = z.object({
  id, project_id:id, unit_id:id.nullable(), title:z.string(), address:z.string(), latitude:z.number(), longitude:z.number(),
  price:z.number(), area:z.number(),area_measurement_type:z.enum(measurementTypes),legacy_area:z.number().nullable(),
  carpet_area_sqft:z.number().nullable(),built_up_area_sqft:z.number().nullable(),super_built_up_area_sqft:z.number().nullable(),
  saleable_area_sqft:z.number().nullable(),plot_area_sqft:z.number().nullable(),balcony_area_sqft:z.number().nullable(),terrace_area_sqft:z.number().nullable(),
  original_area_value:z.number().nullable(),original_area_unit:z.enum(areaUnits).nullable(),normalized_area_unit:z.literal("sqft"),bedrooms:z.number(), bathrooms:z.number(), listing_type:listingTypeSchema,
  property_type:propertyTypeSchema, possession:possessionSchema, available_on:z.iso.date(), image_url:z.string(),
  description:z.string(), amenities:z.array(z.string()), source_reference:z.string(), status:z.enum(statuses),
  revision:z.number(), published_revision:z.number().nullable(), project_name:z.string(), developer_name:z.string(),
});
export type StaffProperty = z.infer<typeof propertyRecord>;
export const propertyWorkspaceSchema = z.object({records:z.array(propertyRecord).max(26),history:z.array(z.object({
  id:z.number(),action:z.enum(propertyOps),revision:z.number(),status:z.enum(statuses),created_at:z.iso.datetime({offset:true}),
})).max(25)});
export const propertyOptionsSchema = z.object({
  projects:z.array(z.object({id,name:z.string(),developer_name:z.string()})),
  units:z.array(z.object({id,unit_number:z.string(),tower:z.string().nullable(),floor_number:z.number().nullable()})),
});
export type PropertyOptions = z.infer<typeof propertyOptionsSchema>;

export const operationLabel: Record<PropertyOperation,string> = {
  create:"Create draft", edit:"Save draft", submit:"Submit for review", review:"Start review", approve:"Approve",
  request_changes:"Request changes", reject:"Reject", publish:"Publish to catalogue", archive:"Archive", restore:"Restore as draft",
};
export const actionsByStatus: Record<StaffProperty["status"],PropertyOperation[]> = {
  draft:["edit","submit","archive"], submitted:["review"], under_review:["approve","request_changes","reject"],
  approved:["edit","publish","archive"], published:["edit","archive"], changes_requested:["edit","submit","archive"],
  rejected:["archive"], archived:["restore"],
};
