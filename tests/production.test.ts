import test from "node:test";
import assert from "node:assert/strict";
import { configuredOrigin, isProductionDeployment, requestOrigin } from "../src/lib/deployment";
import { checkProduction } from "../src/lib/production-check";
import { prepareStore, getStore } from "../src/lib/data/store";
import { HYDERABAD } from "../src/lib/data/localities";
import { generate } from "../src/lib/data/generate";

test("Vercel production cannot be downgraded to generated preview inventory", async () => {
  const previous = { ...process.env };
  try {
    process.env.VERCEL_ENV = "production";
    process.env.PROPIT_MODE = "preview";
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_PUBLISHABLE_KEY;
    assert.equal(isProductionDeployment(), true);
    await assert.rejects(prepareStore());
    assert.throws(getStore);
  } finally { for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key]; Object.assign(process.env, previous); }
});

test("production serves the demo inventory until the first published snapshot is available", async (context) => {
  const previous = { ...process.env };
  const locality = generate().localities[0];
  const payload = {
    city: HYDERABAD, localities: [locality], developers: [], projects: [], properties: [], pois: [],
  };
  let published = false;
  let unavailable = false;

  const fetchMock = context.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = new URL(input instanceof Request ? input.url : input);
    assert.equal(url.pathname, "/rest/v1/catalog_snapshots");
    assert.equal(url.searchParams.get("published"), "eq.true");
    if (unavailable) return Response.json({ message: "Unavailable" }, { status: 403 });
    return Response.json(published ? [{ id: "published-catalog", payload }] : []);
  });

  try {
    process.env.PROPIT_MODE = "production";
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://supabase.example";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "test-publishable-key";

    await prepareStore();
    assert.equal(fetchMock.mock.callCount(), 1);
    assert.equal(getStore().source, "sample");
    assert.ok(getStore().properties.length > 0);
    assert.ok(getStore().localities.some(entry => entry.slug === "gachibowli"));
    assert.ok(getStore().localities.some(entry => entry.slug === "nanakramguda"));

    published = true;
    await prepareStore();
    assert.equal(getStore().source, "published");
    assert.deepEqual(getStore().properties, []);
    assert.equal(getStore().localities[0]?.id, locality.id);
    assert.equal(fetchMock.mock.callCount(), 3);

    unavailable = true;
    await assert.rejects(prepareStore(), /catalog is unavailable/);
    assert.equal(getStore().localities[0]?.id, locality.id);
  } finally {
    fetchMock.mock.restore();
    for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key];
    Object.assign(process.env, previous);
  }
});

test("production redirects ignore untrusted Host headers and reject malformed canonical origins", () => {
  const previous = { ...process.env };
  try {
    process.env.PROPIT_MODE = "production";
    for (const origin of ["http://example.com", "https://localhost", "https://user:secret@example.com", "https://example.com/path", "https://example.com/?token=x"]) {
      process.env.NEXT_PUBLIC_SITE_URL = origin; assert.equal(configuredOrigin(), null);
    }
    process.env.NEXT_PUBLIC_SITE_URL = "https://propit.example";
    assert.equal(requestOrigin(new Request("https://evil.test/auth/callback", { headers: { host: "evil.test" } })), "https://propit.example");
  } finally { for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key]; Object.assign(process.env, previous); }
});

test("launch gate fails closed when required production services are absent", async () => {
  const previous = { ...process.env };
  try {
    process.env.PROPIT_MODE = "production";
    for (const key of ["NEXT_PUBLIC_SITE_URL", "NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY", "SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY", "RATE_LIMIT_SECRET"]) delete process.env[key];
    assert.equal((await checkProduction()).length, 4);
  } finally { for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key]; Object.assign(process.env, previous); }
});
