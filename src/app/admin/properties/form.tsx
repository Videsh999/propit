"use client";

import { useActionState } from "react";
import { listingTypeSchema, propertyTypeSchema, possessionSchema } from "@/lib/api/schema";
import { operationLabel, type PropertyOperation, type PropertyOptions, type StaffProperty } from "@/lib/operations/property-schema";
import { saveProperty } from "./actions";
import styles from "../workspace.module.css";

export function PropertyForm({operation,record,project,units=[]}:{
  operation:PropertyOperation; record?:StaffProperty; project?:string; units?:PropertyOptions["units"];
}) {
  const [state,action,pending]=useActionState(saveProperty,{message:""});
  const editing=operation==="create" || operation==="edit";
  const inputs = [
    ["title","Title",record?.title,160],["address","Public address",record?.address,240],
    ["latitude","Latitude",record?.latitude,24],["longitude","Longitude",record?.longitude,24],
    ["price","Asking price (₹; monthly for rent)",record?.price,24],["area","Area value (sq ft; legacy-compatible)",record?.area,24],
    ["bedrooms","Bedrooms",record?.bedrooms,3],["bathrooms","Bathrooms",record?.bathrooms,3],
    ["imageUrl","Approved public image HTTPS URL",record?.image_url,2000],["sourceReference","Private source reference",record?.source_reference,500],
  ] as const;
  const selects = [
    ["listingType","Listing type",listingTypeSchema.options,record?.listing_type],
    ["propertyType","Property type",propertyTypeSchema.options,record?.property_type],
    ["possession","Possession",possessionSchema.options,record?.possession],
  ] as const;
  return <form action={action} className={styles.form}>
    <input type="hidden" name="operation" value={operation}/>
    {record && <><input type="hidden" name="id" value={record.id}/><input type="hidden" name="revision" value={record.revision}/></>}
    {editing && <>
      <input type="hidden" name="projectId" value={record?.project_id ?? project}/>
      <label>Unit (optional)
        <select name="unitId" defaultValue={record?.unit_id ?? ""}>
          <option value="">No linked unit</option>
          {record?.unit_id && !units.some(unit=>unit.id===record.unit_id) &&
            <option value={record.unit_id}>Keep linked unit</option>}
          {units.map(unit=><option key={unit.id} value={unit.id}>
            {[unit.tower,unit.floor_number===null ? null : "Floor "+unit.floor_number,unit.unit_number].filter(Boolean).join(" · ")}
          </option>)}
        </select>
      </label>
      {inputs.map(([name,title,value,max])=><label key={name}>{title}<input name={name} defaultValue={value} maxLength={max} required/></label>)}
      <label>Area measurement basis
        <select name="areaMeasurementType" defaultValue={record?.area_measurement_type ?? "carpet"}>
          {(["carpet","built_up","super_built_up","saleable","plot","legacy_unknown"] as const).map(value=><option key={value} value={value}>{value.replaceAll("_"," ")}</option>)}
        </select>
      </label>
      {([
        ["carpetAreaSqft","Carpet area (sq ft)",record?.carpet_area_sqft],
        ["builtUpAreaSqft","Built-up area (sq ft)",record?.built_up_area_sqft],
        ["superBuiltUpAreaSqft","Super built-up area (sq ft)",record?.super_built_up_area_sqft],
        ["saleableAreaSqft","Saleable area (sq ft)",record?.saleable_area_sqft],
        ["plotAreaSqft","Plot area (sq ft)",record?.plot_area_sqft],
        ["balconyAreaSqft","Balcony area (sq ft)",record?.balcony_area_sqft],
        ["terraceAreaSqft","Terrace area (sq ft)",record?.terrace_area_sqft],
        ["originalAreaValue","Original source area value",record?.original_area_value],
      ] as const).map(([name,title,value])=><label key={name}>{title}<input type="number" name={name} min="0.01" step="any" defaultValue={value ?? ""}/></label>)}
      <label>Original source area unit<select name="originalAreaUnit" defaultValue={record?.original_area_unit ?? ""}>
        <option value="">Unknown or not supplied</option>{["sqft","sqm","sqyd","acre","hectare"].map(unit=><option key={unit} value={unit}>{unit}</option>)}
      </select></label>
      {selects.map(([name,title,options,value])=><label key={name}>{title}<select name={name} defaultValue={value}>
        {options.map(option=><option key={option} value={option}>{option.replaceAll("_"," ")}</option>)}
      </select></label>)}
      <label>Available on<input type="date" name="availableOn" defaultValue={record?.available_on} required/></label>
      <label>Amenities (comma-separated)<input name="amenities" defaultValue={record?.amenities.join(", ")} maxLength={2600}/></label>
      <label>Description<textarea name="description" defaultValue={record?.description} maxLength={4000} rows={4}/></label>
    </>}
    <button className={styles.primary} disabled={pending}>{pending ? "Saving…" : operationLabel[operation]}</button>
    {state.message && <p role="status">{state.message}</p>}
  </form>;
}
