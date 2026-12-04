import assert from "node:assert/strict";
const base = process.env.SMOKE_BASE ?? "http://127.0.0.1:3005";
const request = (path, init) => fetch(base + path, { ...init, signal: AbortSignal.timeout(20_000) });
const json = async path => { const r = await request(path); assert.equal(r.status, 200, path); return r.json(); };
const health = await json("/api/health");
assert.equal((await request("/admin")).status, 404, "The public demo does not expose staff routes");
assert.equal(health.status, "demo"); assert.equal(health.productionReady, false); assert.equal(health.demoReady, true);
const all = await json("/api/properties?type=buy&limit=2");
assert.ok(all.total > 0); assert.ok(all.items[0].slug);
for (const path of ["/", "/search?type=buy", "/project/verdant-sanctuary", `/property/${all.items[0].slug}`, "/compare", "/developers", "/profile", "/login", "/signup", "/sell"]) {
  const response = await request(path); assert.equal(response.status, 200, path);
  assert.match(response.headers.get("x-robots-tag") ?? "", /noindex/);
  assert.match(response.headers.get("content-security-policy") ?? "", /strict-dynamic/);
  const html = await response.text(); assert.ok(html.includes("Demo notice"), path);
  if (["/login", "/signup", "/sell"].includes(path)) assert.doesNotMatch(html, /<input[^>]*(?:auth-email|auth-name|contactPhone)/);
}
const localities = await json("/api/properties?type=buy&locality=kokapet,gachibowli&bhk=3&limit=10");
assert.ok(localities.total > 0);
assert.ok(localities.items.every(p => p.bedrooms === 3 && /Kokapet|Gachibowli/.test(p.address)));
const { lat, lng } = all.items[0].location;
const tiny = await json(`/api/properties?type=buy&lat=${lat}&lng=${lng}&radiusKm=0.5&limit=1`);
const broad = await json(`/api/properties?type=buy&lat=${lat}&lng=${lng}&radiusKm=3&limit=1`);
assert.ok(tiny.total >= 1 && broad.total > tiny.total);
for (const [path, method] of [["/api/account/state", "GET"], ["/api/account/state", "PUT"], ["/api/meetings", "POST"], ["/api/listings", "POST"], ["/auth/callback?code=unused", "GET"], ["/auth/confirm?type=email&token_hash=unused", "GET"], ["/auth/signout", "POST"]]) {
  const response = await request(path, { method, headers: { cookie: "sb-test-auth-token=old-session" }, redirect: "manual" });
  assert.equal(response.status, 503, path); assert.equal((await response.json()).code, "demo_unavailable");
}
const chat = await request("/api/ai/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ messages: [{ role: "user", content: "Find me a home in Kokapet" }] }) });
assert.equal(chat.status, 200); assert.match(await chat.text(), /"mode":"local-data"/);
assert.match(await (await request("/robots.txt")).text(), /Disallow: \//);
console.log("Demo HTTP checks passed: pages, sample data, filters, radius, advisor, indexing and customer-route isolation.");
