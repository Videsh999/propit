import assert from "node:assert/strict";
import test from "node:test";
import { makeCsv, parseCsv, CsvParseError } from "../src/lib/imports/csv";
import { importFields, mappingIssues, normalizeArea, normalizeConfiguration, normalizeDate, normalizeMoney, suggestMappings, transformRows } from "../src/lib/imports/engine";

test("CSV parser handles BOMs, quoted commas, doubled quotes, multiline cells and empty rows", () => {
  const result = parseCsv('\uFEFFFlat Number,Description,Notes\r\nA-1,"Garden, east","said ""ready""\nand signed"\r\n,,\r\n');
  assert.deepEqual(result.headers, ["Flat Number", "Description", "Notes"]);
  assert.deepEqual(result.rows, [{ "Flat Number": "A-1", Description: "Garden, east", Notes: 'said "ready"\nand signed' }]);
});

test("CSV parser rejects malformed quotes, duplicate columns and configured limits", () => {
  assert.throws(() => parseCsv('a,b\n"bad,b'), CsvParseError);
  assert.throws(() => parseCsv("a,A\n1,2"), /unique/i);
  assert.throws(() => parseCsv("a\n1\n2", { maxRows: 1 }), /row limit/i);
  assert.throws(() => parseCsv("a\n12345", { maxBytes: 4 }), /file-size/);
});

test("CSV exports neutralize spreadsheet formulas and escape CSV syntax", () => {
  assert.equal(makeCsv(["value"], [["=cmd()"], ['safe, "quoted"']]), "value\r\n'=cmd()\r\n\"safe, \"\"quoted\"\"\"\r\n");
});

test("mapping suggestions are deterministic and mapping errors identify missing or reused columns", () => {
  const suggestion = suggestMappings("units", ["Project ID", "Tower", "Floor", "Flat No", "Bedrooms", "Carpet Area", "Area Unit", "Price", "Currency", "Availability", "Date Observed", "Source"]);
  assert.deepEqual(suggestion.project_id, "Project ID");
  assert.deepEqual(suggestion.unit_number, "Flat No");
  assert.ok(mappingIssues("units", ["Project ID", "Flat No"], { project_id: "Project ID", unit_number: "Flat No" }).some(item => item.includes("Configuration")));
  assert.ok(mappingIssues("developers", ["Name"], { brand_name: "Name", legal_name: "Name" }).some(item => item.includes("only one")));
});

test("normalization is explicit for configuration, currency, area and dates", () => {
  assert.equal(normalizeConfiguration("3-bedroom"), "3 BHK");
  assert.equal(normalizeConfiguration("studio plus den"), "studio plus den");
  assert.equal(normalizeMoney("₹1,50,00,000", "INR"), 15_000_000);
  assert.equal(normalizeMoney("1.5 crore", "INR"), 15_000_000);
  assert.equal(normalizeArea("100", "square meters"), 1076.39);
  assert.equal(normalizeArea("120", "sq yd"), 1080);
  assert.equal(normalizeDate("05/12/2025", "DMY"), "2025-12-05");
  assert.throws(() => normalizeDate("05/12/2025"), /YYYY-MM-DD/);
  assert.throws(() => normalizeMoney("1.5", "USD"), /INR/);
});

test("row validation reports ambiguous money, bad relationships and unknown availability", () => {
  const rows = transformRows("units", [{ project: "not-a-uuid", price: "1.5", currency: "INR", area: "500", unit: "sq ft", tower: "A", floor: "2", flat: "201", config: "3BHK", status: "maybe", date: "2025-01-01", source: "Builder sheet" }], {
    project_id: "project", asking_price: "price", currency: "currency", carpet_area: "area", area_unit: "unit", tower_identifier: "tower", floor_identifier: "floor", unit_number: "flat", configuration: "config", availability_status: "status", observation_date: "date", source_reference: "source",
  });
  assert.equal(rows.length, 1);
  assert.ok(rows[0].issues.some(issue => issue.field === "project_id"));
  assert.ok(rows[0].issues.some(issue => issue.field === "availability_status"));
  assert.equal(rows[0].values.configuration, "3 BHK");
});

test("advanced import templates normalize inventory, property, observation, amenity and locality records", () => {
  const uuid = "20000000-0000-4000-8000-000000000001";
  const samples: Array<["phases"|"towers"|"floors"|"amenities", Record<string,string>, Record<string,string>]> = [
    ["phases", { project: uuid, phase: "North" , source: "Builder register" }, { project_id: "project", phase_name: "phase", source_reference: "source" }],
    ["towers", { project: uuid, tower: "Tower A", source: "Builder register" }, { project_id: "project", tower_identifier: "tower", source_reference: "source" }],
    ["floors", { project: uuid, tower: "Tower A", floor: "7", source: "Builder register" }, { project_id: "project", tower_identifier: "tower", floor_identifier: "floor", source_reference: "source" }],
    ["amenities", { project: uuid, amenity: "Pool", category: "Recreation", source: "Builder register" }, { project_id: "project", amenity_name: "amenity", category: "category", source_reference: "source" }],
  ];
  for (const [type, row, mapping] of samples) {
    assert.equal(importFields[type].length > 0, true);
    assert.equal(transformRows(type, [row], mapping)[0].issues.length, 0, `${type} should normalize without errors`);
  }

  const price = transformRows("price_observations", [{ unit: uuid, date: "2026-12-01", price: "9500", basis: "per sq ft", area: "carpet", currency: "INR", source: "Builder sheet" }], {
    unit_id: "unit", observation_date: "date", asking_price: "price", price_basis: "basis", area_basis: "area", currency: "currency", source_reference: "source",
  })[0];
  assert.equal(price.values.priceBasis, "per_sqft");
  assert.equal(price.values.askingPrice, 9500);
  assert.equal(price.issues.length, 0);

  const availability = transformRows("availability_observations", [{ unit: uuid, date: "2026-12-01", status: "Rented", source: "Builder sheet" }], {
    unit_id: "unit", observation_date: "date", availability_status: "status", source_reference: "source",
  })[0];
  assert.equal(availability.values.availability, "rented");
  assert.equal(availability.issues.length, 0);
  assert.equal(importFields.properties.some(field => field.key === "project_id" && field.required), true);
});
