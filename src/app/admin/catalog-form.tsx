"use client";

import { useActionState } from "react";
import { catalogOperationLabels, type CatalogKind, type CatalogOperation, type CatalogRecord } from "@/lib/operations/catalog-schema";
import { ProjectPublicFields } from "@/components/project/project-public-fields";
import { saveCatalog } from "./catalog-actions";
import styles from "./workspace.module.css";

export function CatalogForm({ kind, operation, record, developerId, developers = [] }: {
  kind: CatalogKind;
  operation: CatalogOperation;
  record?: CatalogRecord;
  developerId?: string;
  developers?: CatalogRecord[];
}) {
  const [state, action, pending] = useActionState(saveCatalog, { message: "" });
  const editsFields = operation === "create" || operation === "edit";
  const linkedDeveloper = record?.developer_id ?? developerId ?? "";
  const linkedDeveloperName = record?.developer_name ?? developers.find(item => item.id === linkedDeveloper)?.name;
  return <form action={action} className={styles.form}>
    <input type="hidden" name="kind" value={kind} />
    <input type="hidden" name="operation" value={operation} />
    {record && <>
      <input type="hidden" name="id" value={record.id} />
      <input type="hidden" name="revision" value={record.revision} />
    </>}
    {editsFields && <>
      <label>{kind === "developer" ? "Brand name" : "Project name"}
        <input name="name" required minLength={2} maxLength={160} defaultValue={record?.name} />
      </label>
      {kind === "developer" ? <>
        <label>Legal company name
          <input name="legalName" required minLength={2} maxLength={240} defaultValue={record?.legal_name} />
        </label>
        <label>Official website
          <input name="website" type="url" maxLength={500} defaultValue={record?.website ?? ""} />
        </label>
      </> : <>
        <label>Developer
          <select name="developerId" required defaultValue={linkedDeveloper}>
            <option value="" disabled>Choose a developer</option>
            {linkedDeveloper && !developers.some(item => item.id === linkedDeveloper) &&
              <option value={linkedDeveloper}>{linkedDeveloperName ?? "Selected developer"}</option>}
            {developers.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
          </select>
        </label>
        <label>Locality
          <input name="locality" required minLength={2} maxLength={160} defaultValue={record?.locality} />
        </label>
        <label>Regulatory reference
          <input name="regulatoryReference" maxLength={120} defaultValue={record?.regulatory_reference ?? ""} />
        </label>
        <ProjectPublicFields details={record?.public_details} />
      </>}
      <label>Description
        <textarea name="description" maxLength={2000} rows={4} defaultValue={record?.description} />
      </label>
      {record?.status === "approved" && <p>Saving returns this approved record to draft for another review.</p>}
    </>}
    {operation==="archive" && <label><input name="confirm" type="checkbox" required />Confirm withdrawal from active discovery.</label>}
    <button className={styles.primary} disabled={pending}>{pending ? "Saving…" : catalogOperationLabels[operation]}</button>
    {state.message && <p role="status">{state.message}</p>}
  </form>;
}
