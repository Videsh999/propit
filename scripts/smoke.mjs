/**
 * End-to-end smoke test against a running dev server.
 *
 *   npm run dev          # in one terminal
 *   npm run smoke        # in another
 *
 * Exercises the real APIs and every page. Exits non-zero on failure so it can
 * gate a deploy.
 */
const BASE = process.env.SMOKE_BASE ?? "http://localhost:3000";
const authConfigured = process.env.SMOKE_AUTH_CONFIGURED === "1";
let failures = 0;

const pass = (msg) => console.log(`  ✓ ${msg}`);
const fail = (msg) => {
  failures++;
  console.log(`  ✗ ${msg}`);
};
const expect = (cond, msg) => (cond ? pass(msg) : fail(msg));

const get = async (p) => {
  const r = await fetch(BASE + p);
  return { status: r.status, json: r.ok ? await r.json() : null };
};
const post = async (p, body) => {
  const r = await fetch(BASE + p, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: r.status, json: r.ok ? await r.json() : null };
};

const ask = async (content, context = {}) => {
  const response = await fetch(BASE + "/api/ai/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages: [{ role: "user", content }], context }),
  });
  const events = (await response.text()).split("\n\n")
    .filter((line) => line.startsWith("data:"))
    .map((line) => JSON.parse(line.slice(5)));
  return { status: response.status, events };
};

console.log("\nFILTERS");
const all = await get("/api/properties?type=buy&limit=1");
expect(all.json?.total > 500, `inventory loaded (${all.json?.total} homes)`);
const bhk3 = await get("/api/properties?type=buy&bhk=3&limit=1");
expect(bhk3.json.total > 0 && bhk3.json.total < all.json.total, `3 BHK narrows the set (${bhk3.json.total})`);
const budget = await get("/api/properties?type=buy&bhk=3&maxPrice=20000000&limit=1");
expect(budget.json.total <= bhk3.json.total, `budget narrows further (${budget.json.total})`);
const kokapet = await get("/api/properties?type=buy&locality=kokapet&limit=5");
expect(
  kokapet.json.items.every((i) => i.address.includes("Kokapet")),
  "locality filter returns only that locality",
);
const rent = await get("/api/properties?type=rent&limit=5");
expect(rent.json.items.every((i) => i.listingType === "rent" && i.rentMonthly), "rent listings carry a monthly rent");

console.log("\nMAP MARKERS");
// The map showing nothing is the failure mode that matters most, so assert
// that real markers reach it at every zoom the app uses.
for (const z of [10.3, 11, 12, 12.5, 13, 15]) {
  const r = await get(`/api/properties?type=buy&limit=1&zoom=${z}`);
  const drawsClusters = z < r.json.clusterMaxZoom && r.json.clusters.length > 0;
  const markers = drawsClusters ? r.json.clusters.length : r.json.points.length;
  expect(markers > 0, `z${z} puts ${markers} ${drawsClusters ? "clusters" : "price chips"} on the map`);
}
const anchored = await get(
  `/api/properties?type=buy&limit=1&zoom=11&anchors=${encodeURIComponent(
    JSON.stringify([
      { id: "a1", label: "Office", kind: "office", location: { lat: 17.4155, lng: 78.341 }, address: "FD", maxKm: 6, weight: 1 },
    ]),
  )}`,
);
expect(
  anchored.json.points.length === anchored.json.total,
  `every home in an anchored search is on the map (${anchored.json.points.length}/${anchored.json.total})`,
);
expect(
  anchored.json.points.every((p) => p.lat > 17 && p.lat < 18 && p.lng > 78 && p.lng < 79),
  "every marker carries real Hyderabad coordinates",
);

// Named areas with counts are what the map shows at city zoom.
const areas = await get("/api/properties?type=buy&limit=1&zoom=11");
const areaSum = areas.json.localityCounts.reduce((n, l) => n + l.count, 0);
expect(
  areas.json.localityCounts.length > 20,
  `${areas.json.localityCounts.length} named areas pinned with counts`,
);
expect(areaSum === areas.json.total, `area counts sum to the total (${areaSum}/${areas.json.total})`);
expect(
  areas.json.localityCounts.every((l) => l.name && l.count > 0 && l.minPrice > 0),
  "every area pin carries a name, a count and a real starting price",
);
const filteredAreas = await get("/api/properties?type=buy&bhk=3&maxPrice=20000000&limit=1&zoom=11");
const fSum = filteredAreas.json.localityCounts.reduce((n, l) => n + l.count, 0);
expect(
  fSum === filteredAreas.json.total && fSum < areaSum,
  `area counts follow the filters (${fSum} homes across ${filteredAreas.json.localityCounts.length} areas)`,
);

