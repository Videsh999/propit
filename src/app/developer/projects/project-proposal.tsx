import { ProjectPublicFields, type ProjectPublicDetails } from "@/components/project/project-public-fields";
import { submitDeveloperChange } from "../actions";

type ProjectFields = { name: string; locality: string; description: string; regulatoryReference: string | null; publicDetails?: ProjectPublicDetails };

export function ProjectProposal({ organization, projectId, values, draft }: {
  organization: string; projectId?: string; values?: ProjectFields;
  draft?: { id: string; revision: number; kind: string };
}) {
  const field = "min-h-11 rounded-lg border border-line bg-paper px-3";
  return <form action={submitDeveloperChange} className="grid max-w-2xl gap-3">
    <input type="hidden" name="organization" value={organization} />
    <input type="hidden" name="structured" value="project" />
    <input type="hidden" name="kind" value={draft?.kind ?? (projectId ? "project_revision" : "project")} />
    {projectId && <input type="hidden" name="projectId" value={projectId} />}
    {draft && <><input type="hidden" name="submissionId" value={draft.id} /><input type="hidden" name="revision" value={draft.revision} /></>}
    <label className="grid gap-1">Project name<input className={field} name="name" minLength={2} maxLength={160} required defaultValue={values?.name} /></label>
    <label className="grid gap-1">Locality<input className={field} name="locality" minLength={2} maxLength={160} required defaultValue={values?.locality} /></label>
    <label className="grid gap-1">Regulatory reference<input className={field} name="regulatoryReference" maxLength={120} defaultValue={values?.regulatoryReference ?? ""} /></label>
    <label className="grid gap-1">Description<textarea className={field} name="description" rows={4} maxLength={2000} defaultValue={values?.description} /></label>
    <ProjectPublicFields details={values?.publicDetails} />
    <div className="flex flex-wrap gap-3">
      <button className={field} name="operation" value="save">Save draft</button>
      <button className="min-h-11 rounded-lg bg-accent px-4 text-accent-ink" name="operation" value="submit">Send for review</button>
      {draft && <button className={field} formNoValidate name="operation" value="cancel">Cancel proposal</button>}
    </div>
  </form>;
}
