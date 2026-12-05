"use client";

import { useActionState } from "react";
import { availabilityOptions, type Inventory, type InventoryOperation } from "@/lib/operations/inventory-schema";
import { saveInventory } from "./catalog-actions";
import styles from "./workspace.module.css";

export function InventoryForm({ project, operation, unit, towers = [], floors = [] }: {
  project: string;
  operation: InventoryOperation;
  unit?: string;
  towers?: Inventory["towers"];
  floors?: Inventory["floors"];
}) {
  const [state, action, saving] = useActionState(saveInventory, { message: "" });
  return <form action={action} className={styles.form}>
    <input type="hidden" name="project" value={project} />
    <input type="hidden" name="operation" value={operation} />
    {operation === "tower" && <label>Tower name<input name="name" required maxLength={100} /></label>}
    {operation === "floor" && <>
      <label>Tower
        <select name="towerId" required defaultValue="">
          <option value="" disabled>Select a tower</option>
          {towers.map(tower => <option key={tower.id} value={tower.id}>{tower.name}</option>)}
        </select>
      </label>
      <label>Floor number<input name="floorNumber" type="number" min={-20} max={300} required /></label>
    </>}
    {operation === "unit" && <>
      <label>Floor
        <select name="floorId" defaultValue="">
          <option value="">No floor assignment</option>
          {floors.map(floor => <option key={floor.id} value={floor.id}>{floor.tower_name} · Floor {floor.floor_number}</option>)}
        </select>
      </label>
      <label>Unit number<input name="unitNumber" required maxLength={80} /></label>
      <label>Configuration<input name="configuration" required maxLength={100} /></label>
      <label>Carpet area (sq ft)<input name="carpetSqft" type="number" min={0.01} max={1000000} step={0.01} required /></label>
    </>}
    {operation === "observation" && <>
      <input type="hidden" name="unitId" value={unit} />
      <label>Observed on<input name="observedOn" type="date" required /></label>
      <label>Asking price (₹)<input name="askingPrice" type="number" min={0.01} max={100000000000} step={0.01} required /></label>
      <label>Availability
        <select name="availability" defaultValue="unconfirmed">
          {availabilityOptions.map(status => <option key={status} value={status}>{status.replaceAll("_", " ")}</option>)}
        </select>
      </label>
      <label>Availability and price source<input name="source" required minLength={2} maxLength={240} /></label>
    </>}
    <button className={styles.primary} disabled={saving}>{saving ? "Saving…" : "Save " + operation}</button>
    {state.message && <p role="status">{state.message}</p>}
  </form>;
}