const orr = await fetch(BASE + "/data/orr.json");
const orrJson = await orr.json();
expect(
  orr.status === 200 && orrJson.features?.[0]?.geometry?.coordinates?.length > 500,
  `ORR geometry served (${orrJson.features?.[0]?.geometry?.coordinates?.length ?? 0} segments)`,
);
const glyph = await fetch(BASE + "/fonts/Open%20Sans%20Regular/0-255.pbf");
expect(glyph.status === 200, "map fonts served locally, not from a CDN");

// CARTO's keyless raster tiles come back stamped "API KEY REQUIRED", so the
// basemap must never fall back to them.
const home = await (await fetch(BASE + "/")).text();
expect(!/basemaps\.cartocdn\.com/.test(home), "no CARTO basemap referenced (their free tiles are watermarked)");

try {
  const style = await fetch("https://tiles.openfreemap.org/styles/positron", {
    signal: AbortSignal.timeout(15000),
  });
  expect(style.ok, `primary basemap style reachable (HTTP ${style.status})`);
} catch {
  console.log("  … primary basemap unreachable from here; the app falls back to Esri, then OSM");
}

console.log("\nGEOSPATIAL");
const r3 = await get("/api/properties?type=buy&lat=17.4483&lng=78.3915&radiusKm=3&limit=1");
const r10 = await get("/api/properties?type=buy&lat=17.4483&lng=78.3915&radiusKm=10&limit=1");
expect(r3.json.total < r10.json.total, `radius scales results (3km=${r3.json.total}, 10km=${r10.json.total})`);
const poly = [[78.3, 17.38], [78.38, 17.38], [78.38, 17.46], [78.3, 17.46], [78.3, 17.38]];
const drawn = await get(`/api/properties?type=buy&limit=50&polygon=${encodeURIComponent(JSON.stringify(poly))}`);
expect(
  drawn.json.items.every(
    (i) => i.location.lng >= 78.3 && i.location.lng <= 78.38 && i.location.lat >= 17.38 && i.location.lat <= 17.46,
  ),
  `draw-area returns only points inside the polygon (${drawn.json.total})`,
);
const badPoly = await get("/api/properties?type=buy&limit=1&polygon=notjson");
expect(badPoly.status === 200, "malformed polygon degrades instead of erroring");

console.log("\nLIVABLE ZONE");
const office = { id: "a1", label: "Office", kind: "office", location: { lat: 17.4155, lng: 78.341 }, address: "FD", maxKm: 6, weight: 1 };
const school = { id: "a2", label: "School", kind: "school", location: { lat: 17.4419, lng: 78.3341 }, address: "Oakridge", maxKm: 5, weight: 1 };
const one = await post("/api/properties/zone", { anchors: [office], filters: { listingType: "buy" } });
const two = await post("/api/properties/zone", { anchors: [office, school], filters: { listingType: "buy" } });
expect(two.json.total < one.json.total, `second anchor tightens the zone (${one.json.total} → ${two.json.total})`);
expect(two.json.zone?.length > 8, "zone polygon is drawn");
expect(two.json.localityBreakdown.length > 0, `best-fit localities ranked (${two.json.localityBreakdown[0]?.name})`);
expect(two.json.items[0]?.fitScore > 0 && two.json.items[0].fitBreakdown.length === 2, "fit score explains itself per anchor");

const impossible = await post("/api/properties/zone", {
  anchors: [{ ...office, maxKm: 1 }],
  filters: { listingType: "buy", bedrooms: [5], propertyTypes: ["farmhouse"], priceMax: 3000000 },
});
expect(impossible.json.total === 0, "impossible query returns nothing");
expect(impossible.json.relaxations.length > 0, `zero results still offers a way forward ("${impossible.json.relaxations[0]?.label}")`);

console.log("\nSEARCH");
const sug = await get("/api/search/suggest?q=kok");
expect(sug.json.suggestions.some((s) => s.group === "Localities" && s.label === "Kokapet"), "autocomplete finds localities");
const nl1 = await post("/api/search/natural", { query: "3 BHK under 2 crore in Kokapet", context: {} });
expect(nl1.json.intent === "filter_query" && nl1.json.parsed.filters.bedrooms?.[0] === 3, "natural language parses bedrooms + budget + locality");
const nl2 = await post("/api/search/natural", { query: "apartment within 3 km of Hitech City", context: {} });
expect(nl2.json.parsed.radiusKm === 3 && nl2.json.parsed.target?.name === "Hitech City", "distance queries resolve a real target");
const nl3 = await post("/api/search/natural", { query: "which area is best for investment?", context: {} });
expect(nl3.json.intent === "question", "questions route to the assistant, not the filters");

