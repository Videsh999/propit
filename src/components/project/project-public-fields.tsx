export type ProjectPublicDetails = {
  address?: string;
  lat?: number;
  lng?: number;
  sourceReference?: string;
  constructionStatus?: string;
  possessionDate?: string;
  observedOn?: string;
  phases?: string[];
  towers?: string[];
  configurations?: string[];
  amenities?: string[];
  carpetRange?: [number, number];
  builtUpRange?: [number, number];
  saleableRange?: [number, number];
};

export function ProjectPublicFields({details = {}}: {details?: ProjectPublicDetails}) {
  return <fieldset className="grid gap-3 rounded-xl border border-line p-3">
    <legend className="px-1 font-semibold">Public project information</legend>
    <p className="text-sm text-muted">The address, coordinates and a private source reference are required for publication.</p>
    <label className="grid gap-1">Public address<input name="projectAddress" maxLength={240} defaultValue={details.address} /></label>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="grid gap-1">Latitude<input name="projectLatitude" type="number" step="any" min={-90} max={90} defaultValue={details.lat} /></label>
      <label className="grid gap-1">Longitude<input name="projectLongitude" type="number" step="any" min={-180} max={180} defaultValue={details.lng} /></label>
      <label className="grid gap-1">Construction status<select name="projectConstruction" defaultValue={details.constructionStatus ?? "unknown"}>
        <option value="unknown">Unknown</option><option value="upcoming">Upcoming</option><option value="new_launch">New launch</option>
        <option value="under_construction">Under construction</option><option value="ready">Ready</option>
      </select></label>
      <label className="grid gap-1">Expected possession<input name="projectPossession" type="date" defaultValue={details.possessionDate} /></label>
      <label className="grid gap-1">Source observed on<input name="projectObservedOn" type="date" defaultValue={details.observedOn} /></label>
      <label className="grid gap-1">Private source reference<input name="projectSource" maxLength={500} defaultValue={details.sourceReference} /></label>
    </div>
    {([["phases","Phases"],["towers","Towers"],["configurations","Configurations"],["amenities","Amenities"]] as const).map(([key,label]) =>
      <label className="grid gap-1" key={key}>{label} (one per line)<textarea name={`project-${key}`} rows={2} maxLength={6000} defaultValue={details[key]?.join("\n")} /></label>
    )}
    {([["carpetRange","Carpet"],["builtUpRange","Built-up"],["saleableRange","Saleable"]] as const).map(([key,label]) =>
      <div className="grid gap-3 sm:grid-cols-2" key={key}>
        <label className="grid gap-1">Minimum {label.toLowerCase()} area (sq ft)<input name={`${key}Min`} type="number" min="0.01" max="1000000" step="0.01" defaultValue={details[key]?.[0]} /></label>
        <label className="grid gap-1">Maximum {label.toLowerCase()} area (sq ft)<input name={`${key}Max`} type="number" min="0.01" max="1000000" step="0.01" defaultValue={details[key]?.[1]} /></label>
      </div>
    )}
  </fieldset>;
}
