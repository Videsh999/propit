import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { deploymentMode } from "../src/lib/deployment-mode.mjs";
import { isDemoDeployment, isProductionDeployment, requestOrigin, requiresHostedProtection } from "../src/lib/deployment";
import { prepareStore, getStore } from "../src/lib/data/store";
import { serverDatabase } from "../src/lib/supabase/server";
import { proxy } from "../src/proxy";
import { checkPublicDemo } from "../src/lib/production-check";
import { POST as chat } from "../src/app/api/ai/chat/route";

async function withDemo(run: () => Promise<void>) {
  const before = { ...process.env }, fetchBefore = globalThis.fetch;
  try { process.env.PROPIT_MODE = "demo"; process.env.VERCEL_ENV = "production"; process.env.NEXT_PUBLIC_SITE_URL = "https://propit-nine.vercel.app"; await run(); }
  finally { globalThis.fetch = fetchBefore; for (const k of Object.keys(process.env)) if (!(k in before)) delete process.env[k]; Object.assign(process.env, before); }
}

test("public demo keeps canonical redirects and hosted protection, while using only sample inventory", () => withDemo(async () => {
  globalThis.fetch = async () => { throw new Error("Demo browsing must not fetch a customer catalogue"); };
  assert.equal(isDemoDeployment(), true); assert.equal(isProductionDeployment(), false); assert.equal(requiresHostedProtection(), true);
  assert.equal(deploymentMode({ VERCEL_ENV: "production", PROPIT_MODE: "preview" }), "production");
  assert.equal(requestOrigin(new Request("https://evil.test/auth/callback", { headers: { host: "evil.test" } })), "https://propit-nine.vercel.app");
  await prepareStore(); assert.ok(getStore().properties.length > 0); assert.equal(await serverDatabase(), null);
}));

test("demo rejects every customer API and auth callback even with an existing session cookie", () => withDemo(async () => {
  globalThis.fetch = async () => { throw new Error("Demo must not refresh sessions or write customer data"); };
  for (const path of ["/api/account/state", "/api/meetings", "/api/listings", "/auth/callback?code=unused", "/auth/confirm?type=email&token_hash=unused", "/auth/signout"]) {
    const response = await proxy(new NextRequest(`https://propit-nine.vercel.app${path}`, { method: path.startsWith("/auth/c") ? "GET" : "POST", headers: { cookie: "sb-test-auth-token=old-session" } }));
    assert.equal(response.status, 503, path); assert.equal((await response.json()).code, "demo_unavailable");
    assert.match(response.headers.get("x-robots-tag") ?? "", /noindex/); assert.match(response.headers.get("content-security-policy") ?? "", /default-src 'self'/);
  }
}));

test("public demo still fails its infrastructure gate when backend protection is absent", () => withDemo(async () => {
  for (const key of ["NEXT_PUBLIC_SITE_URL", "NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY", "SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY", "RATE_LIMIT_SECRET"]) delete process.env[key];
  assert.equal((await checkPublicDemo()).length, 4);
}));

test("demo advisor cannot use a configured paid model key", () => withDemo(async () => {
  process.env.VERCEL_ENV = "preview"; process.env.ANTHROPIC_API_KEY = "demo-must-not-use-paid-key";
  globalThis.fetch = async () => { throw new Error("Paid provider must not be called"); };
  const response = await chat(new Request("https://propit-nine.vercel.app/api/ai/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ messages: [{ role: "user", content: "Find me a home in Kokapet" }] }) }));
  assert.equal(response.status, 200);
  const stream = await response.text(); assert.match(stream, /"mode":"local-data"/); assert.doesNotMatch(stream, /"mode":"model"/);
}));