console.log("\nLOCALITY INTELLIGENCE");
const intel = await get("/api/localities/kokapet/intelligence");
expect(intel.json.stats.inventory > 0 && intel.json.stats.avgPriceSqft > 0, "locality stats present");
expect(intel.json.nearby.length > 0 && intel.json.connectivity.length > 0, "nearby + connectivity resolved");
expect((await get("/api/localities/atlantis/intelligence")).status === 404, "unknown locality 404s cleanly");

console.log("\nASSISTANT");
const chat = await ask("My office is in Financial District", { filters: { listingType: "buy" }, anchors: [] });
const { events } = chat;
expect(chat.status === 200, "assistant streams a response");
expect(events.some((e) => e.type === "action" && e.action.type === "add_anchor"), "assistant places an anchor on the map");
expect(events.some((e) => e.type === "text"), "assistant returns prose");
expect(events.at(-1)?.type === "done" && !events.some((e) => e.type === "error"), "assistant completes the stream without an error");
const projectChat = await ask("Summarize this project", { projectSlug: "verdant-sanctuary" });
expect(projectChat.events.some((e) => e.type === "sources" && e.sources.some((s) => s.href === "/project/verdant-sanctuary")),
  "project answers link to the project's source");
const reraChat = await ask("How do I check RERA?");
expect(reraChat.events.some((e) => e.type === "sources" && e.sources.some((s) => s.kind === "official" && s.href.startsWith("https://rerait.telangana.gov.in/"))),
  "RERA answers link to the official registry");

console.log("\nCOMPARISON");
const shortlist = await get("/api/properties/compare-search?q=3BHK%20Gachibowli&type=rent");
expect(shortlist.status === 200 && shortlist.json.items.length > 0 &&
  shortlist.json.items.every((item) => item.listingType === "rent" && item.locality === "Gachibowli"),
  "comparison search respects locality and rental filters");
const selectedIds = [all.json.items[0].id, rent.json.items[0].id];
const selected = await get("/api/properties/by-id?ids=" + encodeURIComponent(selectedIds.join(",")));
expect(selected.status === 200 && selected.json.items.map(({ id }) => id).join(",") === selectedIds.join(","),
  "comparison details preserve the selected listing order");

console.log("\nSAVED PROJECTS");
const projectIds = [...new Set(selected.json.items.map(item => item.projectId).filter(Boolean))];
const savedProjects = await get("/api/projects/by-id?ids=" + encodeURIComponent(projectIds.join(",")));
expect(projectIds.length > 0 && savedProjects.status === 200 && savedProjects.json.items.map(item => item.id).join(",") === projectIds.join(","),
  "saved projects return compact summaries in selection order");
expect((await get("/api/projects/by-id?ids=unknown-project")).json.items.length === 0,
  "unavailable saved projects are handled safely");
expect((await get("/api/projects/by-id?ids=" + Array.from({ length: 101 }, (_, i) => `project-${i}`).join(","))).status === 400,
  "saved project requests reject excessive IDs");

console.log("\nINPUT VALIDATION");
const world = "?west=-180&south=-90&east=180&north=90";
const worldResults = await get("/api/properties" + world + "&limit=0&clusters=0");
expect(worldResults.status === 200 && worldResults.json.total === all.json.total && !worldResults.json.clusters.length,
  "world bounds return the complete inventory without a large grid scan");
const worldPoi = await get("/api/poi/viewport" + world + "&categories=school");
expect(worldPoi.status === 200 && worldPoi.json.places.length > 0, "world POI bounds return safely");
for (const endpoint of [
  "/api/poi/viewport", "/api/poi/nearby", "/api/properties?west=4",
  "/api/properties?lat=17.4&lng=78.4&radiusKm=100000",
  "/api/properties/by-id?ids=" + encodeURIComponent(selectedIds[0]) + "&type=invalid",
]) {
  expect((await get(endpoint)).status === 400, `${endpoint.split("?")[0]} rejects invalid input`);
}
const invalidDate = await post("/api/meetings", {
  name: "Smoke Test", phone: "9000000000", mode: "site",
  date: "2099-02-30", slot: "morning",
});
expect(invalidDate.status === 400, "viewing requests reject impossible calendar dates");

