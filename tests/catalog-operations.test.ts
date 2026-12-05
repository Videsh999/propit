import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { catalogSchema as publicCatalogSchema } from "../src/lib/data/catalog-schema";
import { generate } from "../src/lib/data/generate";
import { HYDERABAD } from "../src/lib/data/localities";
import { DEVELOPERS } from "../src/lib/data/developers";
import { propertyWorkspaceSchema, type PropertyOperation } from "../src/lib/operations/property-schema";
import { inventorySchema } from "../src/lib/operations/inventory-schema";
import { catalogSchema, parseCatalogForm, type CatalogKind, type CatalogOperation } from "../src/lib/operations/catalog-schema";

test("catalogue records require MFA, independent review and current revisions", async () => {
  const db = new PGlite();
  const actor = Object.fromEntries(["manager", "reviewer", "operator", "super", "customer", "developer"].map(
    (key, index) => [key, `20000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`],
  ));
  const newDeveloper = { name: "Demonstration Builder", legalName: "Demonstration Builder LLP", website: "https://example.com" };

  async function session(user: string, aal = "aal2", method?: string) {
    await db.exec("reset role; set role authenticated");
    await db.query("select set_config('request.jwt.claims', $1, false)", [
      JSON.stringify({ sub: user, aal, amr: method ? [{ method, timestamp: 1 }] : undefined }),
    ]);
  }
  async function write(kind: CatalogKind, operation: CatalogOperation, id: string | null, revision: number | null, fields?: object) {
    const rows = await db.query<{ id: string }>("select public.admin_catalog_write($1,$2,$3,$4,$5) as id",
      [kind, operation, id, revision, fields ? JSON.stringify(fields) : null]);
    return rows.rows[0].id;
  }
  async function read(kind: CatalogKind, id: string | null = null) {
    const rows = await db.query<{ data: unknown }>("select public.admin_catalog_read($1,$2,0) as data", [kind, id]);
    return catalogSchema.parse(rows.rows[0].data);
  }

  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create schema auth;
      create schema storage;
      create table storage.buckets (
        id text primary key, name text not null, public boolean not null default false,
        file_size_limit bigint, allowed_mime_types text[]
      );
      create table auth.users(id uuid primary key);
      create function auth.jwt() returns jsonb language sql stable
      as $$ select nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;
      create function auth.uid() returns uuid language sql stable
      as $$ select (auth.jwt()->>'sub')::uuid $$;
      grant usage on schema auth to authenticated;
    `);
    const migrations = new URL("../supabase/migrations/", import.meta.url);
    for (const name of (await readdir(migrations)).sort().filter(name => name.endsWith(".sql"))) {
      await db.exec(await readFile(new URL(name, migrations), "utf8"));
    }
    for (const user of Object.values(actor)) await db.query("insert into auth.users values ($1)", [user]);
    await db.query(`insert into propit_ops.staff_assignments (user_id,role)
      values ($1,'property_manager'),($2,'verification_officer'),($3,'operations_administrator'),($4,'super_administrator')`,
      [actor.manager, actor.reviewer, actor.operator, actor.super]);

    await db.exec("set role anon");
    await assert.rejects(read("developer"), { code: "42501" });
    for (const user of [actor.customer, actor.developer]) {
      await session(user);
      await assert.rejects(read("project"), { code: "42501" });
      await assert.rejects(write("developer", "create", null, null, newDeveloper), { code: "42501" });
    }

    await session(actor.manager, "aal1");
    await assert.rejects(read("developer"), { code: "42501" });
    await assert.rejects(write("developer", "create", null, null, newDeveloper), { code: "42501" });
    await db.exec("reset role");
    await db.query("update propit_ops.staff_assignments set allow_password_sign_in = true where user_id = $1", [actor.manager]);
    await assert.rejects(
      db.query("update propit_ops.staff_assignments set allow_password_sign_in = true where user_id = $1", [actor.operator]),
      { code: "23505" },
    );
    for (const [id, method] of [[actor.manager, "magiclink"], [actor.operator, "password"], [actor.customer, "password"]]) {
      await session(id, "aal1", method);
      await assert.rejects(read("developer"), { code: "42501" });
    }
    await session(actor.manager, "aal1", "password");
    const { rows: signedIn } = await db.query<{ value: { requiresMfa: boolean } }>("select public.admin_capabilities() as value");
    assert.equal(signedIn[0].value.requiresMfa, false);
    assert.deepEqual((await read("developer")).records, []);
    await assert.rejects(write("developer", "approve", null, null, newDeveloper), { code: "42501" });
    await db.exec("reset role");
    await db.query("update propit_ops.staff_assignments set allow_password_sign_in = false where user_id = $1", [actor.manager]);
    await session(actor.manager, "aal1", "password");
    await assert.rejects(read("developer"), { code: "42501" });
    await session(actor.manager);
    const developer = await write("developer", "create", null, null, newDeveloper);
    assert.equal((await read("developer", developer)).records[0].status, "draft");
    await assert.rejects(write("developer", "create", null, null, { ...newDeveloper, legalName: newDeveloper.legalName.toUpperCase() }), { code: "23505" });
    await write("developer", "edit", developer, 1, { ...newDeveloper, name: "Demo Builder Revised" });
    await assert.rejects(write("developer", "edit", developer, 1, newDeveloper), { code: "P0004" });
    await write("developer", "submit", developer, 2);
    await assert.rejects(write("developer", "approve", developer, 3), { code: "42501" });
    await assert.rejects(db.query("select * from propit_ops.developers"), { code: "42501" });
    await assert.rejects(db.query("update propit_ops.staff_assignments set role='super_administrator'"), { code: "42501" });

    await session(actor.reviewer);
    await assert.rejects(write("developer", "create", null, null, newDeveloper), { code: "42501" });
    await write("developer", "request_changes", developer, 3);
    await session(actor.manager);
    await write("developer", "submit", developer, 4);
    await session(actor.reviewer);
    await write("developer", "approve", developer, 5);

    await session(actor.operator);
    const projectFields = { developerId: developer, name: "Demonstration Project", locality: "Kokapet" };
    const project = await write("project", "create", null, null, projectFields);
    const inventoryWrite = (target: string, op: string, fields: object) =>
      db.query("select public.admin_inventory_write($1,$2,$3)", [target, op, JSON.stringify(fields)]);
    async function inventoryRead(target: string) {
      const rows = await db.query<{ value: unknown }>("select public.admin_inventory_read($1,0) as value", [target]);
      return inventorySchema.parse(rows.rows[0].value);
    }
    await inventoryWrite(project, "tower", { name: "Demo Tower A" });
    const towerId = (await inventoryRead(project)).towers[0].id;
    await inventoryWrite(project, "floor", { towerId, floorNumber: 7 });
    const floorId = (await inventoryRead(project)).floors[0].id;
    await inventoryWrite(project, "unit", { floorId, unitNumber: "701", configuration: "3 BHK", carpetSqft: 1350.75 });
    const unit = (await inventoryRead(project)).units[0];
    assert.equal(unit.carpet_sqft, 1350.75);
    assert.equal(unit.availability, "unconfirmed");
    const secondProject = await write("project", "create", null, null, { ...projectFields, name: "Demonstration Annex" });
    await assert.rejects(inventoryWrite(secondProject, "floor", { towerId, floorNumber: 8 }), { code: "23503" });
    await assert.rejects(inventoryWrite(secondProject, "unit", { floorId, unitNumber: "701", configuration: "3 BHK", carpetSqft: 1350 }), { code: "23503" });
    const observed = await db.query<{ today: string }>("select ((now() at time zone 'Asia/Kolkata')::date)::text as today");
    const observation = { unitId: unit.id, askingPrice: 18500000, availability: "available", source: "Demonstration price sheet" };
    await assert.rejects(inventoryWrite(secondProject, "observation", { ...observation, observedOn: "2000-01-01" }), { code: "P0002" });
    await inventoryWrite(project, "observation", { ...observation, observedOn: "2000-01-01" });
    const stale = (await inventoryRead(project)).units[0];
    assert.equal(stale.stale, true);
    assert.equal(stale.availability, "unconfirmed");
    assert.equal(stale.history[0].availability, "available");
    const newObservation = { ...observation, observedOn: observed.rows[0].today, askingPrice: 19000000 };
    await inventoryWrite(project, "observation", newObservation);
    await inventoryWrite(project, "observation", newObservation);
    await assert.rejects(inventoryWrite(project, "observation", { ...observation, observedOn: "2999-01-01" }), { code: "22023" });
    const fresh = (await inventoryRead(project)).units[0];
    assert.equal(fresh.availability, "available");
    assert.deepEqual(fresh.history.map(row => row.asking_price), [19000000, 18500000]);

    // Imports reuse the existing developer draft workflow and require a separate reviewer.
    await session(actor.manager);
    const source = (await db.query<{data:{sources:{id:string}[]}}>(
      "select public.admin_import_workspace(null) as data",
    )).rows[0].data.sources.find(item => item.id);
    assert.ok(source);
    const rawRows = [{ external_id:"SYNTH-IMPORT-01", brand_name:"Imported Demonstration Builder", legal_name:"Imported Demonstration Builder LLP", website:"https://example.org", description:"Synthetic import fixture", source_reference:"Synthetic acceptance row" }];
    const importJob = (await db.query<{id:string}>(
      "select public.admin_import_create($1::jsonb,$2::jsonb) as id",
      [JSON.stringify({type:"developers",sourceId:source.id,filename:"synthetic-developers.csv",checksum:"a".repeat(64),fileBytes:256,headers:Object.keys(rawRows[0])}),JSON.stringify(rawRows)],
    )).rows[0].id;
    const transformed = [{rowNumber:2,values:{externalId:"SYNTH-IMPORT-01",sourceReference:"Synthetic acceptance row",name:"Imported Demonstration Builder",legalName:"Imported Demonstration Builder LLP",website:"https://example.org",description:"Synthetic import fixture"},issues:[]}];
    const mapping = {external_id:"external_id",brand_name:"brand_name",legal_name:"legal_name",website:"website",description:"description",source_reference:"source_reference",dateFormat:"ISO"};
    const validatedRevision = (await db.query<{revision:number}>(
      "select public.admin_import_validate($1,$2::jsonb,$3::jsonb,$4,$5) as revision",
      [importJob,JSON.stringify(mapping),JSON.stringify(transformed),"b".repeat(64),1],
    )).rows[0].revision;
    assert.equal(validatedRevision,2);
    await session(actor.reviewer);
    const approvedRevision = (await db.query<{revision:number}>("select public.admin_import_approve($1,$2) as revision",[importJob,validatedRevision])).rows[0].revision;
    await session(actor.manager);
    const processed = (await db.query<{result:{status:string;successful:number;failed:number}}>(
      "select public.admin_import_process_batch($1,$2,100) as result",[importJob,approvedRevision],
    )).rows[0].result;
    assert.deepEqual(processed,{processed:1,status:"completed",successful:1,failed:0,skipped:0});
    await db.exec("reset role");
    const importedDeveloper = await db.query<{id:string;status:string}>(
      "select id,status from propit_ops.developers where legal_name='Imported Demonstration Builder LLP'",
    );
    assert.equal(importedDeveloper.rows.length,1);
    assert.equal(importedDeveloper.rows[0].status,"draft");
    assert.equal((await db.query("select 1 from propit_ops.import_provenance where job_id=$1",[importJob])).rows.length,1);

    await session(actor.manager);
    const repeatedJob = (await db.query<{id:string}>("select public.admin_import_create($1::jsonb,$2::jsonb) as id",[
      JSON.stringify({type:"developers",sourceId:source.id,filename:"repeated-developers.csv",checksum:"c".repeat(64),fileBytes:128,headers:Object.keys(rawRows[0])}),JSON.stringify(rawRows),
    ])).rows[0].id;
    const repeatedRevision = (await db.query<{revision:number}>("select public.admin_import_validate($1,$2::jsonb,$3::jsonb,$4,$5) as revision",[
      repeatedJob,JSON.stringify(mapping),JSON.stringify(transformed),"d".repeat(64),1,
    ])).rows[0].revision;
    await session(actor.reviewer);
    const repeatedApprovedRevision = (await db.query<{revision:number}>("select public.admin_import_approve($1,$2) as revision",[repeatedJob,repeatedRevision])).rows[0].revision;
    await session(actor.manager);
    const repeated = (await db.query<{result:{status:string;successful:number;skipped:number}}>(
      "select public.admin_import_process_batch($1,$2,100) as result",[repeatedJob,repeatedApprovedRevision],
    )).rows[0].result;
    assert.deepEqual(repeated,{processed:1,status:"completed",successful:0,failed:0,skipped:1});
    await db.exec("reset role");
    assert.equal((await db.query("select 1 from propit_ops.developers where legal_name='Imported Demonstration Builder LLP'")).rows.length,1);

    const unitSourceValues={external_id:"UNIT-SYNTH-01",project_id:project,tower_identifier:"Demo Tower A",floor_identifier:"7",unit_number:"702",configuration:"3 BHK",carpet_area:"125",area_unit:"sqm",asking_price:"1.5 crore",currency:"INR",availability_status:"Available",observation_date:observed.rows[0].today,source_reference:"Synthetic inventory row"};
    const unitValues={externalId:"UNIT-SYNTH-01",sourceReference:"Synthetic inventory row",projectId:project,towerName:"Demo Tower A",floorNumber:7,unitNumber:"702",configuration:"3 BHK",carpetSqft:1345.49,askingPrice:15000000,availability:"available",observedOn:observed.rows[0].today,source:"Synthetic inventory row"};
    await session(actor.manager);
    const unitJob=(await db.query<{id:string}>("select public.admin_import_create($1::jsonb,$2::jsonb) as id",[
      JSON.stringify({type:"units",sourceId:source.id,filename:"synthetic-units.csv",checksum:"e".repeat(64),fileBytes:512,headers:Object.keys(unitSourceValues)}),JSON.stringify([unitSourceValues]),
    ])).rows[0].id;
    const unitRevision=(await db.query<{revision:number}>("select public.admin_import_validate($1,$2::jsonb,$3::jsonb,$4,$5) as revision",[
      unitJob,JSON.stringify({dateFormat:"ISO"}),JSON.stringify([{rowNumber:2,values:unitValues,issues:[]}]),"f".repeat(64),1,
    ])).rows[0].revision;
    await session(actor.reviewer);
    const unitApproved=(await db.query<{revision:number}>("select public.admin_import_approve($1,$2) as revision",[unitJob,unitRevision])).rows[0].revision;
    await session(actor.manager);
    const unitProcessed=(await db.query<{result:{status:string;successful:number;failed:number}}>("select public.admin_import_process_batch($1,$2,100) as result",[unitJob,unitApproved])).rows[0].result;
    assert.deepEqual(unitProcessed,{processed:1,status:"completed",successful:1,failed:0,skipped:0});
    assert.ok((await inventoryRead(project)).units.some(row=>row.unit_number==="702"&&row.availability==="available"&&row.history[0]?.asking_price===15000000));

    await write("project", "submit", project, 1);
    await assert.rejects(inventoryWrite(project, "tower", { name: "Locked during review" }), { code: "P0004" });
    await assert.rejects(write("project", "approve", project, 2), { code: "42501" });
    await session(actor.super);
    await write("project", "approve", project, 2);
    assert.equal((await read("project", project)).records[0].developer_name, "Demo Builder Revised");
    await session(actor.operator);
    const otherDeveloper = await write("developer", "create", null, null, {
      name: "Demonstration Other Developer", legalName: "Demonstration Other Developer LLP",
    });
    await write("developer", "submit", otherDeveloper, 1);
    await session(actor.reviewer);
    await write("developer", "approve", otherDeveloper, 2);
    await db.exec("reset role");
    const otherOrg = (await db.query<{ id: string }>(
      "select id from propit_ops.organizations where developer_id = $1", [otherDeveloper])).rows[0].id;
    const org = (await db.query<{ id: string }>("select id from propit_ops.organizations where developer_id = $1", [developer])).rows[0].id;
    await db.query("insert into propit_ops.organization_members (organization_id, user_id, role) values ($1,$2,'representative')",
      [org, actor.developer]);
    await session(actor.developer);
    const portal = await db.query<{ data: { projects: { id: string }[] } }>(
      "select public.developer_portal($1,0) as data", [org]);
    assert.deepEqual(portal.rows[0].data.projects.map(row => row.id), [project]);
    await assert.rejects(db.query("select public.developer_portal($1,0)", [otherOrg]), { code: "42501" });
    await assert.rejects(read("project"), { code: "42501" });
    await assert.rejects(db.query("update propit_ops.organization_members set role = 'organization_administrator'"), { code: "42501" });
    await session(actor.customer);
    await assert.rejects(db.query("select public.developer_portal($1,0)", [org]), { code: "42501" });
    await db.exec("reset role");
    await db.query("update propit_ops.organization_members set suspended_at = now() where organization_id = $1", [org]);
    await session(actor.developer);
    await assert.rejects(db.query("select public.developer_portal($1,0)", [org]), { code: "42501" });
    await db.exec("reset role");
    const generated = generate();
    const baseProject = { ...generated.projects[0], name: "Demonstration Project" };
    const baseDeveloper = { ...DEVELOPERS.find(item=>item.id===baseProject.developerId)!, name: "Demo Builder Revised" };
    const baseline = publicCatalogSchema.parse({
      city:HYDERABAD, localities:generated.localities, projects:[baseProject], developers:[baseDeveloper], properties:[], pois:[],
    });
    await db.query("insert into public.catalog_snapshots(city_slug,payload,source_name,published) values('hyderabad',$1,'Synthetic test only',true)",[JSON.stringify(baseline)]);
    const draft = {projectId:project,unitId:unit.id,title:"Demonstration Listing",address:"Example street",
      latitude:baseProject.location.lat,longitude:baseProject.location.lng,price:18500000,area:1350.75,bedrooms:3,bathrooms:2,
      listingType:"buy",propertyType:"apartment",possession:"ready",availableOn:"2026-12-01",
      imageUrl:"https://example.com/example.jpg",description:"Synthetic fixture",amenities:["Pool"],sourceReference:"PRIVATE test provenance"};
    async function property(op: PropertyOperation,id: string|null,rev: number|null,fields?:object) {
      return (await db.query<{id:string}>("select public.admin_property_write($1,$2,$3,$4) as id",
        [op,id,rev,fields ? JSON.stringify(fields) : null])).rows[0].id;
    }
    async function publicSnapshot() {
      const row=(await db.query<{id:string,payload:unknown}>("select id,payload from public.catalog_snapshots where published")).rows[0];
      return {id:row.id, payload:publicCatalogSchema.parse(row.payload)};
    }
    await session(actor.customer);
    await assert.rejects(property("create",null,null,draft),{code:"42501"});
    await session(actor.manager,"aal1");
    await assert.rejects(property("create",null,null,draft),{code:"42501"});
    await session(actor.manager);
    const initial=await publicSnapshot();
    const propertyId=await property("create",null,null,draft);
    const staffRecord=await db.query<{data:unknown}>("select public.admin_property_workspace($1,0) as data",[propertyId]);
    assert.equal(propertyWorkspaceSchema.parse(staffRecord.rows[0].data).records[0].title,draft.title);
    await property("submit",propertyId,1);
    await assert.rejects(property("publish",propertyId,2),{code:"42501"});
    assert.equal((await publicSnapshot()).id,initial.id);
    await session(actor.reviewer);
    await assert.rejects(property("approve",propertyId,2),{code:"P0004"});
    await property("review",propertyId,2);
    await property("approve",propertyId,3);
    await assert.rejects(property("publish",propertyId,4),{code:"42501"});
    await session(actor.super);
    await property("publish",propertyId,4);
    const first=await publicSnapshot();
    assert.notEqual(first.id,initial.id);
    assert.equal(first.payload.properties[0].price,18500000);
    assert.equal(first.payload.properties[0].projectId,baseProject.id);
    assert.doesNotMatch(JSON.stringify(first.payload),/PRIVATE test provenance|source_reference|submitted_by/);
    await session(actor.operator);
    const uploadSession=(await db.query<{value:{id:string}}>(
      "select public.admin_media_upload_start($1::jsonb) as value",
      [JSON.stringify({category:"property_photo",classification:"photograph",targetType:"property",targetId:propertyId,
        role:"cover",order:0,filename:"approved-home.png",mimeType:"image/png",size:4,caption:"Balcony view",
        altText:"Balcony facing the garden",sourceReference:"Owner supplied",usageRights:"Permission recorded"})],
    )).rows[0].value;
    const variantPath=`variants/${uploadSession.id}/gallery.webp`;
    await db.exec("set role service_role");
    const completed=(await db.query<{id:string}>(
      "select public.admin_media_upload_complete($1,$2,$3::jsonb) as id",
      [uploadSession.id,actor.operator,JSON.stringify({mimeType:"image/png",byteSize:4,checksum:"a".repeat(64),width:2,height:2,
        variants:[{role:"gallery",bucket:"propit-media-incoming",path:variantPath,mimeType:"image/webp",width:2,height:2,byteSize:4,checksum:"b".repeat(64)}]})],
    )).rows[0].id;
    await session(actor.reviewer);
    await db.query("select public.admin_media_review($1,'approve',1,'')",[completed]);
    await session(actor.operator);
    const prepared=(await db.query<{value:{version:number}}>("select public.admin_media_publish_prepare($1) as value",[completed])).rows[0].value;
    const publicPath=`media/${completed}/v${prepared.version}/gallery.webp`;
    await db.exec("set role service_role");
    await db.query("select public.admin_media_publish_complete($1,$2,$3::jsonb)",[
      completed,actor.operator,JSON.stringify([{role:"gallery",path:publicPath,url:`https://storage.example/${publicPath}`,mimeType:"image/webp"}]),
    ]);
    await session(actor.operator);
    assert.equal((await publicSnapshot()).id,first.id,"publishing media alone cannot bypass property revision review");

    const replacementSession=(await db.query<{value:{id:string}}>("select public.admin_media_upload_start($1::jsonb) as value",[
      JSON.stringify({replaceAssetId:completed,category:"property_photo",classification:"photograph",filename:"replacement-home.png",mimeType:"image/png",size:4,
        caption:"Updated balcony",altText:"Updated balcony facing the garden",sourceReference:"Owner supplied",usageRights:"Permission recorded"}),
    ])).rows[0].value;
    await db.exec("set role service_role");
    await db.query("select public.admin_media_upload_complete($1,$2,$3::jsonb)",[replacementSession.id,actor.operator,JSON.stringify({mimeType:"image/png",byteSize:4,checksum:"c".repeat(64),width:2,height:2,
      variants:[{role:"gallery",bucket:"propit-media-incoming",path:`variants/${replacementSession.id}/gallery.webp`,mimeType:"image/webp",width:2,height:2,byteSize:4,checksum:"d".repeat(64)}]})]);
    await session(actor.operator);
    const versionState=(await db.query<{value:{asset:{currentVersion:number;publishedVersion:number;publicationStatus:string}}}>("select public.admin_media_detail($1) as value",[completed])).rows[0].value.asset;
    assert.deepEqual({current_version:versionState.currentVersion,published_version:versionState.publishedVersion,publication_status:versionState.publicationStatus},
      {current_version:2,published_version:1,publication_status:"published"},"pending replacement must leave the previous version live");
    assert.deepEqual((await publicSnapshot()).payload.properties[0].images,[],"pending replacement must not add an unapproved image to the public listing");
    await session(actor.reviewer);
    await db.query("select public.admin_media_review($1,'approve',2,'')",[completed]);
    await session(actor.operator);
    const replacementPrepared=(await db.query<{value:{version:number}}>("select public.admin_media_publish_prepare($1) as value",[completed])).rows[0].value;
    assert.equal(replacementPrepared.version,2);
    const replacementPath=`media/${completed}/v2/gallery.webp`;
    await db.exec("set role service_role");
    await db.query("select public.admin_media_publish_complete($1,$2,$3::jsonb)",[completed,actor.operator,JSON.stringify([
      {role:"gallery",path:replacementPath,url:`https://storage.example/${replacementPath}`,mimeType:"image/webp"},
    ])]);
    await session(actor.operator);
    const publishedState=(await db.query<{value:{asset:{publishedVersion:number}}}>("select public.admin_media_detail($1) as value",[completed])).rows[0].value.asset;
    assert.equal(publishedState.publishedVersion,2);
    const floorPlanSession=(await db.query<{value:{id:string}}>("select public.admin_media_upload_start($1::jsonb) as value",[
      JSON.stringify({category:"floor_plan",classification:"document",targetType:"property",targetId:propertyId,role:"floor_plan",filename:"floor-plan.pdf",mimeType:"application/pdf",size:5,
        caption:"Approved floor plan",altText:"Floor plan document",roomTag:"Floor plan",sourceReference:"Builder supplied",usageRights:"Permission recorded"}),
    ])).rows[0].value;
    await db.exec("set role service_role");
    const floorPlanId=(await db.query<{id:string}>("select public.admin_media_upload_complete($1,$2,$3::jsonb) as id",[
      floorPlanSession.id,actor.operator,JSON.stringify({mimeType:"application/pdf",byteSize:5,checksum:"8".repeat(64),variants:[
        {role:"gallery",bucket:"propit-private-documents",path:`incoming/${actor.operator}/${floorPlanSession.id}/original`,mimeType:"application/pdf",byteSize:5,checksum:"8".repeat(64)},
      ]}),
    ])).rows[0].id;
    await session(actor.reviewer);
    await db.query("select public.admin_media_review($1,'approve',1,'')",[floorPlanId]);
    await session(actor.operator);
    const floorPlanPrepared=(await db.query<{value:{version:number}}>("select public.admin_media_publish_prepare($1) as value",[floorPlanId])).rows[0].value;
    assert.equal(floorPlanPrepared.version,1);
    const floorPlanPath=`media/${floorPlanId}/v1/gallery.pdf`;
    await db.exec("set role service_role");
    await db.query("select public.admin_media_publish_complete($1,$2,$3::jsonb)",[floorPlanId,actor.operator,JSON.stringify([
      {role:"gallery",path:floorPlanPath,url:`https://storage.example/${floorPlanPath}`,mimeType:"application/pdf"},
    ])]);
    await session(actor.operator);
    const rejectedSession=(await db.query<{value:{id:string}}>("select public.admin_media_upload_start($1::jsonb) as value",[
      JSON.stringify({replaceAssetId:completed,category:"property_photo",classification:"photograph",filename:"rejected-replacement.png",mimeType:"image/png",size:4,
        caption:"Unapproved replacement",altText:"Unapproved replacement",sourceReference:"Owner supplied",usageRights:"Permission recorded"}),
    ])).rows[0].value;
    await db.exec("set role service_role");
    await db.query("select public.admin_media_upload_complete($1,$2,$3::jsonb)",[rejectedSession.id,actor.operator,JSON.stringify({mimeType:"image/png",byteSize:4,checksum:"e".repeat(64),width:2,height:2,
      variants:[{role:"gallery",bucket:"propit-media-incoming",path:`variants/${rejectedSession.id}/gallery.webp`,mimeType:"image/webp",width:2,height:2,byteSize:4,checksum:"f".repeat(64)}]})]);
    await session(actor.reviewer);
    await db.query("select public.admin_media_review($1,'reject',3,'Replacement image does not match the property.')",[completed]);
    await session(actor.operator);
    assert.equal((await db.query<{value:{asset:{publishedVersion:number;currentVersion:number;publicationStatus:string}}}>("select public.admin_media_detail($1) as value",[completed])).rows[0].value.asset.publishedVersion,2,
      "a rejected replacement must keep the previous published version");
    await property("edit",propertyId,5,{...draft,price:19000000});
    assert.deepEqual((await publicSnapshot()).payload.properties[0].images,[],"draft edits cannot leak a replacement version");
    await property("submit",propertyId,6);
    await assert.rejects(property("review",propertyId,7),{code:"42501"});
    await session(actor.reviewer);
    await property("review",propertyId,7);
    await property("approve",propertyId,8);
    await session(actor.super);
    await property("publish",propertyId,9);
    const revised=await publicSnapshot();
    assert.equal(revised.payload.properties[0].price,19000000);
    assert.equal(revised.payload.properties[0].id,first.payload.properties[0].id);
    assert.equal(revised.payload.properties[0].images[0].url,`https://storage.example/${replacementPath}`);
    assert.equal(revised.payload.properties[0].images[0].version,2);
    assert.equal(revised.payload.properties[0].images[0].alt,"Updated balcony facing the garden");
    assert.equal(revised.payload.properties[0].floorPlanUrl,`https://storage.example/${floorPlanPath}`);
    await property("archive",propertyId,10);
    assert.equal((await publicSnapshot()).payload.properties.length,0);
    await property("restore",propertyId,11);
    assert.equal((await publicSnapshot()).payload.properties.length,0);

    await assert.rejects(write("developer", "archive", developer, 6), { code: "23503" });
    await write("project", "archive", project, 3);
    await write("developer", "archive", developer, 6);
    await assert.rejects(write("project", "create", null, null, { ...projectFields, name: "Another Project" }), { code: "23503" });
    await write("developer", "restore", developer, 7);
    await write("project", "restore", project, 4);

    assert.deepEqual((await read("project", project)).history.map(event => event.action),
      ["restore", "archive", "withdraw", "approve", "submit", "create"]);
    await db.exec("reset role");
    await db.query("update propit_ops.staff_assignments set suspended_at = now() where user_id = $1", [actor.operator]);
    await session(actor.operator);
    assert.equal((await db.query<{ value: unknown }>("select public.admin_capabilities() as value")).rows[0].value, null);
    await assert.rejects(read("developer"), { code: "42501" });
    await assert.rejects(db.query("select public.admin_read_workspace('listings')"), { code: "42501" });
  } finally {
    await db.close();
  }
});

test("catalogue form validates draft fields and keeps transitions revision-bound", () => {
  const form = new FormData();
  Object.entries({ kind: "developer", operation: "create", name: " Demo Builder ", legalName: "Demo Builder LLP",
    website: "http://example.com", description: "" }).forEach(([key, value]) => form.set(key, value));
  assert.throws(() => parseCatalogForm(form));
  form.set("website", "https://example.com");
  assert.equal(parseCatalogForm(form).values?.name, "Demo Builder");
  form.set("operation", "approve");
  assert.throws(() => parseCatalogForm(form));
  form.set("id", "20000000-0000-4000-8000-000000000001");
  form.set("revision", "2");
  assert.equal(parseCatalogForm(form).revision, 2);
  assert.equal(parseCatalogForm(form).values, null);
});
