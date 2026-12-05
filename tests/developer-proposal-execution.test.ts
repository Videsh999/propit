import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { catalogSchema } from "../src/lib/data/catalog-schema";
import { generate } from "../src/lib/data/generate";
import { HYDERABAD } from "../src/lib/data/localities";
import { DEVELOPERS } from "../src/lib/data/developers";
import { stockLabel } from "../src/lib/format";
import { parseCsv } from "../src/lib/imports/csv";
import { suggestMappings, transformRows } from "../src/lib/imports/engine";

type Proposal = {id:string; revision:number; checksum:string; status:string};
type Result = { status:string; snapshotId?:string; result?:{observations?:{askingPrice:number; availabilityOn:string}[]; projectId?:string} };

async function fixture() {
  const db = new PGlite();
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
  for (const name of (await readdir(migrations)).sort().filter(name=>name.endsWith(".sql"))) {
    await db.exec(await readFile(new URL(name,migrations),"utf8"));
  }
  const owner="93000000-0000-4000-8000-000000000001", reviewer="93000000-0000-4000-8000-000000000002";
  const writer="93000000-0000-4000-8000-000000000003", administrator="93000000-0000-4000-8000-000000000004";
  const outsider="93000000-0000-4000-8000-000000000005";
  await db.query(`insert into auth.users select actor, actor::text||'@example.test', now() from unnest($1::uuid[]) actor`,
    [[owner,reviewer,writer,administrator,outsider]]);
  await db.query("insert into propit_ops.staff_assignments(user_id,role) values($1,'operations_administrator'),($2,'property_manager')",[reviewer,writer]);
  async function scalar<T>(sql:string, args:unknown[]=[]):Promise<T> {
    return (await db.query<{value:T}>(`select ${sql} as value`,args)).rows[0].value;
  }
  async function id(sql:string,args:unknown[]=[]):Promise<string> {
    return (await db.query<{id:string}>(sql,args)).rows[0].id;
  }
  async function session(user:string, aal="aal1", fresh?:boolean) {
    await db.exec("reset role; set role authenticated");
    await db.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({
      sub:user,aal,...(fresh===undefined ? {} : {amr:[{method:"totp",timestamp:Math.floor(Date.now()/1000)-(fresh?0:3600)}]}),
    })]);
  }
  const developer = await id("insert into propit_ops.developers(name,legal_name,status,updated_by) values('Test Builder','Test Builder LLC','approved',$1) returning id",[owner]);
  const org = await id("select id from propit_ops.organizations where developer_id=$1",[developer]);
  await db.query("insert into propit_ops.organization_members(organization_id,user_id,role) values($1,$2,'organization_owner'),($1,$3,'organization_administrator')",[org,owner,administrator]);
  const project = await id("insert into propit_ops.projects(developer_id,name,locality,status,updated_by) values($1,'Cedar Park','Hyderabad','approved',$2) returning id",[developer,owner]);
  const today=await scalar<string>("(now() at time zone 'Asia/Kolkata')::date::text");
  return {db,owner,reviewer,writer,administrator,outsider,developer,org,project,today,scalar,id,session};
}

