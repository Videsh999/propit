import Link from "next/link";
import { readInventory } from "@/lib/operations/catalog-server";
import type { CatalogRecord } from "@/lib/operations/catalog-schema";
import { can, type Authorized } from "@/lib/operations/server";
import { InventoryForm } from "./inventory-form";
import styles from "./workspace.module.css";

const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });

export async function InventoryWorkspace({ session, project, page }: { session: Authorized; project: CatalogRecord; page: number }) {
  const data = await readInventory(session, project.id, page).catch(() => null);
  const editing = can(session, "catalog.write") && ["draft", "changes_requested", "approved"].includes(project.status);
  if (!data) return <p className={styles.empty} role="status">Inventory could not be loaded for this project.</p>;

  const path = "/admin?view=projects&id=" + project.id + "&inventoryPage=";
  return <section className={styles.panel} id="inventory">
    <div className={styles.panelHeading}>
      <h2>Unit inventory</h2>
      <p>Records older than 30 days are shown as unconfirmed until fresh evidence is recorded.</p>
      {editing && <>
        <details className={styles.review}><summary>Add tower</summary><InventoryForm project={project.id} operation="tower" /></details>
        {data.towers.length > 0 && <details className={styles.review}><summary>Add floor</summary>
          <InventoryForm project={project.id} operation="floor" towers={data.towers} />
        </details>}
        <details className={styles.review}><summary>Add unit</summary>
          <InventoryForm project={project.id} operation="unit" floors={data.floors} />
        </details>
      </>}
      <details className={styles.review}>
        <summary>Towers and floors</summary>
        {data.towers.length ? <ul>{data.towers.map(tower => <li key={tower.id}>
          {tower.name}
          {data.floors.some(floor => floor.tower_name === tower.name) && <ul>{data.floors
            .filter(floor => floor.tower_name === tower.name)
            .map(floor => <li key={floor.id}>Floor {floor.floor_number}</li>)}</ul>}
        </li>)}</ul> : <p>No towers added.</p>}
      </details>
    </div>
    {data.units.length ? <ul className={styles.queue}>{data.units.slice(0, 25).map(unit => <li className={styles.queueItem} key={unit.id}>
      <div><h3>{unit.unit_number}</h3>
        <p>{unit.tower_name ? `${unit.tower_name} · Floor ${unit.floor_number} · ` : ""}{unit.configuration} · Carpet {unit.carpet_sqft.toLocaleString("en-IN")} sq ft</p>
        <p className="text-sm text-muted">{[["Built-up",unit.built_up_sqft],["Super built-up",unit.super_built_up_sqft],["Saleable",unit.saleable_sqft],["Plot",unit.plot_sqft],["Balcony",unit.balcony_sqft],["Terrace",unit.terrace_sqft]].filter(([,value])=>value!==null).map(([label,value])=>`${label} ${Number(value).toLocaleString("en-IN")} sq ft`).join(" · ")||"No additional area measurements"}</p>
        <p>{unit.availability.replaceAll("_", " ")}{unit.stale && " · Last observation is stale"}</p>
        {unit.history[0] && <p>Last asking price {money.format(unit.history[0].asking_price)} · {unit.history[0].observed_on}</p>}
      </div>
      {unit.history.length > 0 && <details className={styles.review}><summary>Price and availability history</summary>
        <ul>{unit.history.map(entry => <li key={entry.id}>
          <time dateTime={entry.observed_on}>{entry.observed_on}</time>
          {" · "}{money.format(entry.asking_price)}{" · "}{entry.availability.replaceAll("_", " ")}{" · "}{entry.source}
        </li>)}</ul>
      </details>}
      {editing && <details className={styles.review}><summary>Record price and availability</summary>
        <InventoryForm project={project.id} operation="observation" unit={unit.id} />
      </details>}
    </li>)}</ul> : <p className={styles.empty}>No units on this page.</p>}
    {(page > 0 || data.units.length > 25) && <nav className={styles.pagination} aria-label="Inventory pagination">
      {page > 0 && <Link href={path + (page - 1) + "#inventory"}>Previous units</Link>}
      {page < 4000 && data.units.length > 25 && <Link href={path + (page + 1) + "#inventory"}>More units</Link>}
    </nav>}
  </section>;
}
