import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { Building, ClipboardCheck, Database, History, ShieldCheck, Users } from "lucide-react";
import { authPageHref } from "@/lib/auth/email-link";
import { isDemoDeployment } from "@/lib/deployment";
import {
  cursorSchema, reasonLabels, statusSchema, statuses, views,
  type ListingStatus, type StaffAccess, type WorkspaceView,
} from "@/lib/operations/schema";
import { readWorkspace, staffSession } from "@/lib/operations/server";
import { ReviewForm } from "./review-form";
import { StaffMfa } from "./staff-mfa";
import styles from "./workspace.module.css";
import { StatusBadge } from "@/components/ui/badge";
import { CatalogWorkspace } from "./catalog-workspace";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Command Center", robots: { index: false, follow: false } };
const PAGE_SIZE = 25;
const statusName = { pending: "Pending", approved: "Approved", rejected: "Rejected" };
const icons = { listings: ClipboardCheck, sources: Database, audit: History };
const dateFormat = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata",
});
const numberFormat = new Intl.NumberFormat("en-IN");
const currencyFormat = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });

function titleCase(value: string) {
  return value.replace(/[_-]+/g, " ").replace(/\b\w/g, char => char.toUpperCase());
}

function displayNumber(value: string | null, formatter: Intl.NumberFormat, unit = "") {
  if (!value) return "—";
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? formatter.format(parsed) + unit : "—";
}

function workspaceHref(view: WorkspaceView, status: ListingStatus = "pending", after?: { id: string; created_at: string }) {
  const params = new URLSearchParams({ view });
  if (view === "listings") params.set("status", status);
  if (after) {
    params.set("beforeAt", after.created_at);
    params.set("beforeId", after.id);
  }
  return `/admin?${params}`;
}

function Gate({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className={styles.gate} data-staff-workspace>
      <section className={styles.gateCard}>
        <ShieldCheck aria-hidden="true" size={28} />
        <h1>{title}</h1>
        {children}
        <Link href="/" className={styles.back}>Back to PropIT</Link>
      </section>
    </main>
  );
}

function Shell({ staff, active, children }: {
  staff: StaffAccess; active: WorkspaceView | "developers" | "projects" | "imports" | "data-sources" | "data-quality"; children: ReactNode;
}) {
  return (
    <main className={styles.shell} data-staff-workspace>
      <aside className={styles.sidebar}>
        <div className={styles.brand}>
          <span className={styles.mark}><ShieldCheck aria-hidden="true" size={20} /></span>
          <div><strong>PropIT</strong><span>Command Center</span></div>
        </div>
        <nav aria-label="Staff workspace">
          {staff.permissions.includes("catalog.review") && <Link href="/admin/developer-submissions">Developer submissions</Link>}
          {staff.permissions.includes("media.read") && <Link href="/admin/media">Media Studio</Link>}
          {staff.permissions.includes("documents.read") && <Link href="/admin/documents">Private documents</Link>}
          {staff.permissions.includes("imports.read") && <Link href="/admin/imports" aria-current={active === "imports" ? "page" : undefined}>Data imports</Link>}
          {staff.permissions.includes("sources.read") && <Link href="/admin/data-sources" aria-current={active === "data-sources" ? "page" : undefined}>Data sources</Link>}
          {staff.permissions.includes("quality.read") && <Link href="/admin/data-quality" aria-current={active === "data-quality" ? "page" : undefined}>Data quality</Link>}
          {staff.permissions.includes("catalog.read") && <>
            <Link href="/admin/properties">Properties</Link>
            <Link href="/admin?view=developers" aria-current={active === "developers" ? "page" : undefined}>
              <Users aria-hidden="true" size={18} />Developers
            </Link>
            <Link href="/admin?view=projects" aria-current={active === "projects" ? "page" : undefined}>
              <Building aria-hidden="true" size={18} />Projects
            </Link>
          </>}
          {views.filter(view => staff.permissions.includes(view.permission)).map(view => {
            const Icon = icons[view.key];
            return <Link key={view.key} href={workspaceHref(view.key)} aria-current={active === view.key ? "page" : undefined}>
              <Icon aria-hidden="true" size={18} />{view.name}
            </Link>;
          })}
        </nav>
        <div className={styles.staffRole}>
          <span>Signed in as</span>
          <strong>{titleCase(staff.role)}</strong>
          <form action="/auth/signout" method="post"><button>Sign out</button></form>
        </div>
      </aside>
      <div className={styles.content}>{children}</div>
    </main>
  );
}

