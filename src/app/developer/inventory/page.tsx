import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { isDemoDeployment } from "@/lib/deployment";
import { formatArea, formatPrice } from "@/lib/format";
import { availabilityOptions } from "@/lib/operations/inventory-schema";
import { serverDatabase } from "@/lib/supabase/server";
import { submitDeveloperChange } from "../actions";
import { BulkEditor } from "./bulk-editor";

export const metadata = { title: "Developer inventory", robots: { index: false, follow: false } };

type Observation = { asking_price: number | null; observed_on: string | null; source: string | null; availability: string };
type Unit = Observation & {
  id: string; unit_number: string; configuration: string; floor_number: number | null; tower: string | null;
  carpet_sqft: number; built_up_sqft: number | null; saleable_sqft: number | null; freshness: string;
  price_on?:string|null; basis?:string; measurement_basis?:string|null; reported_price?:number|null; price_source?:string|null;
  pending: number; history: (Observation & { id: number })[];
};
type Inventory = { projectName: string; canPrice: boolean; canAvailability: boolean; canMetadata:boolean; towers: string[]; units: Unit[] };
const field = "min-h-11 rounded-lg border border-line bg-paper px-3";
const basis = ["carpet", "built_up", "saleable", "super_built_up", "plot"] as const;
const label = (value: string) => value.replaceAll("_", " ");

function ObservationForm({ organization, project, unit, kind }: {
  organization: string; project: string; unit: string; kind: "price_observation" | "availability_observation";
}) {
  const pricing = kind === "price_observation";
  return <details className="mt-2">
    <summary className="cursor-pointer underline">{pricing ? "Propose a price" : "Propose availability"}</summary>
    <form action={submitDeveloperChange} className="grid gap-2 pt-2">
      <input type="hidden" name="organization" value={organization} />
      <input type="hidden" name="projectId" value={project} />
      <input type="hidden" name="unitId" value={unit} />
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="structured" value="observation" />
      <label className="grid gap-1">Observation date<input className={field} name="observedOn" type="date" required /></label>
      <label className="grid gap-1">Source reference<input className={field} name="source" minLength={2} maxLength={240} required /></label>
      {pricing ? <>
        <label className="grid gap-1">Asking price (₹)<input className={field} name="price" type="number" min="0.01" max="100000000000" step="0.01" required /></label>
        <label className="grid gap-1">Price basis<select className={field} name="priceBasis"><option value="total">Total amount</option><option value="per_sqft">Per square foot</option></select></label>
        <label className="grid gap-1">Area basis for per-square-foot rates<select className={field} name="measurementBasis">
          <option value="">Total price only</option>{basis.map(value => <option key={value} value={value}>{label(value)}</option>)}
        </select></label>
      </> : <label className="grid gap-1">Availability<select className={field} name="availability" defaultValue="unconfirmed">
        {availabilityOptions.map(value => <option key={value} value={value}>{label(value)}</option>)}
      </select></label>}
      <button className={field} name="operation" value="submit">Send for review</button>
    </form>
  </details>;
}

