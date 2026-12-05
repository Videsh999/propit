import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("organization invitations, membership changes and project scope hold at the database boundary", async () => {
  const db = new PGlite();
  const owner = "90000000-0000-4000-8000-000000000001";
  const member = "90000000-0000-4000-8000-000000000002";
  const other = "90000000-0000-4000-8000-000000000003";
  const unverified = "90000000-0000-4000-8000-000000000004";
  async function session(user: string) {
    await db.exec("reset role; set role authenticated");
    await db.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ sub: user, aal: "aal1" })]);
  }
  type Result = {status: string; token: string; projects: {id: string}[]; organizations: {id: string}[]; submissions: {id: string}[]; events: {action: string}[]};
  async function value(sql: string, args: unknown[] = []) {
    return (await db.query<{value: Result}>(`select ${sql} as value`, args)).rows[0].value;
  }
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; create schema storage;
      create table storage.buckets(id text primary key,name text not null,public boolean not null default false,file_size_limit bigint,allowed_mime_types text[]);
      create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
      create function auth.jwt() returns jsonb language sql stable as $$ select nullif(current_setting('request.jwt.claims',true),'')::jsonb $$;
      create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
      grant usage on schema auth to authenticated;
    `);
    const migrations = new URL("../supabase/migrations/", import.meta.url);
    for (const name of (await readdir(migrations)).sort().filter(name => name.endsWith(".sql"))) {
      await db.exec(await readFile(new URL(name, migrations), "utf8"));
    }
    await db.query("insert into auth.users values($1,'owner@example.com',now()),($2,'member@example.com',now()),($3,'other@example.com',now()),($4,'unverified@example.com',null)", [owner, member, other, unverified]);
    await db.query("insert into propit_ops.developers(name,legal_name,status,updated_by) values ('North Team','North Team Ltd','approved',$1),('South Team','South Team Ltd','approved',$1)", [owner]);
    const [north, south] = (await db.query<{id:string; developer_id:string}>("select o.* from propit_ops.organizations o join propit_ops.developers d on d.id=o.developer_id order by d.name")).rows;
    await db.query("insert into propit_ops.organization_members(organization_id,user_id,role) values($1,$2,'organization_owner'),($3,$4,'organization_owner'),($3,$5,'read_only_analyst')", [north.id, owner, south.id, other, member]);
    await db.query("insert into propit_ops.projects(developer_id,name,locality,status,updated_by) values($1,'Assigned Project','North','approved',$3),($1,'Restricted Project','North','approved',$3),($2,'South Project','South','approved',$3)", [north.developer_id, south.developer_id, owner]);
    const [assigned, restricted, foreign] = (await db.query<{id:string}>("select id from propit_ops.projects order by name")).rows;
    const unit = (await db.query<{id:string}>(`insert into propit_ops.project_units(project_id,unit_number,configuration,carpet_sqft,created_by)
      values($1,'A-101','2 BHK',1050,$2) returning id`, [assigned.id,owner])).rows[0];
    await db.query(`insert into propit_ops.unit_observations(unit_id,asking_price,availability,observed_on,source,recorded_by)
      values($1,12000000,'available',current_date-31,'Synthetic record',$2)`, [unit.id,owner]);
    const create = "public.team_invite($1,$2,$3,$4,72,null)";
    const inspect = "public.team_invitation($1,'inspect')";
    const accept = "public.team_invitation($1,'accept')";
    await session(other);
    await assert.rejects(value(create,[north.id,"member@example.com","project_manager",[assigned.id]]), {code:"42501"});
    await session(owner);
    await assert.rejects(value(create,[north.id,"member@example.com","organization_owner",null]), {code:"42501"});
    await assert.rejects(value(create,[north.id,"member@example.com","project_manager",[foreign.id]]), {code:"42501"});
    const original = await value(create,[north.id," MEMBER@example.com ","project_manager",[assigned.id]]);
    const waiting = (await value("public.team_read($1,'{}')",[north.id])) as Result & {invitations: {id:string;email:string}[]};
    const invitationId = waiting.invitations[0].id;
    assert.equal(waiting.invitations[0].email,"member@example.com");
    assert.ok(!JSON.stringify(waiting).includes(original.token));
    const invite = await value("public.team_invite($1,null,null,null,72,$2)",[north.id,invitationId]);
    assert.notEqual(invite.token,original.token);
    const expires = await value(create,[north.id,"other@example.com","read_only_analyst",null]);
    await db.exec("reset role");
    await db.query("update propit_ops.organization_invitations set created_at=now()-interval '2 days',expires_at=now()-interval '1 day' where token_hash=sha256(convert_to($1,'UTF8'))",[expires.token]);
    await session(other);
    assert.equal((await value(accept,[expires.token])).status,"expired");
    await session(owner);
    const suspendedInvite = await value(create,[north.id,"other@example.com","read_only_analyst",null]);
    await db.exec("reset role");
    await db.query("update propit_ops.developers set status='archived' where id=$1",[north.developer_id]);
    await session(other);
    assert.equal((await value(accept,[suspendedInvite.token])).status,"unavailable");
    await db.exec("reset role");
    await db.query("update propit_ops.developers set status='approved' where id=$1",[north.developer_id]);
    await session(owner);
    const pending = await value(create,[north.id,"unverified@example.com","read_only_analyst",null]);
    await session(unverified);
    assert.equal((await value(accept,[pending.token])).status,"account_mismatch");
    await session(other);
    assert.equal((await value(inspect,[invite.token])).status,"account_mismatch");
    await session(member);
    assert.equal((await value(accept,[original.token])).status,"revoked");
    assert.equal((await value(inspect,[invite.token])).status,"pending");
    const outcomes = await Promise.all([value(accept,[invite.token]),value(accept,[invite.token])]);
    assert.deepEqual(outcomes.map(result=>result.status),["accepted","already_accepted"]);
    assert.deepEqual((await value("public.developer_portal($1,0)",[north.id])).projects.map(project=>project.id),[assigned.id]);
    assert.equal((await value("public.developer_portal(null,0)")).organizations.length,2);
    assert.equal((await value("public.developer_project_workspace($1,$2)",[north.id,assigned.id]) as Result & {id:string}).id,assigned.id);
    await assert.rejects(value("public.developer_project_workspace($1,$2)",[north.id,restricted.id]), {code:"42501"});
    await assert.rejects(value("public.developer_project_workspace($1,$2)",[north.id,foreign.id]), {code:"42501"});
    await assert.rejects(value("public.team_read($1,'{}')",[north.id]), {code:"42501"});
    await assert.rejects(db.query("select * from propit_ops.organization_invitations"), {code:"42501"});
    const submit = "public.developer_submission_write($1,null,0,'project_revision',$2,'submit')";
    await assert.rejects(value(submit,[north.id,{ projectId: restricted.id }]), {code:"42501"});
    await assert.rejects(value(submit,[north.id,{ projectId: foreign.id }]), {code:"42501"});
    assert.equal((await value(submit,[north.id,{ projectId: assigned.id, name: "Proposed" }])).status,"submitted");
    const inventoryCall = "public.developer_inventory($1,$2,$3)";
    const inventory = await value(inventoryCall,[north.id,assigned.id,{freshness:"stale"}]) as Result & {
      units: {id:string;availability:string;asking_price:number}[];
    };
    assert.equal(inventory.units[0].id,unit.id);
    assert.equal(inventory.units[0].availability,"unconfirmed");
    assert.equal(inventory.units[0].asking_price,12000000);
    await assert.rejects(value(inventoryCall,[north.id,restricted.id,{}]), {code:"42501"});
    const price = "public.developer_submission_write($1,null,0,'price_observation',$2,'submit')";
    const proposed = {projectId:assigned.id,unitId:unit.id,price:9000,currency:"INR",priceBasis:"per_sqft",observedOn:"2026-01-01",source:"Synthetic quote"};
    await assert.rejects(value(price,[north.id,proposed]), {code:"22023"});
    assert.equal((await value(price,[north.id,{...proposed,measurementBasis:"carpet"}])).status,"submitted");
    const availability = "public.developer_submission_write($1,null,0,'availability_observation',$2,'submit')";
    assert.equal((await value(availability,[north.id,{...proposed,availability:"reserved"}])).status,"submitted");
    const unchanged = await value(inventoryCall,[north.id,assigned.id,{pending:"yes"}]) as Result & {
      units: {pending:number;availability:string;asking_price:number}[];
    };
    assert.equal(unchanged.units[0].pending,2);
    assert.equal(unchanged.units[0].availability,"unconfirmed");
    assert.equal(unchanged.units[0].asking_price,12000000);
    const update = "public.team_change($1,$2,$3,$4,$5,$6)";
    await assert.rejects(value(update,[north.id,member,"update","organization_administrator",null,1]), {code:"42501"});
    await session(owner);
    await assert.rejects(value(update,[north.id,owner,"suspend",null,null,1]), {code:"42501"});
    await value(update,[north.id,member,"suspend",null,null,1]);
    await session(member);
    await assert.rejects(value("public.developer_dashboard($1)",[north.id]), {code:"42501"});
    await session(owner);
    await value(update,[north.id,member,"restore",null,null,2]);
    await value(update,[north.id,member,"update","read_only_analyst",[restricted.id],3]);
    await session(member);
    assert.equal((await value("public.developer_submission_read($1,0)",[north.id])).submissions.length,0);
    const notices = "public.developer_notification_list($1,$2)";
    const memberNotices = await value(notices,[north.id,null]) as unknown as {id:number;event:string;read_at:string|null}[];
    assert.ok(memberNotices.some(item=>item.event==="membership_activated"));
    assert.ok(memberNotices.every(item=>item.event!=="submitted"));
    const ownNotice = memberNotices[0].id;
    await session(other);
    await assert.rejects(value(notices,[north.id,ownNotice]), {code:"42501"});
    await session(owner);
    const ownerNotices = await value(notices,[north.id,ownNotice]) as unknown as {id:number;event:string}[];
    assert.ok(ownerNotices.some(item=>item.event==="invitation_accepted"));
    assert.ok(ownerNotices.every(item=>item.id!==ownNotice));
    await session(member);
    const updatedNotices = await value(notices,[north.id,ownNotice]) as unknown as {id:number;read_at:string|null}[];
    assert.ok(updatedNotices.find(item=>item.id===ownNotice)?.read_at);
    await session(owner);
    await value(update,[north.id,member,"revoke",null,null,4]);
    await assert.rejects(value(create,[north.id,"member@example.com","read_only_analyst",null]), {code:"23505"});
    const history = await value("public.team_read($1,'{}')",[north.id]);
    assert.equal(history.events.filter(event=>event.action==="membership_activated").length,1);
    assert.ok(history.events.some(event=>event.action==="membership_revoke"));
    await session(member);
    await assert.rejects(value("public.developer_portal($1,0)",[north.id]), {code:"42501"});
    assert.equal((await value("public.developer_portal(null,0)")).organizations.length,1);
    await session(other);
    for (let attempt = 0; attempt < 30; attempt++) {
      await value(inspect,["a".repeat(64)]);
    }
    assert.equal((await value(inspect,["a".repeat(64)])).status,"rate_limited");
  } finally {
    await db.close();
  }
});
