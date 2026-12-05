import { z } from "zod";

export const importTypes = ["developers", "projects", "phases", "towers", "floors", "units", "properties", "price_observations", "availability_observations", "amenities", "localities"] as const;
export type ImportType = typeof importTypes[number];
export type ImportField = { key: string; label: string; type: string; required: boolean; aliases: string[] };

export const importFields: Record<ImportType, ImportField[]> = {
  developers: [
    { key: "external_id", label: "Source record ID", type: "text", required: false, aliases: ["external id", "builder id", "developer code"] },
    { key: "brand_name", label: "Developer brand name", type: "text", required: true, aliases: ["brand name", "developer", "developer name", "builder", "builder name", "name"] },
    { key: "legal_name", label: "Legal name", type: "text", required: true, aliases: ["legal name", "company legal name", "registered name"] },
    { key: "website", label: "HTTPS website", type: "URL", required: false, aliases: ["website", "web site", "url"] },
    { key: "description", label: "Description", type: "text", required: false, aliases: ["description", "about"] },
    { key: "source_reference", label: "Source reference", type: "text", required: false, aliases: ["source", "source reference", "reference"] },
  ],
  projects: [
    { key: "external_id", label: "Source record ID", type: "text", required: false, aliases: ["external id", "project code"] },
    { key: "developer_id", label: "PropIT developer ID", type: "UUID", required: true, aliases: ["developer id", "builder id"] },
    { key: "project_name", label: "Project name", type: "text", required: true, aliases: ["project", "project name", "name"] },
    { key: "locality", label: "Locality", type: "text", required: true, aliases: ["locality", "area", "neighborhood"] },
    { key: "rera_reference", label: "Regulatory reference", type: "text", required: false, aliases: ["rera", "rera number", "rera reference"] },
    { key: "description", label: "Description", type: "text", required: false, aliases: ["description", "about"] },
    { key: "source_reference", label: "Source reference", type: "text", required: false, aliases: ["source", "source reference", "reference"] },
  ],
  phases: [
    { key: "external_id", label: "Source record ID", type: "text", required: false, aliases: ["external id", "phase code"] },
    { key: "project_id", label: "PropIT project ID", type: "UUID", required: true, aliases: ["project id", "project uuid"] },
    { key: "phase_name", label: "Phase name", type: "text", required: true, aliases: ["phase", "phase name", "stage"] },
    { key: "source_reference", label: "Source reference", type: "text", required: true, aliases: ["source", "source reference", "reference"] },
  ],
  towers: [
    { key: "external_id", label: "Source record ID", type: "text", required: false, aliases: ["external id", "tower code"] },
    { key: "project_id", label: "PropIT project ID", type: "UUID", required: true, aliases: ["project id", "project uuid"] },
    { key: "tower_identifier", label: "Tower identifier", type: "text", required: true, aliases: ["tower", "tower name", "block"] },
    { key: "source_reference", label: "Source reference", type: "text", required: true, aliases: ["source", "source reference", "reference"] },
  ],
  floors: [
    { key: "external_id", label: "Source record ID", type: "text", required: false, aliases: ["external id", "floor code"] },
    { key: "project_id", label: "PropIT project ID", type: "UUID", required: true, aliases: ["project id", "project uuid"] },
    { key: "tower_identifier", label: "Tower identifier", type: "text", required: true, aliases: ["tower", "tower name", "block"] },
    { key: "floor_identifier", label: "Floor number", type: "integer", required: true, aliases: ["floor", "floor number", "level"] },
    { key: "source_reference", label: "Source reference", type: "text", required: true, aliases: ["source", "source reference", "reference"] },
  ],
  units: [
    { key: "external_id", label: "Source record ID", type: "text", required: false, aliases: ["external id", "unit code"] },
    { key: "project_id", label: "PropIT project ID", type: "UUID", required: true, aliases: ["project id", "propit project id"] },
    { key: "tower_identifier", label: "Tower identifier", type: "text", required: true, aliases: ["tower", "tower name", "tower identifier", "block"] },
    { key: "floor_identifier", label: "Floor number", type: "integer", required: true, aliases: ["floor", "floor number", "level"] },
    { key: "unit_number", label: "Unit number", type: "text", required: true, aliases: ["flat number", "unit number", "unit", "flat no"] },
    { key: "configuration", label: "Configuration", type: "configuration", required: true, aliases: ["configuration", "bhk", "bedrooms", "unit type"] },
    { key: "carpet_area", label: "Carpet area", type: "area + unit", required: true, aliases: ["carpet area", "area", "apartment size"] },
    { key: "area_unit", label: "Carpet area unit", type: "unit", required: true, aliases: ["area unit", "unit of area"] },
    { key: "asking_price", label: "Total asking price", type: "currency + amount", required: true, aliases: ["asking price", "total price", "price"] },
    { key: "currency", label: "Currency", type: "currency", required: true, aliases: ["currency", "price currency"] },
    { key: "availability_status", label: "Availability status", type: "status", required: true, aliases: ["availability", "availability status", "status"] },
    { key: "observation_date", label: "Observation date (YYYY-MM-DD)", type: "date", required: true, aliases: ["observation date", "date observed", "updated on"] },
    { key: "source_reference", label: "Source reference", type: "text", required: true, aliases: ["source", "source reference", "reference"] },
  ],
  properties: [
    { key: "external_id", label: "Source record ID", type: "text", required: false, aliases: ["external id", "listing id"] },
    { key: "project_id", label: "PropIT project ID", type: "UUID", required: true, aliases: ["project id", "project uuid"] },
    { key: "unit_id", label: "PropIT unit ID", type: "UUID", required: false, aliases: ["unit id", "unit uuid"] },
    { key: "title", label: "Property title", type: "text", required: true, aliases: ["title", "property title"] },
    { key: "address", label: "Address", type: "text", required: true, aliases: ["address", "full address"] },
    { key: "latitude", label: "Latitude", type: "decimal", required: true, aliases: ["latitude", "lat"] },
    { key: "longitude", label: "Longitude", type: "decimal", required: true, aliases: ["longitude", "lng", "lon"] },
    { key: "price", label: "Total asking price", type: "currency + amount", required: true, aliases: ["price", "asking price", "total price"] },
    { key: "currency", label: "Currency", type: "currency", required: true, aliases: ["currency", "price currency"] },
    { key: "area", label: "Carpet area", type: "area + unit", required: true, aliases: ["carpet area"] },
    { key: "area_unit", label: "Area unit", type: "unit", required: true, aliases: ["area unit", "unit of area"] },
    { key: "bedrooms", label: "Bedrooms", type: "integer", required: true, aliases: ["bedrooms", "beds"] },
    { key: "bathrooms", label: "Bathrooms", type: "integer", required: true, aliases: ["bathrooms", "baths"] },
    { key: "listing_type", label: "Transaction type", type: "buy or rent", required: true, aliases: ["transaction type", "listing type", "intent"] },
    { key: "property_type", label: "Property type", type: "property type", required: true, aliases: ["property type", "type"] },
    { key: "possession", label: "Construction / possession", type: "possession", required: true, aliases: ["possession", "construction status"] },
    { key: "available_on", label: "Possession date", type: "date", required: true, aliases: ["available on", "possession date"] },
    { key: "image_url", label: "Approved image URL", type: "HTTPS URL", required: true, aliases: ["image url", "cover image"] },
    { key: "description", label: "Description", type: "text", required: false, aliases: ["description", "details"] },
    { key: "source_reference", label: "Source reference", type: "text", required: true, aliases: ["source", "source reference", "reference"] },
  ],
  price_observations: [
    { key: "unit_id", label: "PropIT unit ID", type: "UUID", required: true, aliases: ["unit id", "unit uuid"] },
    { key: "asking_price", label: "Price amount", type: "currency + amount", required: true, aliases: ["asking price", "price", "rate"] },
    { key: "currency", label: "Currency", type: "currency", required: true, aliases: ["currency", "price currency"] },
    { key: "price_basis", label: "Price basis", type: "total or per sqft", required: true, aliases: ["price basis", "basis", "rate basis"] },
    { key: "area_basis", label: "Area basis", type: "carpet", required: false, aliases: ["area basis"] },
    { key: "observation_date", label: "Observation date", type: "date", required: true, aliases: ["observation date", "date observed", "effective date"] },
    { key: "source_reference", label: "Source reference", type: "text", required: true, aliases: ["source", "source reference", "reference"] },
  ],
  availability_observations: [
    { key: "unit_id", label: "PropIT unit ID", type: "UUID", required: true, aliases: ["unit id", "unit uuid"] },
    { key: "availability_status", label: "Availability status", type: "status", required: true, aliases: ["availability", "availability status", "status"] },
    { key: "observation_date", label: "Observation date", type: "date", required: true, aliases: ["observation date", "date observed"] },
    { key: "source_reference", label: "Source reference", type: "text", required: true, aliases: ["source", "source reference", "reference"] },
  ],
  amenities: [
    { key: "project_id", label: "PropIT project ID", type: "UUID", required: true, aliases: ["project id", "project uuid"] },
    { key: "amenity_name", label: "Amenity", type: "text", required: true, aliases: ["amenity", "amenity name", "facility"] },
    { key: "category", label: "Category", type: "text", required: false, aliases: ["category", "amenity category"] },
    { key: "source_reference", label: "Source reference", type: "text", required: true, aliases: ["source", "source reference", "reference"] },
  ],
  localities: [
    { key: "locality_name", label: "Locality name", type: "text", required: true, aliases: ["locality", "locality name", "neighborhood"] },
    { key: "city", label: "City", type: "text", required: true, aliases: ["city"] },
    { key: "latitude", label: "Latitude", type: "decimal", required: false, aliases: ["latitude", "lat"] },
    { key: "longitude", label: "Longitude", type: "decimal", required: false, aliases: ["longitude", "lng", "lon"] },
    { key: "source_reference", label: "Source reference", type: "text", required: true, aliases: ["source", "source reference", "reference"] },
  ],
};

