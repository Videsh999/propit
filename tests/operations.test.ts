import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { accessSchema, auditSchema, cursorSchema, queueSchema, sourceSchema } from "../src/lib/operations/schema";

const users = {
  manager: "10000000-0000-4000-8000-000000000001",
  analyst: "10000000-0000-4000-8000-000000000002",
  operator: "10000000-0000-4000-8000-000000000003",
  seller: "10000000-0000-4000-8000-000000000004",
};

test("staff permissions and MFA hold at the database boundary and a review commits once", async () => {
  const db = new PGlite();
  const body = {
    title: "Test listing", localitySlug: "kokapet", areaSqft: 1500, price: 12000000,
    contactName: "Test owner", contactPhone: "9999999999", address: "Private address",
  };
  async function setSession(user: string, aal: "aal1" | "aal2") {
    await db.exec("reset role; set role authenticated");
    await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub: user, aal })]);
  }
  async function rpc(query: string, params: unknown[] = []) {
    return (await db.query<{ value: unknown }>(query, params)).rows[0].value;
  }

  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create schema auth;
      create table auth.users(id uuid primary key);
      create function auth.jwt() returns jsonb language sql stable
      as $$ select nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;
      create function auth.uid() returns uuid language sql stable
      as $$ select (auth.jwt()->>'sub')::uuid $$;
      grant usage on schema auth to authenticated;
    `);
    for (const user of Object.values(users)) await db.query("insert into auth.users values ($1)", [user]);
    for (const filename of ["202611210001_customer_platform.sql", "20261204194054_propit_operations.sql"]) {
      await db.exec(await readFile(new URL(`../supabase/migrations/${filename}`, import.meta.url), "utf8"));
    }
    await db.query(`insert into propit_ops.staff_assignments values
      ($1, 'property_manager'), ($2, 'data_analyst'), ($3, 'operations_administrator')`,
      [users.manager, users.analyst, users.operator]);
    const inserted = await db.query<{ id: string }>(
      `insert into public.listing_submissions(user_id, request_key, payload_hash, payload, created_at)
       select $1, gen_random_uuid(), 'test', $2::jsonb, '2026-11-20T10:00:00Z'::timestamptz
       from generate_series(1, 28) returning id`, [users.seller, JSON.stringify(body)],
    );
    const id = inserted.rows[0].id;
    const review = "select public.admin_review_listing($1, $2, $3)";
    const listings = "select public.admin_read_workspace('listings') as value";
    const sources = "select public.admin_read_workspace('sources') as value";
    const audit = "select public.admin_read_workspace('audit') as value";
    const capabilities = "select public.admin_capabilities() as value";

    await db.exec("set role anon");
    await assert.rejects(db.query(capabilities), { code: "42501" });

    await setSession(users.seller, "aal2");
    assert.equal(await rpc(capabilities), null);
    await assert.rejects(db.query(listings), { code: "42501" });
    await assert.rejects(db.query(review, [id, "approved", "intake_complete"]), { code: "42501" });
    await assert.rejects(db.query("insert into propit_ops.staff_assignments values ($1, 'operations_administrator')", [users.seller]), { code: "42501" });
    assert.equal((await db.query("select id from public.listing_submissions")).rows.length, 28);

    await setSession(users.manager, "aal1");
    assert.deepEqual(accessSchema.parse(await rpc(capabilities)), {
      role: "property_manager", requiresMfa: true, permissions: [],
    });
    await assert.rejects(db.query(listings), { code: "42501" });
    await assert.rejects(db.query(review, [id, "approved", "intake_complete"]), { code: "42501" });

    await setSession(users.analyst, "aal2");
    assert.equal(await rpc(sources), null);
    await assert.rejects(db.query(listings), { code: "42501" });
    await assert.rejects(db.query(audit), { code: "42501" });
    await assert.rejects(db.query(review, [id, "approved", "intake_complete"]), { code: "42501" });

    await db.exec("reset role");
    await db.query("insert into public.catalog_snapshots (city_slug, payload, source_name, published) values ('hyderabad', $1, 'fixture source', true)",
      [JSON.stringify({ properties: [{}], projects: [{}, {}], developers: [] })]);
    await setSession(users.analyst, "aal2");
    const source = sourceSchema.parse(await rpc(sources));
    assert.equal(source?.source, "fixture source");
    assert.equal(source?.listings, 1);
    assert.equal(source?.projects, 2);

    await setSession(users.manager, "aal2");
    assert.equal((await db.query("select id from public.listing_submissions")).rows.length, 0);
    const queue = queueSchema.parse(await rpc(listings));
    assert.deepEqual(queue.totals, { pending: 28, approved: 0, rejected: 0 });
    assert.equal(queue.items.length, 26);
    assert.equal(queue.items[0].title, "Test listing");
    assert.doesNotMatch(JSON.stringify(await rpc(listings)), /9999999999|Private address|Test owner|payload_hash|user_id/);
    const cursor = cursorSchema.parse({ beforeAt: queue.items[24].created_at, beforeId: queue.items[24].id });
    const older = queueSchema.parse(await rpc("select public.admin_read_workspace('listings','pending',$1,$2) as value", [cursor.beforeAt, cursor.beforeId]));
    assert.equal(older.items.length, 3);
    assert.ok(older.items.every(item => !queue.items.slice(0, 25).some(seen => seen.id === item.id)));
    await assert.rejects(db.query("select public.admin_read_workspace('listings','any')"), { code: "22023" });
    await assert.rejects(db.query("update public.listing_submissions set status = 'approved' where id = $1", [id]), { code: "42501" });
    await assert.rejects(db.query(review, [id, "rejected", "intake_complete"]), { code: "22023" });

    const decisions = await Promise.allSettled([
      db.query(review, [id, "approved", "intake_complete"]),
      db.query(review, [id, "rejected", "duplicate"]),
    ]);
    assert.equal(decisions.filter(result => result.status === "fulfilled").length, 1);
    assert.equal(decisions.find(result => result.status === "rejected")?.reason.code, "P0004");
    await assert.rejects(db.query(audit), { code: "42501" });
    await assert.rejects(db.query("update propit_ops.listing_review_events set reason = 'incomplete'"), { code: "42501" });

    await setSession(users.operator, "aal2");
    const history = auditSchema.parse(await rpc(audit));
    assert.equal(history.items.length, 1);
    assert.equal(history.items[0].listing_id, id);
    assert.equal(history.items[0].actor_id, users.manager);
    assert.equal(history.items[0].from_status, "pending");
    await setSession(users.seller, "aal1");
    const after = await db.query<{ status: string }>("select status from public.listing_submissions where id = $1", [id]);
    assert.equal(after.rows[0].status, history.items[0].to_status);

    await db.exec("reset role");
    await db.query("delete from propit_ops.staff_assignments where user_id = $1", [users.manager]);
    await setSession(users.manager, "aal2");
    await assert.rejects(db.query(listings), { code: "42501" });
  } finally {
    await db.close();
  }
});
