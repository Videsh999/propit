import { z } from "zod";

const range = z.tuple([z.number().min(0.01).max(1_000_000), z.number().min(0.01).max(1_000_000)])
  .refine(([min,max]) => min <= max);
const names = z.array(z.string().min(1).max(100)).max(60);
export const publicDetailsSchema = z.object({
  address:z.string().max(240).optional(),
  lat:z.number().min(-90).max(90).optional(), lng:z.number().min(-180).max(180).optional(),
  constructionStatus:z.enum(["unknown","upcoming","new_launch","under_construction","ready"]).optional(),
  sourceReference:z.string().max(500).optional(),
  possessionDate:z.iso.date().optional(), observedOn:z.iso.date().optional(),
  phases:names.optional(), towers:names.optional(), configurations:names.optional(), amenities:names.optional(),
  carpetRange:range.optional(), builtUpRange:range.optional(), saleableRange:range.optional(),
}).refine(value => (value.lat === undefined) === (value.lng === undefined));

export function projectPublicDetailsFromForm(form: FormData) {
  if (!form.has("projectAddress")) return undefined;
  const string = (key:string) => String(form.get(key) ?? "").trim() || undefined;
  const number = (key:string) => string(key) === undefined ? undefined : Number(string(key));
  const list = (key:string) => (string(key) ?? "").split(/\r?\n/).map(value=>value.trim()).filter(Boolean);
  const size = (key:string) => {
    const min=number(key+"Min"), max=number(key+"Max");
    return min===undefined && max===undefined ? undefined : [min,max];
  };
  return publicDetailsSchema.parse({
    address:string("projectAddress"), lat:number("projectLatitude"), lng:number("projectLongitude"),
    constructionStatus:string("projectConstruction"),sourceReference:string("projectSource"),
    possessionDate:string("projectPossession"),observedOn:string("projectObservedOn"),
    phases:list("project-phases"),towers:list("project-towers"),configurations:list("project-configurations"),amenities:list("project-amenities"),
    carpetRange:size("carpetRange"),builtUpRange:size("builtUpRange"),saleableRange:size("saleableRange"),
  });
}