const uuid = z.uuid();
const supportedAvailability: Record<string, string> = {
  available: "available", availability: "available", reserved: "reserved", sold: "sold", rented: "rented",
  blocked: "blocked", "under negotiation": "under_negotiation", under_negotiation: "under_negotiation", unconfirmed: "unconfirmed",
};

export function suggestMappings(type: ImportType, headers: string[]): Record<string, string> {
  const result: Record<string, string> = {};
  const normalizedHeaders = headers.map(header => ({ header, key: normalizeKey(header) }));
  for (const field of importFields[type]) {
    const exact = normalizedHeaders.find(item => item.key === normalizeKey(field.key));
    const alias = normalizedHeaders.find(item => field.aliases.some(value => item.key === normalizeKey(value)));
    const found = exact ?? alias;
    if (found && !Object.values(result).includes(found.header)) result[field.key] = found.header;
  }
  return result;
}

export function normalizeKey(value: string) {
  return value.normalize("NFKC").trim().toLocaleLowerCase("en-US").replace(/[._-]+/g, " ").replace(/\s+/g, " ");
}

export function normalizeConfiguration(input: string): string {
  const value = input.normalize("NFKC").trim();
  const match = value.match(/^(\d+(?:\.\d+)?)\s*(?:bhk|[- ]?\s*bed\s*room(?:\s+apartment)?s?)$/i);
  if (!match) return value;
  const number = Number(match[1]);
  if (!Number.isFinite(number) || number <= 0 || number > 20) return value;
  return `${number} BHK`;
}

