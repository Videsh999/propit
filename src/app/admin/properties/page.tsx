import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { isDemoDeployment } from "@/lib/deployment";
import { can, staffSession } from "@/lib/operations/server";
import { actionsByStatus, operationLabel, propertyOptionsSchema, propertyWorkspaceSchema } from "@/lib/operations/property-schema";
import { PropertyForm } from "./form";
import styles from "../workspace.module.css";

export const metadata = {title:"Property management",robots:{index:false,follow:false}};
const path="/admin/properties";
const paging=z.coerce.number().int().min(0).max(4000);

export default async function StaffProperties({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}) {
  if (isDemoDeployment()) notFound();
  const session=await staffSession();
  if (session.state!=="staff" || !can(session,"catalog.read")) return <main data-staff-workspace className={styles.gate}>
    <section className={styles.gateCard}><h1>Property management</h1>
      <p>Verified staff access is required.</p><Link href="/admin">Open Command Center</Link>
    </section>
  </main>;

  const params=await searchParams;
  const id=z.uuid().safeParse(params.id).data ?? null;
  const project=z.uuid().safeParse(params.project).data ?? null;
  const page=paging.safeParse(params.page).data ?? 0;
  const writing=can(session,"catalog.write");
  const reviewing=can(session,"catalog.review");
  const publishing=can(session,"catalog.publish");
  const response=await session.database.rpc("admin_property_workspace",{record_id:id,page_offset:id ? 0 : page*25});
  const data=propertyWorkspaceSchema.safeParse(response.data).data;
  const record=id ? data?.records[0] : undefined;
  const selected=record?.project_id ?? project;
  const selectingProject=writing && !id && params.create==="1" && !project;
  const options=writing && (selected || selectingProject)
    ? propertyOptionsSchema.safeParse((await session.database.rpc("admin_property_options",{
      selected_project:selected,page_offset:selectingProject ? page*25 : (paging.safeParse(params.units).data ?? 0)*25,
    })).data).data : undefined;
  const unitsPage=paging.safeParse(params.units).data ?? 0;
  const currentHref=record ? path+"?id="+record.id : path+"?create=1&project="+project;
  return <main data-staff-workspace className={styles.propertyWorkspace}>
    <div className={styles.content}>
      <Link href="/admin">Command Center</Link>
      <header className={styles.header}><h1>Property management</h1></header>
      {!data ? <p role="status">The property workspace is unavailable. Check the environment’s migrations.</p> : <>
        {(id || params.create==="1") && <p><Link href={path}>All properties</Link></p>}
        {record ? <section className={styles.panel}><div className={styles.panelHeading}>
          <h2>{record.title}</h2>
          <p>{record.project_name} · {record.developer_name}</p>
          <p>{record.status.replaceAll("_"," ")} · Revision {record.revision}
            {record.published_revision!==null && " · Public revision "+record.published_revision}</p>
          {record.published_revision!==null && <Link href={"/property/propit-"+record.id}>View public listing</Link>}
          <details className={styles.review}><summary>Preview current revision</summary>
            <p>{record.address} · {record.latitude}, {record.longitude}</p>
            <p>₹{record.price.toLocaleString("en-IN")}{record.listing_type==="rent" && " per month"} · {record.area} sq ft</p>
            <p>{record.bedrooms} bedrooms · {record.bathrooms} bathrooms · Available {record.available_on}</p>
            <p>{record.description}</p><p>{record.amenities.join(", ")}</p>
          </details>
          {actionsByStatus[record.status].filter(op => {
            if(op==="edit" || op==="submit") return writing;
            if(op==="publish" || (op==="archive" && record.published_revision!==null)) return reviewing && publishing;
            return reviewing;
          }).map(op=><details className={styles.review} key={op+record.revision}>
            <summary>{operationLabel[op]}</summary>
            <PropertyForm operation={op} record={record} units={options?.units.slice(0,25)}/>
          </details>)}
          <h2>Activity history</h2>
          <ul>{data.history.map(item=><li key={item.id}>
            {item.action.replaceAll("_"," ")} · revision {item.revision} · <time dateTime={item.created_at}>{item.created_at.slice(0,10)}</time>
          </li>)}</ul>
        </div></section> : id ? <p>Property unavailable.</p> : writing && params.create==="1" ? <section className={styles.panel}>
          <div className={styles.panelHeading}><h2>New property draft</h2>
            {project ? <PropertyForm operation="create" project={project} units={options?.units.slice(0,25)}/> :
              options?.projects.length ? <ul>{options.projects.slice(0,25).map(row=><li key={row.id}>
                <Link href={path+"?create=1&project="+row.id}>{row.name} · {row.developer_name}</Link>
              </li>)}</ul> : <p>No approved projects on this page.</p>}
          </div>
        </section> : <>
          {writing && <Link className={styles.primary} href={path+"?create=1"}>Create property draft</Link>}
          {data.records.length ? <ul className={styles.queue}>{data.records.slice(0,25).map(row=><li className={styles.queueItem} key={row.id}>
            <Link href={path+"?id="+row.id}>{row.title}</Link><span>{row.status.replaceAll("_"," ")}</span>
          </li>)}</ul> : <p>No properties on this page.</p>}
        </>}
        {selected && (unitsPage>0 || (options?.units.length ?? 0)>25) && <nav className={styles.pagination} aria-label="Unit picker pages">
          {unitsPage>0 && <Link href={currentHref+"&units="+(unitsPage-1)}>Previous units</Link>}
          {unitsPage<4000 && (options?.units.length ?? 0)>25 && <Link href={currentHref+"&units="+(unitsPage+1)}>More units</Link>}
        </nav>}
        {!id && !project && (page>0 || (selectingProject ? options?.projects.length ?? 0 : data.records.length)>25) &&
          <nav className={styles.pagination} aria-label="Record pages">
            {page>0 && <Link href={path+"?"+(selectingProject ? "create=1&" : "")+"page="+(page-1)}>Previous page</Link>}
            {page<4000 && (selectingProject ? options?.projects.length ?? 0 : data.records.length)>25 &&
              <Link href={path+"?"+(selectingProject ? "create=1&" : "")+"page="+(page+1)}>Next page</Link>}
          </nav>}
      </>}
    </div>
  </main>;
}