test("approved revisions apply exactly once, preserve observation history and publish only eligible listings", async () => {
  const {db,owner,reviewer,writer,org,project,today,scalar,id,session}=await fixture();
  try {
    const unit=await id("insert into propit_ops.project_units(project_id,unit_number,configuration,carpet_sqft,created_by) values($1,'A1','2 BHK',1000,$2) returning id",[project,owner]);
    const unit2=await id("insert into propit_ops.project_units(project_id,unit_number,configuration,carpet_sqft,created_by) values($1,'A2','3 BHK',1200,$2) returning id",[project,owner]);
    await db.query(`insert into propit_ops.unit_observations(unit_id,asking_price,availability,source,observed_on,recorded_by)
      values($1,12000000,'available','Previous price', $3::date-40,$4),($2,14500000,'available','Previous price',$3::date-40,$4)`,[unit,unit2,today,owner]);
    const listing=await id(`insert into propit_ops.properties(project_id,unit_id,title,address,latitude,longitude,price,area,bedrooms,bathrooms,
      listing_type,property_type,possession,available_on,image_url,description,amenities,source_reference,status,published_revision)
      values($1,$2,'Synthetic Unit','Hyderabad',17.45,78.38,12000000,1000,2,2,'buy','apartment','ready',$3,
      'https://example.test/unit.jpg','','{}','Test only','published',1) returning id`,[project,unit,today]);
    const catalogue=generate();
    const example=catalogue.properties.find(item=>item.listingType==="buy" && item.projectId!==null)!;
    const publicProject=catalogue.projects.find(item=>item.id===example.projectId)!;
    const publicDeveloper=DEVELOPERS.find(item=>item.id===publicProject.developerId)!;
    const oldListing={...example,id:`propit-${listing}`,slug:`propit-${listing}`,price:12000000,pricePerSqft:12000,
      pricePerSqftBasis:"carpet",title:"Synthetic Unit",images:[{url:"https://example.test/approved.webp",roomTag:"living"}]};
    const unrelated={...oldListing,id:"unrelated",slug:"unrelated",price:10};
    const baseline=catalogSchema.parse({city:HYDERABAD,localities:catalogue.localities,developers:[publicDeveloper],
      properties:[oldListing,unrelated],projects:[publicProject],pois:[]});
    await db.query("insert into public.catalog_snapshots(city_slug,payload,source_name,published) values('hyderabad',$1,'Synthetic fixture',true)",[baseline]);
    const publicListing=async () => {
      const data=catalogSchema.parse(await scalar<unknown>("(select payload from public.catalog_snapshots where published)"));
      assert.deepEqual(data.properties[1],baseline.properties[1]);
      return data.properties[0];
    };
    const submit=async (kind:string,payload:object)=> {
      await session(owner);
      return scalar<Proposal>("public.developer_submission_write($1,null,0,$2,$3,'submit')",[org,kind,payload]);
    };
    const approval=async (proposal:Proposal)=> {
      await session(reviewer,"aal2");
      const reviewing=await scalar<Proposal>("public.admin_developer_submission_review($1,$2,'under_review','Start synthetic review',$3)",
        [proposal.id,proposal.revision,proposal.checksum]);
      const accepted=await scalar<Proposal>("public.admin_developer_submission_review($1,$2,'approved','Synthetic approval',$3)",
        [proposal.id,reviewing.revision,proposal.checksum]);
      return {...accepted,checksum:proposal.checksum};
    };
    const execute=(proposal:Proposal, operation:string)=>scalar<Result>("public.admin_execute_developer_proposal($1,$2,$3,$4)",
      [proposal.id,proposal.revision,proposal.checksum,operation]);
    const mediaAsset=await id(`insert into propit_ops.media_assets(organization_id,category,classification,original_filename,mime_type,
      byte_size,checksum,uploaded_by,processing_status)
      values($1,'project_photo','photograph','example.webp','image/webp',24,$2,$3,'ready') returning id`,[org,"a".repeat(64),owner]);
    await assert.rejects(submit("media",{projectId:project,assetId:mediaAsset}),{code:"42501"});
    await db.exec("reset role");
    await db.query(`insert into propit_ops.media_links(asset_id,target_type,target_id,role,created_by)
      values($1,'project',$2,'gallery',$3)`,[mediaAsset,project,owner]);
    assert.equal((await submit("media",{projectId:project,assetId:mediaAsset})).status,"submitted");
    await assert.rejects(submit("document",{projectId:project,assetId:mediaAsset}),{code:"42501"});
    const proposal=await submit("price_observation",{projectId:project,unitId:unit,price:13000,priceBasis:"per_sqft",measurementBasis:"carpet",currency:"INR",source:"Verified synthetic price",observedOn:today});
    await assert.rejects(execute(proposal,"apply"),{code:"42501"});
    await session(writer,"aal2");
    await assert.rejects(execute(proposal,"apply"),{code:"P0004"});
    const accepted=await approval(proposal);
    await session(writer);
    await assert.rejects(execute(accepted,"apply"),{code:"42501"});
    await session(writer,"aal2");
    await assert.rejects(execute({...accepted,checksum:"0".repeat(32)},"apply"),{code:"P0004"});
    assert.equal((await publicListing()).price,12000000);
    const applied=await execute(accepted,"apply");
    assert.equal(applied.status,"applied");
    assert.equal(applied.result?.observations?.[0].askingPrice,13000000);
    assert.notEqual(applied.result?.observations?.[0].availabilityOn,today);
    assert.deepEqual(await execute(accepted,"apply"),applied);
    assert.equal((await publicListing()).price,12000000);
    await assert.rejects(execute(accepted,"publish"),{code:"42501"});
    await session(reviewer,"aal2");
    const published=await execute(accepted,"publish");
    assert.equal(published.status,"published");
    assert.equal((await execute(accepted,"publish")).snapshotId,published.snapshotId);
    assert.deepEqual(await publicListing(),{...baseline.properties[0],price:13000000,pricePerSqft:13000});
    const request={projectId:project,unitIds:[unit,unit2],mode:"availability",availability:"reserved",source:"Verified synthetic inventory",observedOn:today};
    await session(owner);
    const invalid=await scalar<{errors:unknown[]}>("public.developer_bulk_inventory_preview($1,$2,$3)",[org,project,{...request,unitIds:[unit,owner]}]);
    assert.equal(invalid.errors.length,1);
    const preview=await scalar<{checksum:string;rows:unknown[]}>("public.developer_bulk_inventory_preview($1,$2,$3)",[org,project,request]);
    assert.equal(preview.rows.length,2);
    await assert.rejects(submit("bulk_inventory",{...request,previewChecksum:"0".repeat(32)}),{code:"P0004"});
    const bulk=await approval(await submit("bulk_inventory",{...request,previewChecksum:preview.checksum}));
    await session(writer,"aal2");
    const bulkApplied=await execute(bulk,"apply");
    assert.equal(bulkApplied.result?.observations?.length,2);
    await session(reviewer,"aal2");
    assert.equal((await execute(bulk,"publish")).status,"published");
    const live=await publicListing();
    assert.equal(live.stockStatus,"reserved");
    assert.equal(stockLabel(live.stockStatus,live.stockObservedOn,Date.parse(today)+31*86_400_000),"Availability unconfirmed");
    assert.equal((await publicListing()).price,13000000);
    // Force the second observation in a batch to fail after the first is inserted.
    const failureRequest={...request,source:"Force rollback",availability:"sold"};
    await session(owner);
    const failurePreview=await scalar<{checksum:string;rows:{unitId:string}[]}>("public.developer_bulk_inventory_preview($1,$2,$3)",[org,project,failureRequest]);
    const failure=await approval(await submit("bulk_inventory",{...failureRequest,previewChecksum:failurePreview.checksum}));
    await db.exec("reset role");
    const failingId=failurePreview.rows[1].unitId;
    await db.exec(`create function propit_ops.test_reject_second_unit() returns trigger language plpgsql as $$
      begin
        if new.source='Force rollback' and new.unit_id='${failingId}' then raise check_violation; end if;
        return new;
      end; $$;
      create trigger test_reject_second_unit before insert on propit_ops.unit_observations
      for each row execute function propit_ops.test_reject_second_unit();`);
    await session(writer,"aal2");
    assert.equal((await execute(failure,"apply")).status,"application_failed");
    await db.exec("reset role");
    assert.equal(await scalar<number>("(select count(*)::int from propit_ops.unit_observations where source='Force rollback')"),0);
    assert.equal(await scalar<number>("(select count(*)::int from propit_ops.developer_proposal_applications where submission_id=$1)",[failure.id]),0);
    await db.exec("drop trigger test_reject_second_unit on propit_ops.unit_observations");
    await session(writer,"aal2");
    assert.equal((await execute(failure,"apply")).status,"applied");
    const stale=await approval(await submit("availability_observation",{...request,unitId:unit}));
    await session(writer,"aal2");
    await scalar("public.admin_inventory_write($1,'observation',$2)",[project,{unitId:unit,askingPrice:15000000,availability:"sold",observedOn:today,source:"New staff observation"}]);
    assert.equal((await execute(stale,"apply")).status,"application_conflict");
    await db.exec("reset role");
    const history=await db.query<{asking_price:string|number}>("select asking_price from propit_ops.unit_observations where unit_id=$1 order by id",[unit]);
    assert.deepEqual(history.rows.map(row=>Number(row.asking_price)),[12000000,13000000,13000000,13000000,15000000]);
    assert.equal(await scalar<number>("(select count(*)::int from propit_ops.proposal_quality_scan_events)"),3);
    await session(owner);
    const notifications=await scalar<{event:string}[]>("public.developer_notification_list($1,null)",[org]);
    assert.ok(notifications.some(entry=>entry.event==="publication_failed" || entry.event==="published"));
    assert.ok(notifications.some(entry=>entry.event==="application_conflict"));
    assert.ok(notifications.some(entry=>entry.event==="application_failed"));
    const metaRequest={...request,mode:"metadata",value:1250,measurementBasis:"saleable",configuration:"3 BHK revised"};
    const metaPreview=await scalar<{checksum:string;rows:unknown[]}>("public.developer_bulk_inventory_preview($1,$2,$3)",[org,project,metaRequest]);
    assert.equal(metaPreview.rows.length,2);
    const metadata=await approval(await submit("bulk_inventory",{...metaRequest,previewChecksum:metaPreview.checksum}));
    await session(writer,"aal2");
    assert.equal((await execute(metadata,"apply")).status,"applied");
    await db.exec("reset role");
    const updated=await db.query<{configuration:string;saleable_sqft:string}>(`select configuration,saleable_sqft from propit_ops.project_units where id=any($1::uuid[])`,[[unit,unit2]]);
    assert.ok(updated.rows.every(row=>row.configuration==="3 BHK revised" && Number(row.saleable_sqft)===1250));


    const sheet=parseCsv(`unit_id,asking_price,currency,price_basis,area_basis,observation_date,source_reference
${unit2},14000,INR,per sqft,carpet,${today},Synthetic CSV source
`);
    const normalized=transformRows("price_observations",sheet.rows,suggestMappings("price_observations",sheet.headers));
    assert.equal(normalized[0].issues.length,0);
    const csvRequest={projectId:project,mode:"csv_price",csv:{filename:"observations.csv",sha256:"a".repeat(64)},
      csvRows:normalized.map(({values,rowNumber})=>({...values,rowNumber,currency:"INR",price:values.askingPrice,measurementBasis:"carpet"}))};
    await session(owner);
    const csv=await scalar<{checksum:string;errors:unknown[]}>("public.developer_bulk_inventory_preview($1,$2,$3)",[org,project,csvRequest]);
    assert.equal(csv.errors.length,0);
    await assert.rejects(submit("bulk_inventory",{...csvRequest,csv:{...csvRequest.csv,sha256:"b".repeat(64)},previewChecksum:csv.checksum}),{code:"P0004"});
    const csvApproval=await approval(await submit("bulk_inventory",{...csvRequest,previewChecksum:csv.checksum}));
    await session(writer,"aal2");
    assert.equal((await execute(csvApproval,"apply")).result?.observations?.[0].askingPrice,16800000);
    await session(reviewer,"aal2");
    assert.equal((await execute(csvApproval,"publish")).status,"publication_failed","an unpublished unit must not enter the catalogue");
    assert.equal((await publicListing()).price,13000000);
    const projectProposal=await approval(await submit("project",{name:"Working project",locality:"Hyderabad"}));
    await session(writer,"aal2");
    const outcome=await execute(projectProposal,"apply");
    assert.equal(outcome.status,"applied");
    await db.exec("reset role");
    assert.equal(await scalar<string>("(select status from propit_ops.projects where id=$1)",[outcome.result?.projectId]),"draft");
    const revisionProposal=await approval(await submit("project_revision",{projectId:project,name:"Cedar Revised",locality:"Hyderabad"}));
    await session(writer,"aal2");
    assert.equal((await execute(revisionProposal,"apply")).status,"applied");
    await db.exec("reset role");
    assert.equal(await scalar<string>("(select name from propit_ops.projects where id=$1)",[project]),"Cedar Revised");
  } finally {
    await db.close();
  }
});

