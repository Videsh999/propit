import Link from "next/link";
import { z } from "zod";
import {
  catalogOperationLabels, catalogStatusLabels, reviewOperations, statusActions, type CatalogKind,
} from "@/lib/operations/catalog-schema";
import { readCatalog } from "@/lib/operations/catalog-server";
import { can, type Authorized } from "@/lib/operations/server";
import { publishProject } from "./catalog-actions";
import { CatalogForm } from "./catalog-form";
import { InventoryWorkspace } from "./inventory-workspace";
import styles from "./workspace.module.css";

const date = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata",
});
const pageSchema = z.coerce.number().int().min(0).max(4000);
type Params = Record<string, string | string[] | undefined>;

function link(kind: CatalogKind, params: Record<string, string> = {}) {
  return "/admin?" + new URLSearchParams({ view: kind + "s", ...params });
}

export async function CatalogWorkspace({ session, kind, params }: { session: Authorized; kind: CatalogKind; params: Params }) {
  const id = z.uuid().safeParse(params.id).data ?? null;
  const page = id ? 0 : pageSchema.safeParse(params.page).data ?? 0;
  const writing = can(session, "catalog.write");
  const reviewing = can(session, "catalog.review");
  const creating = writing && params.create === "1";
  const developerId = z.uuid().safeParse(params.developer).data;
  const [response, developerOptions, selectedDeveloper] = await Promise.all([
    readCatalog(session, kind, id, page).catch(() => null),
    kind === "project" && writing && (id || creating)
      ? readCatalog(session, "developer", null, 0).catch(() => null) : null,
    kind === "project" && creating && developerId
      ? readCatalog(session, "developer", developerId, 0).catch(() => null) : null,
  ]);

  if (!response) return <section className={styles.empty} role="status">
    <p>The catalogue workspace is unavailable. Check the environment’s migrations and staff access.</p>
    <Link href={link(kind)}>Reload workspace</Link>
  </section>;

  const developers = (developerOptions?.records ?? []).filter(item => item.status !== "archived").slice(0, 25);
  const selected = selectedDeveloper?.records[0];
  if (selected && selected.status !== "archived" && !developers.some(item => item.id === selected.id)) developers.push(selected);
  if (id) {
    const record = response.records[0];
    if (!record) return <section className={styles.empty}>
      <p>Record unavailable.</p><Link href={link(kind)}>Back to {kind}s</Link>
    </section>;
    const publication = kind==="project"
      ? (await session.database.rpc("admin_project_publication_preview",{project_key:id})).data as {
        eligible:boolean;blockers:string[];draft:{name:string;address:string;location:{lat:number|null;lng:number|null};status:string;description:string};
        published:{slug:string;name:string;address?:string;description:string}|null;currentPublishedRevision:number|null;
        unitCount:number;listingCount:number;approvedMediaCount:number;
        history:{id:number;action:string;revision:number;occurred_at:string}[];
      }|null : null;
    const actions = (kind==="project" && record.status==="submitted" ? ["review" as const,...statusActions[record.status]] : statusActions[record.status]).filter(operation => reviewOperations.includes(operation) ? reviewing : writing);
    return <>
      <p><Link href={link(kind)}>Back to {kind}s</Link></p>
      <section className={styles.panel}>
        <div className={styles.panelHeading}>
          <h2>{record.name}</h2>
          <p>{catalogStatusLabels[record.status]} · Updated {date.format(new Date(record.updated_at))} IST</p>
          {record.legal_name && <p>{record.legal_name}</p>}
          {record.website && <p>{record.website}</p>}
          {record.locality && <p>{record.locality}</p>}
          {record.regulatory_reference && <p>Regulatory reference {record.regulatory_reference}</p>}
          {record.developer_id && <p><Link href={link("developer", { id: record.developer_id })}>{record.developer_name}</Link></p>}
          {record.description && <p>{record.description}</p>}
          {writing && kind === "developer" && record.status !== "archived" &&
            <Link className={styles.primary} href={link("project", { create: "1", developer: record.id })}>Create project for this developer</Link>}
          {actions.map(operation => <details className={styles.review} key={operation + record.revision}>
            <summary>{catalogOperationLabels[operation]}</summary>
            <CatalogForm kind={kind} operation={operation} record={record} developers={developers} />
          </details>)}
        </div>
      </section>
      {publication && <section className={styles.panel}>
        <div className={styles.panelHeading}>
          <h2>Project publication</h2>
          {params.publication && <p role="status">{params.publication==="published" ? "Project publication confirmed."
            : params.publication==="blocked" ? "Publication blocked. Review the requirements below." : "The publication could not be confirmed. Reload and check the revision."}</p>}
          <p>Working revision {record.revision} · {publication.currentPublishedRevision ? `Public revision ${publication.currentPublishedRevision}`
            : publication.published ? "Legacy public catalogue entry" : "No active public version"}</p>
          <p>{publication.unitCount} units on record · {publication.listingCount} public listings · {publication.approvedMediaCount} eligible public media assets</p>
          {publication.published && <Link href={`/project/${publication.published.slug}`}>Open live public project</Link>}
          <details className={styles.review}><summary>Compare publication preview</summary>
            <p>Working: {publication.draft.name} · {publication.draft.address ?? "Address missing"}</p>
            <p>Coordinates: {publication.draft.location.lat ?? "—"}, {publication.draft.location.lng ?? "—"}</p>
            <p>{publication.draft.description}</p>
            {publication.published && <p>Current public version: {publication.published.name} · {publication.published.address ?? "No address"}. {publication.published.description}</p>}
          </details>
          {publication.blockers.length>0 && <ul>{publication.blockers.map(blocker=><li key={blocker}>{blocker}</li>)}</ul>}
          {publication.eligible && record.revision!==publication.currentPublishedRevision && can(session,"catalog.publish") &&
            <form className={styles.form} action={publishProject}>
              <input type="hidden" name="id" value={record.id}/><input type="hidden" name="revision" value={record.revision}/>
              <label><input type="checkbox" required name="confirm"/>Confirm publication of the approved project revision.</label>
              <button className={styles.primary}>Publish project</button>
            </form>}
          {publication.history.length>0 && <ul>{publication.history.map(event=><li key={event.id}>
            {event.action} · Revision {event.revision} · {date.format(new Date(event.occurred_at))} IST
          </li>)}</ul>}
        </div>
      </section>}
      {kind === "project" && <InventoryWorkspace session={session} project={record}
        page={pageSchema.safeParse(params.inventoryPage).data ?? 0} />}
      <section className={styles.empty}>
        <h2>Activity history</h2>
        {response.history.length ? <ul>{response.history.map(event => <li key={event.id}>
          <time dateTime={event.created_at}>{date.format(new Date(event.created_at))} IST</time>
          {" · "}{event.action.replaceAll("_", " ")}{" · "}
          {event.previous_status && catalogStatusLabels[event.previous_status] + " → "}
          {catalogStatusLabels[event.status]}
        </li>)}</ul> : <p>No activity recorded.</p>}
      </section>
    </>;
  }

  if (creating) return <section className={styles.panel}>
    <div className={styles.panelHeading}>
      <h2>New {kind}</h2>
      {kind === "project" && <p>For a developer outside this list, open their record and choose Create project.</p>}
      {kind === "project" && !developers.length
        ? <Link href={link("developer")}>Choose or create a developer first</Link>
        : <CatalogForm kind={kind} operation="create" developerId={selected?.status !== "archived" ? selected?.id : undefined} developers={developers} />}
      <p><Link href={link(kind)}>Cancel</Link></p>
    </div>
  </section>;

  return <>
    {writing && <Link className={styles.primary} href={link(kind, { create: "1" })}>Create {kind}</Link>}
    <section className={styles.panel} aria-label={kind + " records"}>
      {response.records.length ? <ul className={styles.queue}>{response.records.slice(0, 25).map(record =>
        <li className={styles.queueItem} key={record.id}>
          <div><h3><Link href={link(kind, { id: record.id })}>{record.name}</Link></h3>
            <p>{record.legal_name ?? record.developer_name}{record.locality ? " · " + record.locality : ""}</p></div>
          <p>{catalogStatusLabels[record.status]}</p>
        </li>)}</ul> : <p className={styles.empty}>No {kind} records on this page.</p>}
      {(page > 0 || response.records.length > 25) && <nav className={styles.pagination} aria-label="Catalogue pagination">
        {page > 0 && <Link href={link(kind, { page: String(page - 1) })}>Previous page</Link>}
        {page < 4000 && response.records.length > 25 && <Link href={link(kind, { page: String(page + 1) })}>Next page</Link>}
      </nav>}
    </section>
  </>;
}