function Pagination({ view, status, items, paged }: {
  view: WorkspaceView; status: ListingStatus; items: { id: string; created_at: string }[]; paged: boolean;
}) {
  if (!paged && items.length <= PAGE_SIZE) return null;
  return <nav className={styles.pagination} aria-label="Results pagination">
    {paged && <Link href={workspaceHref(view, status)}>Newest records</Link>}
    {items.length > PAGE_SIZE && <Link href={workspaceHref(view, status, items[PAGE_SIZE - 1])}>Older records</Link>}
  </nav>;
}

export default async function AdminPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (isDemoDeployment()) notFound();

  const session = await staffSession();
  if (session.state === "unconfigured") return <Gate title="Command Center">
    <p>Staff sign-in needs a Supabase connection for this environment.</p>
  </Gate>;
  if (session.state === "anonymous") return <Gate title="Sign in to Command Center">
    <p>Use your assigned PropIT staff account.</p>
    <Link className={styles.primary} href={authPageHref("login", "/admin")}>Staff sign-in</Link>
  </Gate>;
  if (session.state === "forbidden") return <Gate title="Staff access required">
    <p>Ask your PropIT operations administrator to review your access.</p>
  </Gate>;
  if (session.state !== "staff") return <Gate title="Command Center unavailable">
    <p>Staff access could not be checked. Try again in a moment.</p>
    <Link className={styles.primary} href="/admin">Retry</Link>
  </Gate>;
  if (session.staff.requiresMfa) return <Gate title="Verify your staff session"><StaffMfa /></Gate>;

  const params = await searchParams;
  const permitted = views.filter(view => session.staff.permissions.includes(view.permission));
  const catalogView = params.view === "projects" || params.view === "developers"
    ? params.view : params.view === undefined && !permitted.length ? "developers" : null;
  if (catalogView && session.staff.permissions.includes("catalog.read")) {
    const projects = catalogView === "projects";
    const title = projects ? "Projects" : "Developers";
    return <Shell staff={session.staff} active={catalogView}>
      <header className={styles.header}><p>Command Center / {title}</p><h1>{title}</h1></header>
      <CatalogWorkspace session={session} kind={projects ? "project" : "developer"} params={params} />
    </Shell>;
  }
  const selected = permitted.find(view => view.key === params.view) ?? permitted[0];
  if (!selected) return <Gate title="No workspace permissions"><p>Ask your operations administrator to check your role.</p></Gate>;

  const parsedStatus = statusSchema.safeParse(params.status);
  const status = parsedStatus.success ? parsedStatus.data : "pending";
  const parsedCursor = cursorSchema.safeParse({ beforeAt: params.beforeAt, beforeId: params.beforeId });
  const cursor = parsedCursor.success ? parsedCursor.data : undefined;
  const result = await readWorkspace(session, selected.key, status, cursor).catch(() => null);
  const source = result?.view === "sources" ? result.data : null;

  return (
    <Shell staff={session.staff} active={selected.key}>
      <header className={styles.header}>
        <p>Command Center / {selected.name}</p>
        <h1>{selected.name}</h1>
      </header>

      {!result && <section className={styles.empty} role="status">
        <p>This view could not be loaded. Check your connection or staff access.</p>
        <Link className={styles.primary} href={workspaceHref(selected.key, status)}>Retry view</Link>
      </section>}

      {result?.view === "listings" && <>
        <nav className={styles.metrics} aria-label="Filter submissions by status">
          {statuses.map(key => <Link key={key} href={workspaceHref("listings", key)} aria-current={status === key ? "page" : undefined}>
            <span>{statusName[key]}</span>
            <strong>{numberFormat.format(result.data.totals[key])}</strong>
          </Link>)}
        </nav>
        <section aria-labelledby="queue-heading" className={styles.panel}>
          <div className={styles.panelHeading}>
            <h2 id="queue-heading">{statusName[status]} submissions</h2>
            <p>Seller-submitted asking prices and areas. Counts cover all submissions in this environment.</p>
          </div>
          {result.data.items.length ? <ul className={styles.queue}>
            {result.data.items.slice(0, PAGE_SIZE).map(item => {
              const title = item.title || "Untitled submission";
              return <li key={item.id} className={styles.queueItem}>
                <div>
                  <h3>{title}</h3>
                  <p>{[item.locality, item.property_type, item.listing_type].filter((value): value is string => !!value).map(titleCase).join(" · ") || "Listing details unavailable"}</p>
                  <p><time dateTime={item.created_at}>{dateFormat.format(new Date(item.created_at))} IST</time></p>
                  <code title={item.id}>{item.id}</code>
                </div>
                <dl className={styles.facts}>
                  <div><dt>Asking price</dt><dd>{displayNumber(item.asking_price, currencyFormat, item.listing_type === "rent" ? " / mo" : "")}</dd></div>
                  <div><dt>Area</dt><dd>{displayNumber(item.area_sqft, numberFormat, " sq ft")}</dd></div>
                </dl>
                {status === "pending" && session.staff.permissions.includes("listings.review") && <ReviewForm id={item.id} title={title} />}
              </li>;
            })}
          </ul> : <p className={styles.empty}>No {status} submissions on this page.</p>}
          <Pagination view="listings" status={status} items={result.data.items} paged={!!cursor} />
        </section>
      </>}

      {result?.view === "sources" && <section className={styles.panel} aria-label="Published Hyderabad inventory">
        {source ? <>
          <div className={styles.panelHeading}>
            <h2>{source.source}</h2>
            <p>Hyderabad · Snapshot recorded <time dateTime={source.recordedAt}>{dateFormat.format(new Date(source.recordedAt))} IST</time></p>
          </div>
          <dl className={styles.sourceStats}>
            {(["listings", "projects", "developers"] as const).map(key => <div key={key}>
              <dt>{titleCase(key)}</dt>
              <dd>{source[key] === null ? "Unavailable" : numberFormat.format(source[key])}</dd>
            </div>)}
          </dl>
        </> : <div className={styles.empty}><h2>No published Hyderabad catalogue</h2><p>Source details will appear after an approved snapshot is published.</p></div>}
      </section>}

      {result?.view === "audit" && <section className={styles.panel} aria-label="Listing decisions">
        {result.data.items.length ? <div className={styles.tableWrap} tabIndex={0} role="region" aria-label="Review history table">
          <table className={styles.table}>
            <thead><tr><th scope="col">Recorded (IST)</th><th scope="col">Listing</th><th scope="col">Decision</th><th scope="col">Reason</th><th scope="col">Reviewer</th></tr></thead>
            <tbody>{result.data.items.slice(0, PAGE_SIZE).map(event => <tr key={event.id}>
              <td><time dateTime={event.created_at}>{dateFormat.format(new Date(event.created_at))}</time></td>
              <td><code>{event.listing_id}</code></td>
              <td><StatusBadge tone={event.to_status === "approved" ? "success" : "danger"}>{statusName[event.to_status]}</StatusBadge></td>
              <td>{reasonLabels[event.reason]}</td>
              <td><code>{event.actor_id}</code></td>
            </tr>)}</tbody>
          </table>
        </div> : <p className={styles.empty}>No review decisions on this page.</p>}
        <Pagination view="audit" status={status} items={result.data.items} paged={!!cursor} />
      </section>}
    </Shell>
  );
}
