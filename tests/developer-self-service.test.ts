import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("developer self-service keeps measurements explicit and submissions tenant scoped", async () => {
  const db = new PGlite();
  const users = {
    owner: "40000000-0000-4000-8000-000000000001",
    other: "40000000-0000-4000-8000-000000000002",
    staff: "40000000-0000-4000-8000-000000000003",
  };
  async function session(user: string) {
    await db.exec("reset role; set role authenticated");
    await db.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ sub: user, aal: "aal2" })]);
  }
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; create schema storage;
      create table storage.buckets(id text primary key,name text not null,public boolean not null default false,file_size_limit bigint,allowed_mime_types text[]);
      create table auth.users(id uuid primary key);
      create function auth.jwt() returns jsonb language sql stable as $$ select nullif(current_setting('request.jwt.claims',true),'')::jsonb $$;
      create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
      grant usage on schema auth to authenticated;
    `);
    const migrations = new URL("../supabase/migrations/", import.meta.url);
    for (const name of (await readdir(migrations)).sort().filter(name => name.endsWith(".sql"))) await db.exec(await readFile(new URL(name, migrations), "utf8"));
    for (const user of Object.values(users)) await db.query("insert into auth.users values($1)", [user]);
    await db.query("insert into propit_ops.staff_assignments(user_id,role) values($1,'operations_administrator')", [users.staff]);
    await db.query(`insert into propit_ops.developers(name,legal_name,status,updated_by) values
      ('North Homes','North Homes Private Limited','approved',$1),('South Homes','South Homes Private Limited','approved',$2)`, [users.staff, users.staff]);
    const organizations = (await db.query<{ id: string; developer_id: string }>("select id,developer_id from propit_ops.organizations order by created_at,id")).rows;
    await db.query("insert into propit_ops.organization_members(organization_id,user_id,role) values($1,$2,'organization_owner'),($3,$4,'inventory_manager')",
      [organizations[0].id, users.owner, organizations[1].id, users.other]);

    await db.query(`insert into propit_ops.projects(developer_id,name,locality,updated_by)
      values($1,'North Test Project','Kokapet',$2)`, [organizations[0].developer_id, users.staff]);
    const project = (await db.query<{ id: string }>("select id from propit_ops.projects where name='North Test Project'")).rows[0].id;
    await session(users.owner);
    const dashboard = (await db.query<{ value: { projects: { total: number }; units: { total: number } } }>("select public.developer_dashboard($1) as value", [organizations[0].id])).rows[0].value;
    assert.equal(dashboard.projects.total, 1);
    assert.equal(dashboard.units.total, 0);
    await assert.rejects(db.query("select public.developer_dashboard($1)", [organizations[1].id]), { code: "42501" });

    const draft = await db.query<{ value: { id: string; status: string; revision: number } }>(
      "select public.developer_submission_write($1,null,0,'project',$2::jsonb,'submit') as value",
      [organizations[0].id, JSON.stringify({ projectId: project, proposedName: "North Test Project Revised", locality: "Kokapet" })]);
    assert.equal(draft.rows[0].value.status, "submitted");
    const own = (await db.query<{ value: { submissions: Array<{ id: string }> } }>("select public.developer_submission_read($1,0) as value", [organizations[0].id])).rows[0].value;
    assert.equal(own.submissions[0].id, draft.rows[0].value.id);
    await assert.rejects(db.query("select public.developer_submission_read($1,0)", [organizations[1].id]), { code: "42501" });
    await db.exec("reset role");
    const version = (await db.query<{ checksum: string }>("select checksum from propit_ops.developer_submission_versions where submission_id=$1", [draft.rows[0].value.id])).rows[0];
    await session(users.staff);
    const queue = (await db.query<{ value: { submissions: Array<{ id: string }> } }>("select public.admin_developer_submission_read('submitted',0) as value")).rows[0].value;
    assert.equal(queue.submissions.some(item => item.id === draft.rows[0].value.id), true);
    await assert.rejects(db.query("select public.admin_developer_submission_review($1,1,'approved',$2,$3)", [draft.rows[0].value.id, "Reviewed", "bad"]), { code: "P0004" });
    const decision = await db.query<{ value: { status: string; revision: number } }>(
      "select public.admin_developer_submission_review($1,1,'approved',$2,$3) as value",
      [draft.rows[0].value.id, "Reviewed synthetic project change.", version.checksum]);
    assert.equal(decision.rows[0].value.status, "approved");

    await db.exec("reset role");
    const legacyArea = 1780;
    await db.query(`insert into propit_ops.properties(project_id,title,address,latitude,longitude,price,area,bedrooms,bathrooms,listing_type,property_type,possession,available_on,image_url,description,amenities,source_reference)
      values($1,'Legacy listing','Kokapet, Hyderabad',17.4,78.3,12000000,$2,3,2,'buy','apartment','ready','2026-12-01','https://example.com/home.jpg','Synthetic record','{}','Synthetic source')`, [project, legacyArea]);
    const measurements = (await db.query<{ area: number; legacy_area: number; area_measurement_type: string; carpet_area_sqft: number | null; built_up_area_sqft: number | null }>(
      "select area,legacy_area,area_measurement_type,carpet_area_sqft,built_up_area_sqft from propit_ops.properties where title='Legacy listing'" )).rows[0];
    assert.equal(Number(measurements.area), legacyArea);
    assert.equal(Number(measurements.legacy_area), legacyArea);
    assert.equal(measurements.area_measurement_type, "legacy_unknown");
    assert.equal(measurements.carpet_area_sqft, null);
    assert.equal(measurements.built_up_area_sqft, null);

    await session(users.owner);
    const application = await db.query<{ value: { id: string; status: string; revision: number } }>(
      "select public.developer_application_save(null,0,$1::jsonb,true) as value", [JSON.stringify({
        legalName: "Aster Builders Private Limited", brandName: "Aster Builders", website: "https://aster.example",
        registeredOffice: "Hyderabad", operatingCities: ["Hyderabad"], establishedYear: 2012,
        description: "Synthetic onboarding test organization.", representativeName: "Test Applicant",
        businessEmail: "applicant@aster.example", phone: "+91 9000000000", designation: "Director",
        authorityConfirmed: true, registrationReference: "SYNTHETIC-REG-001", regulatoryReference: "SYNTHETIC-RERA-001",
      })]);
    assert.equal(application.rows[0].value.status, "submitted");
    await session(users.staff);
    const apps = (await db.query<{ value: { applications: Array<{ id: string }> } }>("select public.admin_developer_application_read('submitted',0) as value")).rows[0].value;
    assert.equal(apps.applications.some(item => item.id === application.rows[0].value.id), true);
    const approved = await db.query<{ value: { status: string; organizationId: string } }>(
      "select public.admin_developer_application_review($1,1,'approved',$2) as value", [application.rows[0].value.id, "References reviewed with synthetic data."]);
    assert.equal(approved.rows[0].value.status, "approved");
    await session(users.owner);
    const portal = (await db.query<{ value: { organizations: Array<{ id: string; role: string }> } }>("select public.developer_portal(null,0) as value")).rows[0].value;
    assert.equal(portal.organizations.some(item => item.id === approved.rows[0].value.organizationId && item.role === "organization_owner"), true);
  } finally {
    await db.close();
  }
});