test("ownership transfer requires both parties, recent MFA and an eligible administrator", async () => {
  const {db,owner,administrator,outsider,org,scalar,session}=await fixture();
  try {
    const transfer=(operation:string,target:string)=>scalar<{id:string;status:string}>("public.ownership_transfer($1,$2,$3)",[org,operation,target]);
    await session(owner,"aal2",false);
    await assert.rejects(transfer("initiate",administrator),{code:"42501"});
    await session(outsider,"aal2",true);
    await assert.rejects(transfer("initiate",administrator),{code:"42501"});
    await session(owner,"aal2",true);
    const first=await transfer("initiate",administrator);
    await assert.rejects(transfer("initiate",administrator),{code:"23505"});
    assert.equal((await transfer("cancel",first.id)).status,"cancelled");
    const expired=await transfer("initiate",administrator);
    await db.exec("reset role");
    await db.query("update propit_ops.organization_ownership_transfers set created_at=now()-interval '2 days',expires_at=now()-interval '1 day' where id=$1",[expired.id]);
    await session(administrator,"aal2",true);
    assert.equal((await transfer("accept",expired.id)).status,"expired");
    await session(owner,"aal2",true);
    const valid=await transfer("initiate",administrator);
    await assert.rejects(transfer("accept",valid.id),{code:"42501"});
    await session(administrator);
    await assert.rejects(transfer("accept",valid.id),{code:"42501"});
    await session(administrator,"aal2",true);
    assert.equal((await transfer("accept",valid.id)).status,"completed");
    assert.equal((await transfer("accept",valid.id)).status,"completed");
    assert.equal((await scalar<{owner:boolean}>("public.ownership_security($1)",[org])).owner,true);
    await assert.rejects(scalar("public.team_change($1,$2,'revoke',null,null,2)",[org,administrator]),{code:"42501"});
    await session(owner);
    assert.equal((await scalar<{owner:boolean}>("public.ownership_security($1)",[org])).owner,false);
    await db.exec("reset role");
    assert.equal(await scalar<string>("(select role from propit_ops.organization_members where organization_id=$1 and user_id=$2)",[org,owner]),"organization_administrator");
    assert.equal(await scalar<number>("(select count(*)::int from propit_ops.organization_members where organization_id=$1 and role='organization_owner' and suspended_at is null)",[org]),1);
  } finally {
    await db.close();
  }
});
