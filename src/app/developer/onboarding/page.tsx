import Link from "next/link";
import { notFound } from "next/navigation";
import { isDemoDeployment } from "@/lib/deployment";
import { serverDatabase } from "@/lib/supabase/server";
import { saveDeveloperApplication } from "../actions";

export const dynamic="force-dynamic";
const text=(value:unknown)=>typeof value==="string"?value:"";

export default async function DeveloperOnboardingPage({searchParams}:{searchParams:Promise<Record<string,string|undefined>>}) {
  if(isDemoDeployment())notFound();
  const params=await searchParams;const database=await serverDatabase();
  if(!database)return <main className="mx-auto max-w-3xl px-5 py-12"><h1 className="text-3xl font-semibold">Developer onboarding</h1><p className="mt-4 text-muted">Organization applications require the configured Supabase environment.</p></main>;
  const {data:{user},error}=await database.auth.getUser();
  if(error||!user)return <main className="mx-auto max-w-3xl px-5 py-12"><h1 className="text-3xl font-semibold">Developer onboarding</h1><p className="mt-4">Sign in to save an organization application.</p><Link className="mt-4 inline-block underline" href="/login?next=%2Fdeveloper%2Fonboarding">Sign in</Link></main>;
  const {data:result}=await database.rpc("developer_application_read");
  const app=result&&typeof result==="object"&&!Array.isArray(result)?result as {id?:string;payload?:Record<string,unknown>;status?:string;revision?:number;feedback?:string}:null;
  const values=app?.payload??{};
  const editable=!app||app.status==="draft"||app.status==="changes_requested";
  return <main className="mx-auto max-w-3xl px-5 py-10 sm:px-8">
    <Link href="/developer" className="min-h-11 content-center text-sm font-medium text-accent">← Developer workspace</Link>
    <header className="mt-4"><p className="text-xs font-semibold uppercase tracking-wider text-accent">PropIT Developer OS</p><h1 className="mt-2 text-3xl font-semibold tracking-tight">Organization application</h1><p className="mt-2 max-w-2xl text-sm leading-6 text-muted">Submit company and representative details for staff review. Supporting references are recorded as references only; submitting a document does not establish legal status.</p></header>
    {params.status&&<p role="status" className="mt-5 rounded-xl border border-line bg-paper-raised p-4">{params.status==="submitted"?"Application submitted for staff review.":"Draft saved."}</p>}
    {params.error&&<p role="alert" className="mt-5 rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-900">{params.error==="unavailable"?"Onboarding is unavailable in this environment.":params.error==="details"?"Review the required fields and confirm your authority to represent the organization.":"The application could not be saved. Reload the page and try again."}</p>}
    {app&&<section className="mt-5 rounded-xl border border-line bg-paper-raised p-4"><p className="text-sm font-semibold">Status: {app.status?.replaceAll("_"," ")}</p>{app.feedback&&<p className="mt-2 text-sm">Staff feedback: {app.feedback}</p>}<p className="mt-2 text-xs text-muted">Revision {app.revision}</p></section>}
    {!editable?<p className="mt-5 rounded-xl bg-paper p-5 text-sm">This application is being reviewed or has already been decided. Contact PropIT if you need to update the application.</p>:
    <form action={saveDeveloperApplication} className="mt-6 grid gap-4 rounded-2xl border border-line bg-paper-raised p-5 sm:grid-cols-2">
      <input type="hidden" name="applicationId" value={app?.id??""}/><input type="hidden" name="revision" value={app?.revision??0}/>
      <label className="grid gap-1 text-sm">Legal company name<input required name="legalName" defaultValue={text(values.legalName)} maxLength={240} className="min-h-11 rounded-lg border border-line bg-paper px-3"/></label>
      <label className="grid gap-1 text-sm">Brand name<input required name="brandName" defaultValue={text(values.brandName)} maxLength={160} className="min-h-11 rounded-lg border border-line bg-paper px-3"/></label>
      <label className="grid gap-1 text-sm">Official website<input type="url" name="website" defaultValue={text(values.website)} placeholder="https://example.com" className="min-h-11 rounded-lg border border-line bg-paper px-3"/></label>
      <label className="grid gap-1 text-sm">Established year<input type="number" name="establishedYear" min="1800" max={new Date().getFullYear()} defaultValue={typeof values.establishedYear==="number"?values.establishedYear:""} className="min-h-11 rounded-lg border border-line bg-paper px-3"/></label>
      <label className="grid gap-1 text-sm sm:col-span-2">Registered office address<input required name="registeredOffice" defaultValue={text(values.registeredOffice)} maxLength={500} className="min-h-11 rounded-lg border border-line bg-paper px-3"/></label>
      <label className="grid gap-1 text-sm">Operating cities<input required name="operatingCities" defaultValue={Array.isArray(values.operatingCities)?values.operatingCities.join(", "):""} placeholder="Hyderabad, Bengaluru" className="min-h-11 rounded-lg border border-line bg-paper px-3"/><span className="text-xs text-muted">Separate cities with commas.</span></label>
      <label className="grid gap-1 text-sm">Company description<textarea name="description" defaultValue={text(values.description)} maxLength={2000} rows={3} className="rounded-lg border border-line bg-paper p-3"/></label>
      <div className="grid gap-3 rounded-xl bg-paper p-4 sm:col-span-2 sm:grid-cols-2"><h2 className="font-semibold sm:col-span-2">Authorized representative</h2>
        <label className="grid gap-1 text-sm">Full name<input required name="representativeName" defaultValue={text(values.representativeName)} className="min-h-11 rounded-lg border border-line bg-paper-raised px-3"/></label>
        <label className="grid gap-1 text-sm">Business email<input required type="email" name="businessEmail" defaultValue={text(values.businessEmail)} className="min-h-11 rounded-lg border border-line bg-paper-raised px-3"/></label>
        <label className="grid gap-1 text-sm">Official phone<input required type="tel" name="phone" defaultValue={text(values.phone)} className="min-h-11 rounded-lg border border-line bg-paper-raised px-3"/></label>
        <label className="grid gap-1 text-sm">Designation<input required name="designation" defaultValue={text(values.designation)} className="min-h-11 rounded-lg border border-line bg-paper-raised px-3"/></label>
      </div>
      <div className="grid gap-3 rounded-xl bg-paper p-4 sm:col-span-2 sm:grid-cols-2"><h2 className="font-semibold sm:col-span-2">Business references</h2>
        <label className="grid gap-1 text-sm">Business registration reference<input name="registrationReference" defaultValue={text(values.registrationReference)} maxLength={200} className="min-h-11 rounded-lg border border-line bg-paper-raised px-3"/></label>
        <label className="grid gap-1 text-sm">Applicable regulatory reference<input name="regulatoryReference" defaultValue={text(values.regulatoryReference)} maxLength={200} className="min-h-11 rounded-lg border border-line bg-paper-raised px-3"/></label>
        <label className="grid gap-1 text-sm sm:col-span-2">Supporting document reference<input name="supportingDocumentReference" defaultValue={text(values.supportingDocumentReference)} maxLength={500} placeholder="Document center reference, if already available" className="min-h-11 rounded-lg border border-line bg-paper-raised px-3"/></label>
      </div>
      <label className="flex items-start gap-3 text-sm leading-6 sm:col-span-2"><input required type="checkbox" name="authorityConfirmed" defaultChecked={values.authorityConfirmed===true} className="mt-1 size-4"/>I am authorized to represent this organization and confirm these details are accurate.</label>
      <button name="intent" value="save" className="min-h-11 rounded-xl border border-line px-5 font-semibold">Save draft</button>
      <button name="intent" value="submit" className="min-h-11 rounded-xl bg-accent px-5 font-semibold text-accent-ink">Submit for review</button>
    </form>}
  </main>;
}
