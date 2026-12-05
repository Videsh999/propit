"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

type Category = { id:string; label:string; mime:string; role:string; classification:string };

const projectMedia: Category[] = [
  {id:"project_photo",label:"Project photo",mime:"image/*",role:"gallery",classification:"photograph"},
  {id:"construction_photo",label:"Construction photo",mime:"image/*",role:"construction",classification:"photograph"},
  {id:"architectural_render",label:"Architectural render",mime:"image/*",role:"gallery",classification:"developer_render"},
  {id:"floor_plan",label:"Floor plan",mime:"application/pdf",role:"floor_plan",classification:"document"},
  {id:"master_plan",label:"Master plan",mime:"application/pdf",role:"other",classification:"document"},
  {id:"brochure",label:"Public brochure",mime:"application/pdf",role:"brochure",classification:"document"},
  {id:"property_video",label:"MP4 video",mime:"video/mp4",role:"gallery",classification:"video"},
];
const categoryOptions = (kind:string, documents:boolean):Category[] => {
  if (documents) return [
    ...(kind==="developer" ? [{id:"business_document",label:"Business document",mime:"application/pdf",role:"other",classification:"document"}] : []),
    {id:"verification_document",label:"Verification document",mime:"application/pdf",role:"other",classification:"document"},
    {id:"supporting_document",label:"Supporting document",mime:"application/pdf",role:"other",classification:"document"},
  ];
  if (kind==="developer") return [
    {id:"developer_logo",label:"Developer logo",mime:"image/*",role:"logo",classification:"photograph"},
    {id:"developer_cover",label:"Developer cover photo",mime:"image/*",role:"cover",classification:"photograph"},
  ];
  if (kind==="property") return [{id:"property_photo",label:"Property photo",mime:"image/*",role:"gallery",classification:"photograph"},
    ...projectMedia.filter(item=>["floor_plan","brochure","property_video"].includes(item.id))];
  return projectMedia;
};

export function DeveloperUploadForm({organization,target,kind,documents,replacement}:{
  organization:string;target:string;kind:string;documents:boolean;
  replacement?:{id:string;category:string;version:number};
}) {
  const options=categoryOptions(kind,documents);
  const [category,setCategory]=useState(replacement?.category ?? options[0]?.id ?? "");
  const [result,setResult]=useState("");
  const [pending,startTransition]=useTransition();
  const router=useRouter();
  const selection=options.find(option=>option.id===category);
  if (!selection) return <p>This category requires staff assistance to replace.</p>;
  return <form className="grid gap-3" onSubmit={event=>{
    event.preventDefault();
    const form=event.currentTarget;
    const values=new FormData(form);
    values.set("organization",organization);
    values.set("targetType",kind);
    values.set("targetId",target);
    values.set("category",selection.id);
    values.set("classification",selection.classification);
    values.set("role",values.get("placement")==="cover" ? "cover" : selection.role);
    if (replacement) {
      values.set("replaceAssetId",replacement.id);
      values.set("expectedVersion",String(replacement.version));
    }
    setResult("");
    startTransition(async()=>{
      try {
        const response=await fetch("/api/developer/media",{method:"POST",body:values});
        const data=await response.json().catch(()=>null);
        if (!response.ok || data?.status!=="pending_review" || !data.id) {
          setResult(data?.error || "The upload could not be verified. Check the file and try again.");
          return;
        }
        form.reset();
        setResult("The stored file was verified and sent for independent review.");
        router.refresh();
      } catch {setResult("The upload response could not be confirmed. Check the file list before retrying.");}
    });
  }}>
    <fieldset disabled={pending} className="grid gap-3">
      {!replacement && <label className="grid gap-1">Category<select className="rounded-lg border border-line bg-paper p-2" value={category} onChange={event=>setCategory(event.target.value)}>
        {options.map(option=><option key={option.id} value={option.id}>{option.label}</option>)}
      </select></label>}
      {!documents && kind==="project" && selection.id==="project_photo" &&
        <label className="grid gap-1">Photo placement<select className="rounded-lg border border-line bg-paper p-2" name="placement">
          <option value="gallery">Gallery</option><option value="cover">Cover</option>
        </select></label>}
      <label className="grid gap-1">File, up to 4 MB<input type="file" name="file" accept={selection.mime} required /></label>
      <label className="grid gap-1">Source reference<input name="sourceReference" maxLength={500} required className="rounded-lg border border-line bg-paper p-2"/></label>
      {documents ? <label className="grid gap-1">Expiry date, if applicable<input type="date" name="expiryDate" className="rounded-lg border border-line bg-paper p-2"/></label>
        : <label className="grid gap-1">Caption<input name="caption" maxLength={240} className="rounded-lg border border-line bg-paper p-2"/></label>}
      <button disabled={pending} className="min-h-11 justify-self-start rounded-lg border border-line px-4 font-medium">
        {pending ? "Verifying upload…" : replacement ? "Upload replacement for review" : "Upload for review"}
      </button>
    </fieldset>
    {result && <p role="status">{result}</p>}
  </form>;
}