export default async function DeveloperInventoryPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (isDemoDeployment()) notFound();
  const params = await searchParams;
  const organization = z.uuid().safeParse(params.organization).data;
  const project = z.uuid().safeParse(params.project).data;
  if (!organization || !project) return <main className="mx-auto max-w-6xl space-y-3 p-6">
    <h1 className="text-3xl font-semibold">Inventory</h1>
    <Link className="underline" href={organization ? `/developer/projects?organization=${organization}` : "/developer"}>Choose a project from your portfolio</Link>
  </main>;

  const database = await serverDatabase();
  if (!database) return <main className="mx-auto max-w-6xl p-6">Inventory is unavailable.</main>;
  const { data: session } = await database.auth.getUser();
  const base = { organization, project };
  if (!session.user) redirect(`/login?next=${encodeURIComponent(`/developer/inventory?${new URLSearchParams(base)}`)}`);
  const page = z.coerce.number().int().min(0).max(4000).safeParse(params.page).data ?? 0;
  const stringParam = (key: string) => typeof params[key] === "string" ? params[key].slice(0, 100) : "";
  const numberParam = (key: string) => {
    const value = stringParam(key);
    return value && /^-?\d{1,12}(\.\d{1,2})?$/.test(value) ? value : "";
  };
  const filters = {
    q: stringParam("q"), tower: stringParam("tower"), floor: /^-?\d{1,3}$/.test(stringParam("floor")) ? stringParam("floor") : "",
    availability: z.enum(availabilityOptions).safeParse(params.availability).data ?? "",
    freshness: z.enum(["current", "stale", "missing"]).safeParse(params.freshness).data ?? "",
    pending: z.enum(["yes","no"]).safeParse(params.pending).data ?? "",
    measurement: z.enum(basis).safeParse(params.measurement).data ?? "carpet",
    minimumArea: numberParam("minimumArea"), maximumArea: numberParam("maximumArea"),
    minimumPrice: numberParam("minimumPrice"), maximumPrice: numberParam("maximumPrice"),
  };
  const { data, error } = await database.rpc("developer_inventory", {
    org_id: organization, project_key: project, filters: { ...filters, offset: page * 25 },
  });
  if (error?.code === "42501") notFound();
  if (error || !data) return <main className="mx-auto max-w-6xl p-6">Inventory could not be loaded. Check your filters and try again.</main>;
  const inventory = data as Inventory;
  const pageUrl = (next: number) => `/developer/inventory?${new URLSearchParams({ ...base, ...filters, page: String(next) })}`;

  return <main className="mx-auto max-w-7xl space-y-5 px-5 py-10">
    <Link className="underline" href={`/developer/projects/${project}?organization=${organization}`}>← {inventory.projectName}</Link>
    <h1 className="text-3xl font-semibold">Inventory</h1>
    {(inventory.canPrice || inventory.canAvailability || inventory.canMetadata) && <Link className="inline-block underline" href={`/developer/imports?organization=${organization}&project=${project}`}>Import units or observations</Link>}
    <form className="grid gap-3 sm:grid-cols-3 lg:grid-cols-4">
      <input type="hidden" name="organization" value={organization} /><input type="hidden" name="project" value={project} />
      <label className="grid gap-1">Unit or configuration<input className={field} name="q" maxLength={100} defaultValue={filters.q} /></label>
      <label className="grid gap-1">Tower<select className={field} name="tower" defaultValue={filters.tower}><option value="">All towers</option>
        {inventory.towers.map(tower => <option key={tower}>{tower}</option>)}
      </select></label>
      <label className="grid gap-1">Floor<input className={field} name="floor" type="number" min={-20} max={300} defaultValue={filters.floor} /></label>
      <label className="grid gap-1">Availability<select className={field} name="availability" defaultValue={filters.availability}><option value="">All availability</option>
        {availabilityOptions.map(value => <option key={value} value={value}>{label(value)}</option>)}
      </select></label>
      <label className="grid gap-1">Freshness<select className={field} name="freshness" defaultValue={filters.freshness}>
        <option value="">Any freshness</option><option value="current">Current</option><option value="stale">Stale</option><option value="missing">No observation</option>
      </select></label>
      <label className="grid gap-1">Pending proposals<select className={field} name="pending" defaultValue={filters.pending}>
        <option value="">Any</option><option value="yes">Has pending proposals</option><option value="no">No pending proposals</option>
      </select></label>
      <label className="grid gap-1">Area basis<select className={field} name="measurement" defaultValue={filters.measurement}>
        {basis.map(value => <option key={value} value={value}>{label(value)}</option>)}
      </select></label>
      {([["minimumArea","Minimum area (sq ft)"],["maximumArea","Maximum area (sq ft)"],
        ["minimumPrice","Minimum asking price (₹)"],["maximumPrice","Maximum asking price (₹)"]] as const).map(([name, title]) =>
        <label key={name} className="grid gap-1">{title}<input className={field} name={name} type="number" min="0" step="0.01" defaultValue={filters[name]} /></label>
      )}
      <button className={`${field} self-end`}>Apply filters</button>
    </form>

    {inventory.units.length > 0 && (inventory.canPrice || inventory.canAvailability || inventory.canMetadata) && <BulkEditor
      key={pageUrl(page)} organization={organization} project={project} units={inventory.units.slice(0,25)}
      canPrice={inventory.canPrice} canAvailability={inventory.canAvailability} canMetadata={inventory.canMetadata} filters={filters} />}
    {inventory.units.length ? <div className="overflow-x-auto rounded-2xl border border-line">
      <table className="w-full text-left text-sm">
        <thead><tr>{["Unit", "Area (sq ft)", "Recorded asking price", "Availability", "History and proposals"].map(heading =>
          <th key={heading} className="p-3" scope="col">{heading}</th>)}</tr></thead>
        <tbody>{inventory.units.slice(0, 25).map(unit => <tr key={unit.id} className="border-t border-line align-top">
          <td className="p-3"><strong>{unit.unit_number}</strong><p>{unit.configuration}</p>
            <details><summary className="cursor-pointer underline">Unit ID</summary><code className="break-all text-xs">{unit.id}</code></details>
            <p>{[unit.tower, unit.floor_number !== null && `Floor ${unit.floor_number}`].filter(Boolean).join(" · ")}</p></td>
          <td className="p-3"><p>Carpet {formatArea(unit.carpet_sqft)}</p>
            {unit.built_up_sqft !== null && <p>Built-up {formatArea(unit.built_up_sqft)}</p>}
            {unit.saleable_sqft !== null && <p>Saleable {formatArea(unit.saleable_sqft)}</p>}</td>
          <td className="p-3">{unit.asking_price === null ? "No price recorded" : `${formatPrice(unit.asking_price, { compact: false })} total`}
          {unit.basis === "per_sqft" && unit.reported_price != null && <p>{formatPrice(unit.reported_price,{compact:false})} per sq ft · {label(unit.measurement_basis ?? "")}</p>}
          {unit.price_on && <p>{unit.price_on} · {unit.price_source}</p>}</td>
          <td className="p-3"><p>{label(unit.availability)} · {unit.freshness}</p><p>{unit.observed_on ?? "No observation"}</p><p className="break-words">{unit.source}</p></td>
          <td className="min-w-56 p-3"><p>{unit.pending} pending</p>
            {unit.history.length > 0 && <details><summary className="cursor-pointer underline">Recent observations</summary>
              <ul className="mt-2 space-y-2">{unit.history.map(item => <li key={item.id}>{item.observed_on} · {label(item.availability)}
                {item.asking_price !== null && ` · ${formatPrice(item.asking_price, { compact: false })} total`}<p>{item.source}</p></li>)}</ul>
            </details>}
            {inventory.canPrice && <ObservationForm organization={organization} project={project} unit={unit.id} kind="price_observation" />}
            {inventory.canAvailability && <ObservationForm organization={organization} project={project} unit={unit.id} kind="availability_observation" />}
          </td>
        </tr>)}</tbody>
      </table>
    </div> : <p>No units match these filters.</p>}
    <nav className="flex gap-4" aria-label="Inventory pages">
      {page > 0 && <Link className="underline" href={pageUrl(page - 1)}>Previous</Link>}
      {inventory.units.length > 25 && page < 4000 && <Link className="underline" href={pageUrl(page + 1)}>Next</Link>}
    </nav>
  </main>;
}
