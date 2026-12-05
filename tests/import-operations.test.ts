import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("advanced import persistence binds approval, records provenance, and cancels staged rows", async () => {
  const db = new PGlite();
  const users = {
    uploader: "30000000-0000-4000-8000-000000000001",
    reviewer: "30000000-0000-4000-8000-000000000002",
    operator: "30000000-0000-4000-8000-000000000003",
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
    await db.query(`insert into propit_ops.staff_assignments(user_id,role) values
      ($1,'property_manager'),($2,'verification_officer'),($3,'operations_administrator')`, [users.uploader, users.reviewer, users.operator]);
    const source = (await db.query<{ id: string }>("select id from propit_ops.data_sources where name='Demonstration data'")).rows[0].id;
    const values = { externalId: "LOC-01", sourceReference: "Builder register", name: "Kokapet", city: "Hyderabad", source: "Builder register", latitude: null, longitude: null };
    const row = { rowNumber: 2, raw: { locality: "Kokapet" }, values, issues: [] };
    async function createAndValidate(externalId: string) {
      await session(users.uploader);
      const created = await db.query<{ id: string }>("select public.admin_import_create($1::jsonb,$2::jsonb) as id", [JSON.stringify({
        type: "localities", sourceId: source, filename: "localities.csv", checksum: "a".repeat(64), fileBytes: 128, headers: ["locality"],
      }), JSON.stringify([{ locality: "Kokapet" }])]);
      const jobId = created.rows[0].id;
      const transformed = { ...row, values: { ...values, externalId, name: `Locality ${externalId}` } };
      const validated = await db.query<{ revision: number }>("select public.admin_import_validate($1,$2::jsonb,$3::jsonb,$4,$5) as revision", [
        jobId, JSON.stringify({ locality_name: "locality" }), JSON.stringify([transformed]), "b".repeat(64), 1,
      ]);
      return { jobId, revision: validated.rows[0].revision };
    }

    const accepted = await createAndValidate("LOC-01");
    await session(users.reviewer);
    const approved = await db.query<{ revision: number }>("select public.admin_import_approve($1,$2) as revision", [accepted.jobId, accepted.revision]);
    await session(users.operator);
    const processed = await db.query<{ value: { status: string; successful: number } }>("select public.admin_import_process_batch($1,$2,10) as value", [accepted.jobId, approved.rows[0].revision]);
    assert.equal(processed.rows[0].value.status, "completed");
    assert.equal(processed.rows[0].value.successful, 1);
    await db.exec("reset role");
    assert.equal((await db.query<{ count: number }>("select count(*)::int as count from propit_ops.locality_registry where name='Locality LOC-01'")).rows[0].count, 1);
    assert.equal((await db.query<{ count: number }>("select count(*)::int as count from propit_ops.import_provenance where target_id=(select id from propit_ops.locality_registry where name='Locality LOC-01')")).rows[0].count, 1);
    assert.equal((await db.query<{ count: number }>("select count(*)::int as count from propit_ops.import_events where job_id=$1 and action in ('created','validated','approved','completed')", [accepted.jobId])).rows[0].count, 4);

    await db.exec("reset role");
    await db.query(`insert into propit_ops.data_quality_issues(issue_key,rule_id,category,severity,entity_type,title,evidence)
      values('test-history','test.history','completeness','low','developer','Test issue history','{}')`);
    await session(users.operator);
    await db.query("select public.admin_data_quality_resolve($1,'under_review',$2,null)", ["test-history", "Evidence reviewed by operations."]);
    await db.query("select public.admin_data_quality_resolve($1,'resolved',$2,null)", ["test-history", "The synthetic test condition is resolved."]);
    const quality = (await db.query<{ value: { issues: Array<{ ruleId: string; history: Array<{ status: string }> }> } }>("select public.admin_data_quality_read() as value")).rows[0].value;
    const history = quality.issues.find(issue => issue.ruleId === "test.history")?.history ?? [];
    assert.deepEqual(history.map(item => item.status), ["resolved", "under_review", "open"]);

    const retryJob = await createAndValidate("LOC-RETRY");
    await session(users.reviewer);
    const retryApproval = await db.query<{ revision: number }>("select public.admin_import_approve($1,$2) as revision", [retryJob.jobId, retryJob.revision]);
    await db.exec("reset role");
    await db.query(`insert into propit_ops.locality_registry(city,name,source_reference,created_by)
      values('Hyderabad','Locality LOC-RETRY','Existing record', $1)`, [users.operator]);
    await session(users.operator);
    const failed = await db.query<{ value: { status: string; failed: number } }>("select public.admin_import_process_batch($1,$2,10) as value", [retryJob.jobId, retryApproval.rows[0].revision]);
    assert.equal(failed.rows[0].value.status, "failed");
    assert.equal(failed.rows[0].value.failed, 1);
    await db.exec("reset role");
    await db.query("delete from propit_ops.locality_registry where name='Locality LOC-RETRY'");
    await session(users.operator);
    const requeued = await db.query<{ revision: number }>("select public.admin_import_retry_failed($1,$2) as revision", [retryJob.jobId, retryApproval.rows[0].revision]);
    const retried = await db.query<{ value: { status: string; successful: number } }>("select public.admin_import_process_batch($1,$2,10) as value", [retryJob.jobId, requeued.rows[0].revision]);
    assert.equal(retried.rows[0].value.status, "completed");
    assert.equal(retried.rows[0].value.successful, 1);
    await db.exec("reset role");
    assert.equal((await db.query<{ count: number }>("select count(*)::int as count from propit_ops.import_row_attempts where job_id=$1", [retryJob.jobId])).rows[0].count, 2);

    const staleJob = await createAndValidate("LOC-STALE");
    await session(users.reviewer);
    const staleApproval = await db.query<{ revision: number }>("select public.admin_import_approve($1,$2) as revision", [staleJob.jobId, staleJob.revision]);
    await db.exec("reset role");
    await db.query("update propit_ops.import_rows set normalized_values=jsonb_set(normalized_values,'{name}','\"Tampered value\"') where job_id=$1", [staleJob.jobId]);
    await session(users.operator);
    await assert.rejects(db.query("select public.admin_import_process_batch($1,$2,10)", [staleJob.jobId, staleApproval.rows[0].revision]), { code: "P0004" });
    await session(users.uploader);
    await db.query("select public.admin_import_cancel($1,$2)", [staleJob.jobId, staleApproval.rows[0].revision]);

    const cancelled = await createAndValidate("LOC-02");
    await session(users.uploader);
    const result = await db.query<{ status: string }>("select public.admin_import_cancel($1,$2) as status", [cancelled.jobId, cancelled.revision]);
    assert.equal(result.rows[0].status, "cancelled");
    await db.exec("reset role");
    assert.equal((await db.query<{ status: string }>("select status from propit_ops.import_rows where job_id=$1", [cancelled.jobId])).rows[0].status, "cancelled");
    assert.equal((await db.query<{ count: number }>("select count(*)::int as count from propit_ops.locality_registry where name='Locality LOC-01' and created_by=$1", [users.operator])).rows[0].count, 1);
  } finally {
    await db.close();
  }
});