export function normalizeMoney(input: string, currency: string): number {
  if (currency.trim().toUpperCase() !== "INR") throw new Error("Only explicitly selected INR is supported for these imports.");
  const value = input.normalize("NFKC").trim().replace(/[₹,\s]/g, "").replace(/^INR/i, "");
  const match = value.match(/^([0-9]+(?:\.[0-9]+)?)(cr|crore|lakh|lac)?$/i);
  if (!match) throw new Error("Enter a numeric INR amount, with an optional lakh or crore suffix.");
  const amount = Number(match[1]);
  const multiplier = /^(cr|crore)$/i.test(match[2] ?? "") ? 10_000_000 : /^(lakh|lac)$/i.test(match[2] ?? "") ? 100_000 : 1;
  const result = amount * multiplier;
  if (!Number.isSafeInteger(Math.round(result)) || result <= 0 || result > 100_000_000_000) throw new Error("The INR amount is outside the supported range.");
  return Math.round(result * 100) / 100;
}

export const areaToSquareFeet: Record<string, number> = {
  sqft: 1, "sq ft": 1, "square feet": 1, ft2: 1, sqm: 10.7639104167097, "sq m": 10.7639104167097, "square meters": 10.7639104167097,
  sqyd: 9, "sq yd": 9, "square yards": 9, acre: 43560, acres: 43560,
};
export function normalizeArea(input: string, unit: string): number {
  const amount = Number(input.normalize("NFKC").trim().replaceAll(",", ""));
  const factor = areaToSquareFeet[normalizeKey(unit)];
  if (!Number.isFinite(amount) || amount <= 0 || !factor) throw new Error("Enter a positive carpet area and choose square feet, square meters, square yards, or acres.");
  const result = amount * factor;
  if (result > 1_000_000) throw new Error("Area exceeds the supported maximum.");
  return Math.round(result * 100) / 100;
}