console.log("\nRENT VS BUY");
const rvb = await get("/api/insights/rent-vs-buy?bedrooms=3");
expect(rvb.status === 200 && rvb.json.corridors.length > 0, "corridor medians resolve");
expect(
  rvb.json.corridors.every((c) => c.medianPrice > 0 && c.medianRent > 0),
  "every corridor has both a price and a rent",
);
// Hyderabad gross yields run roughly 2-5%. A figure outside that band means the
// rent and the price stopped describing the same kind of home — which is how a
// thin-sample median or a unit mix-up shows up.
const yields = rvb.json.corridors.map((c) => c.grossYieldPct);
expect(
  Math.min(...yields) > 1.5 && Math.max(...yields) < 6,
  `implied yields stay plausible (${Math.min(...yields).toFixed(1)}-${Math.max(...yields).toFixed(1)}%)`,
);
expect(
  rvb.json.corridors.every((c) => ["locality", "corridor", "modelled"].includes(c.rentBasis)),
  "every rent figure declares its basis",
);
const rvbBad = await get("/api/insights/rent-vs-buy?bedrooms=99");
expect(rvbBad.status === 400, "an unsupported configuration is rejected");

console.log("\nPAGES");
const pages = [
  ["/", "Find where"],
  ["/search", "PropIT"],
  ["/projects", "Projects"],
  ["/developers", "Hyderabad’s developers"],
  ["/project/verdant-sanctuary", "Amenities &amp; clubhouse"],
  ["/map-check", "PropIT"],
  ["/localities", "Kokapet"],
  ["/locality/kokapet", "PropIT estimate"],
  ["/sell", authConfigured ? "List your property." : "Put it exactly where it is"],
  ["/about", "verified"],
  ["/profile", "Everything you"],
  ["/login", "Welcome home."],
  ["/signup", "Make yourself at home."],
  ["/compare", "PropIT"],
  ["/tools", "Property financial tools"],
  ["/tools/emi", "Home loan EMI"],
  ["/tools/buy-vs-rent", "Buy versus rent"],
  ["/tools/affordability", "Home affordability calculator"],
  ["/tools/ownership-cost", "Acquisition cost calculator"],
  ["/tools/rental-yield", "Rental yield calculator"],
  ["/intelligence/decision-lab", "Decision Lab"],
  ["/sitemap.xml", "locality/kokapet"],
  ["/robots.txt", "Disallow: /"],
];
for (const [path, needle] of pages) {
  const r = await fetch(BASE + path);
  const html = await r.text();
  expect(r.status === 200 && html.includes(needle), `${path} renders`);
}
for (const [path, heading] of [
  ["/admin", authConfigured ? "Sign in to Command Center" : "Staff sign-in needs a Supabase connection"],
  ["/developer", authConfigured ? "Sign in with an account assigned" : "developer portal is unavailable"],
]) {
  const response = await fetch(BASE + path);
  const html = await response.text();
  expect(response.ok && html.includes(heading) && response.headers.get("cache-control")?.includes("no-store")
    && response.headers.get("x-robots-tag")?.includes("noindex"), `${path} renders a private access gate`);
}
const projectHtml = await (await fetch(BASE + "/project/verdant-sanctuary")).text();
for (const section of ["Community buzz", "Floor plans", "Specifications", "Brochure", "Developer"]) expect(projectHtml.includes(section), `project section: ${section}`);
const developerHref = projectHtml.match(/href="(\/developer\/[^"#]+)"/);
expect(Boolean(developerHref) && (await fetch(BASE + developerHref[1])).status === 200, "project links to its developer profile");
expect((await fetch(BASE + "/developer/nope")).status === 404, "unknown developer 404s");
const floors = await get("/api/properties?minFloor=4&maxFloor=10&limit=100");
expect(floors.status === 200 && floors.json.total > 0 && floors.json.items.every(home => home.floor >= 4 && home.floor <= 10), "floor ranges reach the property API");
expect((await get("/api/properties?minFloor=20&maxFloor=1")).status === 400, "reversed floor bounds are rejected");
const multi = await get("/api/properties?locality=kokapet,gachibowli&limit=100");
expect(multi.status === 200 && multi.json.items.every(home => ["loc_kokapet", "loc_gachibowli"].includes(home.localityId)), "multiple locality search returns their union");
const first = (await get("/api/properties?type=buy&limit=1")).json.items[0];
const detail = await (await fetch(`${BASE}/property/${first.slug}`)).text();
expect(detail.includes("Estimated EMI") && detail.includes("nearby"), "property detail renders fully server-side");
expect((await fetch(BASE + "/property/nope")).status === 404, "unknown property 404s");
expect((await fetch(BASE + "/project/nope")).status === 404, "unknown project 404s");

console.log(`\n${failures === 0 ? "All checks passed." : `${failures} check(s) failed.`}\n`);
process.exit(failures === 0 ? 0 : 1);
