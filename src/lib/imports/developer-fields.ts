import { importFields, type ImportField } from "./engine";

export const developerImportKinds = ["projects","units","price_observations","availability_observations"] as const;
export type DeveloperImportKind = typeof developerImportKinds[number];

const field = (key:string,label:string,type="text",required=false): ImportField =>
  ({key,label,type,required,aliases:[key.replaceAll("_"," ")]});

export const developerImportFields: Record<DeveloperImportKind,ImportField[]> = {
  ...importFields,
  projects: [
    ...importFields.projects.filter(entry=>entry.key!=="developer_id" && entry.key!=="source_reference"),
    field("source_reference","Private source reference","text",true),
    field("city","City (Hyderabad)"),
    field("project_address","Public street address"),
    field("latitude","Latitude","decimal"),field("longitude","Longitude","decimal"),
    field("construction_status","Construction status"),field("possession_date","Possession date (ISO)","date"),
    field("observation_date","Source observed on (ISO)","date"),
    field("phases","Phase names separated by |"),field("towers","Tower names separated by |"),
    field("configurations","Configurations separated by |"),field("amenities","Amenities separated by |"),
    field("carpet_range","Carpet area minimum and maximum in sq ft separated by |"),
    field("built_up_range","Built-up area minimum and maximum in sq ft separated by |"),
    field("saleable_range","Saleable area minimum and maximum in sq ft separated by |"),
  ],
  units: [
    ...importFields.units.filter(entry=>entry.key!=="project_id"),
    field("built_up_area","Built-up area (uses area unit)","area"),
    field("saleable_area","Saleable area (uses area unit)","area"),
  ],
};