export function normalizeDate(input: string, format: "ISO" | "DMY" | "MDY" = "ISO"): string {
  const value = input.trim();
  let year: number, month: number, day: number;
  if (format === "ISO") {
    const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) throw new Error("Use YYYY-MM-DD or choose an explicit date format.");
    [, year, month, day] = [match[0], Number(match[1]), Number(match[2]), Number(match[3])];
  } else {
    const match = value.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
    if (!match) throw new Error("The date does not match the selected format.");
    year = Number(match[3]); month = Number(format === "DMY" ? match[2] : match[1]); day = Number(format === "DMY" ? match[1] : match[2]);
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) throw new Error("Enter a real calendar date.");
  const canonical = `${year.toString().padStart(4, "0")}-${month.toString().padStart(2, "0")}-${day.toString().padStart(2, "0")}`;
  if (canonical > new Date().toISOString().slice(0, 10)) throw new Error("Observation dates cannot be in the future.");
  return canonical;
}

export type ValidatedRow = { rowNumber: number; raw: Record<string, string>; values: Record<string, unknown>; issues: Array<{ field: string; message: string; severity: "error" | "warning" }> };

export function transformRows(type: ImportType, rows: Record<string, string>[], mapping: Record<string, string>, options: { dateFormat?: "ISO" | "DMY" | "MDY"; boundDeveloperId?: string; boundProjectId?: string } = {}): ValidatedRow[] {
  return rows.map((raw, index) => {
    const issues: ValidatedRow["issues"] = [];
    const get = (field: string) => mapping[field] ? (raw[mapping[field]] ?? "").normalize("NFKC").trim() : "";
    const required = (field: string, label: string) => {
      const value = get(field);
      if (!value) issues.push({ field, message: `${label} is required.`, severity: "error" });
      return value;
    };
    const values: Record<string, unknown> = { externalId: get("external_id") || null, sourceReference: get("source_reference") };
    if (type === "developers") {
      values.name = required("brand_name", "Brand name"); values.legalName = required("legal_name", "Legal name");
      values.website = get("website"); values.description = get("description");
      if (values.website && !/^https:\/\//i.test(String(values.website))) issues.push({ field: "website", message: "Website must use HTTPS.", severity: "error" });
      if (String(values.name).length > 160 || String(values.legalName).length > 240 || String(values.description).length > 2000) issues.push({ field: "name", message: "Developer fields exceed the supported length.", severity: "error" });
    } else if (type === "projects") {
      const developerId = options.boundDeveloperId ?? required("developer_id", "PropIT developer ID");
      const projectName = required("project_name", "Project name");
      const locality = required("locality", "Locality");
      if (developerId && !uuid.safeParse(developerId).success) issues.push({ field: "developer_id", message: "Use the PropIT UUID for an existing developer.", severity: "error" });
      values.developerId = developerId; values.name = projectName; values.locality = locality;
      values.regulatoryReference = get("rera_reference"); values.description = get("description");
      if (String(projectName).length > 160 || String(locality).length > 160 || String(values.regulatoryReference).length > 120 || String(values.description).length > 2000) issues.push({ field: "project_name", message: "Project fields exceed the supported length.", severity: "error" });
    } else if (type === "units") {
      const projectId = options.boundProjectId ?? required("project_id", "PropIT project ID");
      if (projectId && !uuid.safeParse(projectId).success) issues.push({ field: "project_id", message: "Use the PropIT UUID for an existing project.", severity: "error" });
      const towerName = required("tower_identifier", "Tower identifier");
      const floorText = required("floor_identifier", "Floor number");
      const unitNumber = required("unit_number", "Unit number");
      const configuration = required("configuration", "Configuration");
      const area = required("carpet_area", "Carpet area"); const unit = required("area_unit", "Area unit");
      const price = required("asking_price", "Total asking price"); const currency = required("currency", "Currency");
      const availability = required("availability_status", "Availability status"); const date = required("observation_date", "Observation date");
      const source = required("source_reference", "Source reference");
      const floorNumber = Number(floorText);
      if (!Number.isInteger(floorNumber) || floorNumber < -20 || floorNumber > 300) issues.push({ field: "floor_identifier", message: "Floor must be an integer from -20 to 300.", severity: "error" });
      if (towerName.length > 100 || unitNumber.length > 80) issues.push({ field: "unit_number", message: "Tower or unit identifier is too long.", severity: "error" });
      values.projectId = projectId; values.towerName = towerName; values.floorNumber = floorNumber; values.unitNumber = unitNumber;
      values.configuration = normalizeConfiguration(configuration);
      if (String(values.configuration).length > 100) issues.push({ field: "configuration", message: "Configuration is too long.", severity: "error" });
      try { values.carpetSqft = normalizeArea(area, unit); } catch (error) { issues.push({ field: "carpet_area", message: error instanceof Error ? error.message : "Invalid area.", severity: "error" }); }
      try { values.askingPrice = normalizeMoney(price, currency); } catch (error) { issues.push({ field: "asking_price", message: error instanceof Error ? error.message : "Invalid amount.", severity: "error" }); }
      const canonicalAvailability = supportedAvailability[normalizeKey(availability)];
      if (!canonicalAvailability) issues.push({ field: "availability_status", message: "Select a supported availability status.", severity: "error" });
      values.availability = canonicalAvailability;
      try { values.observedOn = normalizeDate(date, options.dateFormat); } catch (error) { issues.push({ field: "observation_date", message: error instanceof Error ? error.message : "Invalid date.", severity: "error" }); }
      values.source = source;
    } else if (["phases", "towers", "floors", "amenities"].includes(type)) {
      const projectId = required("project_id", "PropIT project ID");
      if (projectId && !uuid.safeParse(projectId).success) issues.push({ field: "project_id", message: "Use the PropIT UUID for an existing project.", severity: "error" });
      values.projectId = projectId;
      values.source = required("source_reference", "Source reference");
      if (type === "phases") values.name = required("phase_name", "Phase name");
      if (type === "towers") values.name = required("tower_identifier", "Tower identifier");
      if (type === "floors") {
        values.towerName = required("tower_identifier", "Tower identifier");
        const floor = Number(required("floor_identifier", "Floor number"));
        values.floorNumber = floor;
        if (!Number.isInteger(floor) || floor < -20 || floor > 300) issues.push({ field: "floor_identifier", message: "Floor must be an integer from -20 to 300.", severity: "error" });
      }
      if (type === "amenities") { values.name = required("amenity_name", "Amenity name"); values.category = get("category"); }
    } else if (type === "localities") {
      values.name = required("locality_name", "Locality name"); values.city = required("city", "City"); values.source = required("source_reference", "Source reference");
      const latitude = get("latitude"), longitude = get("longitude");
      if (Boolean(latitude) !== Boolean(longitude)) issues.push({ field: "latitude", message: "Provide both coordinates or leave both blank.", severity: "error" });
      if (latitude && longitude) {
        const lat = Number(latitude), lng = Number(longitude); values.latitude = lat; values.longitude = lng;
        if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) issues.push({ field: "latitude", message: "Coordinates are outside valid latitude/longitude ranges.", severity: "error" });
      }
    } else if (type === "price_observations" || type === "availability_observations") {
      const unitId = required("unit_id", "PropIT unit ID");
      if (unitId && !uuid.safeParse(unitId).success) issues.push({ field: "unit_id", message: "Use the PropIT UUID for an existing unit.", severity: "error" });
      values.unitId = unitId; values.source = required("source_reference", "Source reference");
      const date = required("observation_date", "Observation date");
      try { values.observedOn = normalizeDate(date, options.dateFormat); } catch (error) { issues.push({ field: "observation_date", message: error instanceof Error ? error.message : "Invalid date.", severity: "error" }); }
      if (type === "price_observations") {
        const basis = normalizeKey(required("price_basis", "Price basis"));
        values.priceBasis = ["per sqft", "per square foot", "per sq ft", "sqft"].includes(basis) ? "per_sqft" : basis === "total" || basis === "total price" ? "total" : "invalid";
        if (values.priceBasis === "invalid") issues.push({ field: "price_basis", message: "Choose total or per square foot explicitly.", severity: "error" });
        const areaBasis = normalizeKey(get("area_basis")); values.areaBasis = areaBasis;
        if (values.priceBasis === "per_sqft" && !["carpet", "carpet area"].includes(areaBasis)) issues.push({ field: "area_basis", message: "Per-square-foot updates must explicitly use carpet area; other area bases are not stored in the unit schema.", severity: "error" });
        try { values.askingPrice = normalizeMoney(required("asking_price", "Price amount"), required("currency", "Currency")); } catch (error) { issues.push({ field: "asking_price", message: error instanceof Error ? error.message : "Invalid amount.", severity: "error" }); }
      } else {
        const availability = required("availability_status", "Availability status");
        values.availability = supportedAvailability[normalizeKey(availability)];
        if (!values.availability) issues.push({ field: "availability_status", message: "Select a supported availability status.", severity: "error" });
      }
      if (String(values.source).length > 240) issues.push({ field: "source_reference", message: "Observation sources must be 240 characters or fewer.", severity: "error" });
    } else if (type === "properties") {
      const projectId = required("project_id", "PropIT project ID"), unitId = get("unit_id");
      if (!uuid.safeParse(projectId).success) issues.push({ field: "project_id", message: "Use the PropIT UUID for an existing project.", severity: "error" });
      if (unitId && !uuid.safeParse(unitId).success) issues.push({ field: "unit_id", message: "Use a PropIT unit UUID or leave this optional field blank.", severity: "error" });
      values.projectId = projectId; values.unitId = unitId || null; values.title = required("title", "Property title"); values.address = required("address", "Address");
      const lat = Number(required("latitude", "Latitude")), lng = Number(required("longitude", "Longitude"));
      values.latitude = lat; values.longitude = lng;
      if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) issues.push({ field: "latitude", message: "Coordinates are outside valid latitude/longitude ranges.", severity: "error" });
      try { values.price = normalizeMoney(required("price", "Total asking price"), required("currency", "Currency")); } catch (error) { issues.push({ field: "price", message: error instanceof Error ? error.message : "Invalid amount.", severity: "error" }); }
      try { values.area = normalizeArea(required("area", "Property area"), required("area_unit", "Area unit")); } catch (error) { issues.push({ field: "area", message: error instanceof Error ? error.message : "Invalid area.", severity: "error" }); }
      values.bedrooms = Number(required("bedrooms", "Bedrooms")); values.bathrooms = Number(required("bathrooms", "Bathrooms"));
      if (![values.bedrooms, values.bathrooms].every(value => Number.isInteger(value) && Number(value) >= 0 && Number(value) <= 100)) issues.push({ field: "bedrooms", message: "Bedrooms and bathrooms must be integers between 0 and 100.", severity: "error" });
      values.listingType = normalizeKey(required("listing_type", "Transaction type"));
      if (!(["buy", "rent"].includes(String(values.listingType)))) issues.push({ field: "listing_type", message: "Choose buy or rent.", severity: "error" });
      values.propertyType = normalizeKey(required("property_type", "Property type")).replaceAll(" ", "_");
      if (!["apartment", "villa", "plot", "independent_house", "penthouse", "farmhouse", "commercial"].includes(String(values.propertyType))) issues.push({ field: "property_type", message: "Choose a supported property type.", severity: "error" });
      values.possession = normalizeKey(required("possession", "Construction / possession")).replaceAll(" ", "_");
      if (!["ready", "within_6_months", "within_1_year", "under_construction"].includes(String(values.possession))) issues.push({ field: "possession", message: "Choose a supported possession status.", severity: "error" });
      try { values.availableOn = normalizeDate(required("available_on", "Possession date"), options.dateFormat); } catch (error) { issues.push({ field: "available_on", message: error instanceof Error ? error.message : "Invalid date.", severity: "error" }); }
      values.imageUrl = required("image_url", "Approved image URL"); values.description = get("description"); values.amenities = [];
      if (!/^https:\/\//i.test(String(values.imageUrl))) issues.push({ field: "image_url", message: "Provide a HTTPS image URL.", severity: "error" });
      values.sourceReference = required("source_reference", "Source reference");
      if (String(values.title).length > 160 || String(values.address).length > 240 || String(values.description).length > 4000) issues.push({ field: "title", message: "Property text exceeds the supported length.", severity: "error" });
    }
    return { rowNumber: index + 2, raw, values, issues };
  });
}

export function mappingIssues(type: ImportType, headers: string[], mapping: Record<string, string>): string[] {
  const errors: string[] = [];
  const known = new Set(headers);
  for (const field of importFields[type]) if (field.required && !known.has(mapping[field.key] ?? "")) errors.push(`${field.label} needs a mapped column.`);
  const selected = Object.entries(mapping).filter(([, header]) => header);
  if (new Set(selected.map(([, header]) => header)).size !== selected.length) errors.push("Each source column can be mapped to only one PropIT field.");
  if (new Set(selected.map(([field]) => field)).size !== selected.length) errors.push("Each PropIT field can be mapped only once.");
  return errors;
}
