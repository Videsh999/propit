begin;

-- Keep legacy unit area in carpet_sqft only when that is already the declared
-- schema basis. New area types remain nullable until an authoritative value is submitted.
alter table propit_ops.project_units
  add column built_up_sqft numeric(10,2) check (built_up_sqft between 0.01 and 1000000),
  add column super_built_up_sqft numeric(10,2) check (super_built_up_sqft between 0.01 and 1000000),
  add column saleable_sqft numeric(10,2) check (saleable_sqft between 0.01 and 1000000),
  add column plot_sqft numeric(10,2) check (plot_sqft between 0.01 and 1000000),
  add column balcony_sqft numeric(10,2) check (balcony_sqft between 0.01 and 1000000),
  add column terrace_sqft numeric(10,2) check (terrace_sqft between 0.01 and 1000000),
  add column original_area_value numeric(12,3) check (original_area_value > 0),
  add column original_area_unit text check (original_area_unit in ('sqft','sqm','sqyd','acre','hectare')),
  add column normalized_area_unit text not null default 'sqft' check (normalized_area_unit = 'sqft');
alter table propit_ops.properties
  add column legacy_area numeric(12,3),
  add column area_measurement_type text not null default 'legacy_unknown'
    check (area_measurement_type in ('carpet','built_up','super_built_up','saleable','plot','legacy_unknown')),
  add column carpet_area_sqft numeric(10,2) check (carpet_area_sqft between 0.01 and 1000000),
  add column built_up_area_sqft numeric(10,2) check (built_up_area_sqft between 0.01 and 1000000),
  add column super_built_up_area_sqft numeric(10,2) check (super_built_up_area_sqft between 0.01 and 1000000),
  add column saleable_area_sqft numeric(10,2) check (saleable_area_sqft between 0.01 and 1000000),
  add column plot_area_sqft numeric(10,2) check (plot_area_sqft between 0.01 and 1000000),
  add column balcony_area_sqft numeric(10,2) check (balcony_area_sqft between 0.01 and 1000000),
  add column terrace_area_sqft numeric(10,2) check (terrace_area_sqft between 0.01 and 1000000),
  add column original_area_value numeric(12,3) check (original_area_value > 0),
  add column original_area_unit text check (original_area_unit in ('sqft','sqm','sqyd','acre','hectare')),
  add column normalized_area_unit text not null default 'sqft' check (normalized_area_unit = 'sqft');
update propit_ops.properties set legacy_area = area where legacy_area is null;
create function propit_ops.preserve_property_area_basis() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.area_measurement_type='legacy_unknown' then
    new.legacy_area:=coalesce(new.legacy_area,new.area);
  elsif new.area_measurement_type='carpet' then
    new.carpet_area_sqft:=coalesce(new.carpet_area_sqft,new.area);
  elsif new.area_measurement_type='built_up' then
    new.built_up_area_sqft:=coalesce(new.built_up_area_sqft,new.area);
  elsif new.area_measurement_type='super_built_up' then
    new.super_built_up_area_sqft:=coalesce(new.super_built_up_area_sqft,new.area);
  elsif new.area_measurement_type='saleable' then
    new.saleable_area_sqft:=coalesce(new.saleable_area_sqft,new.area);
  elsif new.area_measurement_type='plot' then
    new.plot_area_sqft:=coalesce(new.plot_area_sqft,new.area);
  end if;
  return new;
end;
$$;
create trigger property_area_basis_guard before insert or update of area,area_measurement_type on propit_ops.properties
for each row execute function propit_ops.preserve_property_area_basis();

create function propit_ops.admin_property_write_with_areas(operation text,record_id uuid,expected_revision integer,fields jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare saved uuid; basis text; actor uuid:=auth.uid();
begin
  saved:=propit_ops.property_write(operation,record_id,expected_revision,fields);
  if operation in ('create','edit') then
    perform propit_ops.require_permission('catalog.write');
    basis:=coalesce(fields->>'areaMeasurementType','legacy_unknown');
    if basis not in ('carpet','built_up','super_built_up','saleable','plot','legacy_unknown') then raise invalid_parameter_value; end if;
    update propit_ops.properties set area_measurement_type=basis,
      legacy_area=case when basis='legacy_unknown' then area else null end,
      carpet_area_sqft=nullif(fields->>'carpetAreaSqft','')::numeric,
      built_up_area_sqft=nullif(fields->>'builtUpAreaSqft','')::numeric,
      super_built_up_area_sqft=nullif(fields->>'superBuiltUpAreaSqft','')::numeric,
      saleable_area_sqft=nullif(fields->>'saleableAreaSqft','')::numeric,
      plot_area_sqft=nullif(fields->>'plotAreaSqft','')::numeric,
      balcony_area_sqft=nullif(fields->>'balconyAreaSqft','')::numeric,
      terrace_area_sqft=nullif(fields->>'terraceAreaSqft','')::numeric,
      original_area_value=nullif(fields->>'originalAreaValue','')::numeric,
      original_area_unit=nullif(fields->>'originalAreaUnit',''),normalized_area_unit='sqft'
      where id=saved;
  end if;
  return saved;
end;
$$;
create or replace function public.admin_property_write(operation text,record_id uuid,expected_revision integer,fields jsonb) returns uuid
language sql security invoker set search_path='' as $$ select propit_ops.admin_property_write_with_areas(operation,record_id,expected_revision,fields); $$;

create function propit_ops.admin_inventory_write_with_areas(project uuid,operation text,fields jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare actor uuid:=auth.uid(); unit_id uuid;
begin
  perform propit_ops.inventory_write(project,operation,fields);
  if operation='unit' then
    perform propit_ops.require_permission('catalog.write');
    select u.id into strict unit_id from propit_ops.project_units u
      where u.project_id=project and u.floor_id is not distinct from nullif(fields->>'floorId','')::uuid
        and u.unit_number=btrim(fields->>'unitNumber') and u.created_by=actor
      order by u.created_at desc limit 1;
    update propit_ops.project_units set
      built_up_sqft=nullif(fields->>'builtUpSqft','')::numeric,
      super_built_up_sqft=nullif(fields->>'superBuiltUpSqft','')::numeric,
      saleable_sqft=nullif(fields->>'saleableSqft','')::numeric,
      plot_sqft=nullif(fields->>'plotSqft','')::numeric,
      balcony_sqft=nullif(fields->>'balconySqft','')::numeric,
      terrace_sqft=nullif(fields->>'terraceSqft','')::numeric,
      original_area_value=coalesce(nullif(fields->>'originalAreaValue','')::numeric,nullif(fields->>'carpetSqft','')::numeric),
      original_area_unit=coalesce(nullif(fields->>'originalAreaUnit',''),'sqft'),normalized_area_unit='sqft'
      where id=unit_id;
  end if;
end;
$$;
create or replace function propit_ops.inventory_read(project uuid,page_offset integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform propit_ops.require_permission('catalog.read');
  if project is null or page_offset is null or page_offset not between 0 and 100000 then raise invalid_parameter_value; end if;
  if not exists(select 1 from propit_ops.projects p where p.id=project) then raise no_data_found; end if;
  return jsonb_build_object(
    'towers',coalesce((select jsonb_agg(to_jsonb(t) order by t.name,t.id) from (select id,name from propit_ops.project_towers where project_id=project order by name,id limit 400) t),'[]'),
    'floors',coalesce((select jsonb_agg(to_jsonb(f) order by f.tower_name,f.floor_number,f.id) from (
      select f.id,t.name as tower_name,f.floor_number from propit_ops.project_floors f join propit_ops.project_towers t on t.id=f.tower_id
      where f.project_id=project order by t.name,f.floor_number,f.id limit 1000) f),'[]'),
    'units',coalesce((select jsonb_agg(to_jsonb(u) order by u.unit_number,u.id) from (
      select u.id,u.unit_number,u.configuration,u.carpet_sqft,u.built_up_sqft,u.super_built_up_sqft,u.saleable_sqft,u.plot_sqft,
        u.balcony_sqft,u.terrace_sqft,u.original_area_value,u.original_area_unit,u.normalized_area_unit,f.floor_number,t.name as tower_name,
        case when current.observed_on<(now() at time zone 'Asia/Kolkata')::date-30 then 'unconfirmed' else coalesce(current.availability,'unconfirmed') end availability,
        coalesce(current.observed_on<(now() at time zone 'Asia/Kolkata')::date-30,false) stale,coalesce(recent.history,'[]') history
      from (select * from propit_ops.project_units where project_id=project order by unit_number,id limit 26 offset page_offset) u
      left join propit_ops.project_floors f on f.id=u.floor_id left join propit_ops.project_towers t on t.id=f.tower_id
      left join lateral (select o.observed_on,o.availability from propit_ops.unit_observations o where o.unit_id=u.id order by o.observed_on desc,o.id desc limit 1) current on true
      left join lateral (select jsonb_agg(to_jsonb(o) order by o.observed_on desc,o.id desc) history from (
        select id,observed_on,availability,asking_price,source from propit_ops.unit_observations where unit_id=u.id order by observed_on desc,id desc limit 10) o) recent on true
    ) u),'[]'));
end;
$$;
create or replace function public.admin_inventory_write(project uuid,operation text,fields jsonb)
returns void language sql security invoker set search_path = '' as $$ select propit_ops.admin_inventory_write_with_areas(project,operation,fields); $$;
-- Re-project published properties using only explicitly typed areas. Keep old generic
-- area values private to the legacy record until an operator establishes their basis.
create or replace function propit_ops.replace_public_property(record propit_ops.properties, withdraw boolean, actor uuid)
returns void language plpgsql security invoker set search_path='' as $$
declare snapshot jsonb; next_id uuid; public_project jsonb; projection jsonb; listings jsonb;
  public_id text := 'propit-' || record.id; unit_floor integer; approved_images jsonb;
  rated_area numeric; rated_basis text;
begin
  perform pg_advisory_xact_lock(hashtext('propit-catalog-publish'));
  select payload into strict snapshot from public.catalog_snapshots where city_slug='hyderabad' and published;
  if jsonb_typeof(snapshot->'properties') is distinct from 'array' then raise invalid_parameter_value; end if;
  select coalesce(jsonb_agg(p order by ordinal),'[]') into listings from jsonb_array_elements(snapshot->'properties') with ordinality as entries(p,ordinal) where p->>'id' is distinct from public_id;
  if withdraw and listings=snapshot->'properties' then return; end if;
  if not withdraw then
    select p into strict public_project from propit_ops.projects j join propit_ops.developers d on d.id=j.developer_id
      cross join lateral jsonb_array_elements(snapshot->'projects') p cross join lateral jsonb_array_elements(snapshot->'developers') b
      where j.id=record.project_id and j.status='approved' and d.status='approved' and lower(p->>'name')=lower(j.name) and lower(b->>'name')=lower(d.name) and b->>'id'=p->>'developerId';
    if jsonb_array_length(listings)>=20000 then raise check_violation; end if;
    select f.floor_number into unit_floor from propit_ops.project_units u join propit_ops.project_floors f on f.id=u.floor_id where u.id=record.unit_id;
    select coalesce(jsonb_agg(jsonb_build_object('url',v.public_url,'roomTag',coalesce(nullif(mv.room_tag,''),a.category),'caption',mv.caption,'alt',mv.alt_text,'width',v.width,'height',v.height,'classification',a.classification,'assetId',a.id,'version',a.published_version)
      order by l.display_order,l.created_at),'[]') into approved_images
    from propit_ops.media_links l join propit_ops.media_assets a on a.id=l.asset_id and a.publication_status='published' and a.published_version is not null and a.archived_at is null
    join propit_ops.media_versions mv on mv.asset_id=a.id and mv.version=a.published_version
    join propit_ops.media_variants v on v.media_version_id=mv.id and v.role='gallery' and v.public_url is not null
    where l.target_type='property' and l.target_id=record.id and a.mime_type like 'image/%';
    rated_basis:=record.area_measurement_type;
    rated_area:=case rated_basis when 'carpet' then record.carpet_area_sqft when 'built_up' then record.built_up_area_sqft
      when 'super_built_up' then record.super_built_up_area_sqft when 'saleable' then record.saleable_area_sqft
      when 'plot' then record.plot_area_sqft else null end;
    projection:=jsonb_build_object('id',public_id,'slug',public_id,'projectId',public_project->>'id','localityId',public_project->>'localityId',
      'floorPlanUrl',(select v.public_url from propit_ops.media_links l join propit_ops.media_assets a on a.id=l.asset_id and a.publication_status='published' and a.archived_at is null
        join propit_ops.media_versions mv on mv.asset_id=a.id and mv.version=a.published_version join propit_ops.media_variants v on v.media_version_id=mv.id and v.role='gallery'
        where l.target_type='property' and l.target_id=record.id and l.role='floor_plan' and a.category='floor_plan' and a.mime_type='application/pdf'
        order by l.display_order,l.created_at limit 1),
      'listingType',record.listing_type,'propertyType',record.property_type,'location',jsonb_build_object('lat',record.latitude,'lng',record.longitude),
      'title',record.title,'address',record.address,'description',record.description,'price',record.price,
      'pricePerSqft',case when rated_area>0 and record.listing_type='buy' then round(record.price/rated_area,2) else 0 end,
      'pricePerSqftBasis',rated_basis,'areaMeasurementType',record.area_measurement_type,
      'rentMonthly',case when record.listing_type='rent' then record.price end,'deposit',null,'maintenanceMonthly',0,
      'carpetAreaSqft',coalesce(record.carpet_area_sqft,0),'builtupAreaSqft',coalesce(record.built_up_area_sqft,0),
      'superBuiltupAreaSqft',record.super_built_up_area_sqft,'saleableAreaSqft',record.saleable_area_sqft,
      'plotAreaSqft',record.plot_area_sqft,'balconyAreaSqft',record.balcony_area_sqft,'terraceAreaSqft',record.terrace_area_sqft,
      'bedrooms',record.bedrooms,'bathrooms',record.bathrooms,'balconies',0,'parking',0,'floor',coalesce(unit_floor,0),
      'totalFloors',coalesce((public_project->>'floors')::integer,0),'facing','','furnishing','unfurnished','ageYears',0,'possession',record.possession,
      'availabilityDate',record.available_on::text,'amenities',to_jsonb(record.amenities),'images',approved_images,'isVerified',false,'reraNumber',null,
      'dataQuality','listed','viewCount',0,'createdAt',to_char(record.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
    if exists(select 1 from jsonb_array_elements(listings) p where p->>'slug'=public_id) then raise unique_violation; end if;
    listings:=listings||jsonb_build_array(projection);
  end if;
  insert into public.catalog_snapshots(city_slug,payload,source_name,approved_by) values('hyderabad',jsonb_set(snapshot,'{properties}',listings),'PropIT staff publication with approved media',actor) returning id into next_id;
  perform public.publish_catalog(next_id);
end;
$$;

revoke all on function propit_ops.admin_property_write_with_areas(text,uuid,integer,jsonb),
  propit_ops.admin_inventory_write_with_areas(uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function propit_ops.admin_property_write_with_areas(text,uuid,integer,jsonb),
  propit_ops.admin_inventory_write_with_areas(uuid,text,jsonb) to authenticated;

alter table propit_ops.organization_members drop constraint organization_members_role_check;
alter table propit_ops.organization_members add constraint organization_members_role_check check
  (role in ('organization_owner','organization_administrator','project_manager','inventory_manager',
            'sales_manager','sales_representative','document_manager','marketing_manager','read_only_analyst',
            'representative'));

create function propit_ops.developer_role_permissions(member_role text) returns text[]
language sql immutable set search_path = '' as $$
  select case member_role
    when 'organization_owner' then array['organization.read','organization.update','organization.members.manage','projects.read','projects.submit','inventory.read','inventory.submit','pricing.submit','availability.submit','media.submit','documents.submit','enquiries.read','enquiries.respond','analytics.read']::text[]
    when 'organization_administrator' then array['organization.read','organization.update','organization.members.manage','projects.read','projects.submit','inventory.read','inventory.submit','pricing.submit','availability.submit','media.submit','documents.submit','enquiries.read','enquiries.respond','analytics.read']::text[]
    when 'project_manager' then array['organization.read','projects.read','projects.submit','inventory.read','inventory.submit','pricing.submit','availability.submit','media.submit','documents.submit','enquiries.read','analytics.read']::text[]
    when 'inventory_manager' then array['organization.read','projects.read','inventory.read','inventory.submit','pricing.submit','availability.submit','analytics.read']::text[]
    when 'sales_manager' then array['organization.read','projects.read','inventory.read','enquiries.read','enquiries.respond','analytics.read']::text[]
    when 'sales_representative' then array['organization.read','projects.read','inventory.read','enquiries.read','enquiries.respond']::text[]
    when 'document_manager' then array['organization.read','projects.read','documents.submit']::text[]
    when 'marketing_manager' then array['organization.read','projects.read','media.submit','documents.submit','analytics.read']::text[]
    when 'read_only_analyst' then array['organization.read','projects.read','inventory.read','analytics.read']::text[]
    when 'representative' then array['organization.read','projects.read']::text[]
    else array[]::text[] end;
$$;

create function propit_ops.developer_has_permission(org_id uuid, requested_permission text) returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and exists (
    select 1 from propit_ops.organization_members m
    join propit_ops.organizations o on o.id=m.organization_id
    join propit_ops.developers d on d.id=o.developer_id and d.status='approved'
    where m.organization_id=org_id and m.user_id=auth.uid() and m.suspended_at is null
      and requested_permission=any(propit_ops.developer_role_permissions(m.role))
  );
$$;

create table propit_ops.developer_applications (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  payload jsonb not null check(jsonb_typeof(payload)='object'), status text not null default 'draft'
    check(status in ('draft','submitted','under_review','changes_requested','approved','rejected','suspended')),
  revision integer not null default 1 check(revision>0), feedback text not null default '' check(length(feedback)<=2000),
  reviewed_by uuid references auth.users(id), reviewed_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create unique index developer_application_active_user on propit_ops.developer_applications(user_id)
  where status in ('draft','submitted','under_review','changes_requested');
create index developer_application_review_queue on propit_ops.developer_applications(status,created_at desc);
alter table propit_ops.developer_applications enable row level security;
revoke all on propit_ops.developer_applications from public,anon,authenticated,service_role;

create table propit_ops.developer_submissions (
  id uuid primary key default gen_random_uuid(), organization_id uuid not null references propit_ops.organizations(id),
  submission_type text not null check(submission_type in ('company_profile','project','project_revision','unit','inventory_revision','price_observation','availability_observation','property_draft','media','document','import')),
  target_id uuid, status text not null default 'draft' check(status in ('draft','submitted','under_review','changes_requested','approved','rejected','published','cancelled')),
  submitted_by uuid not null references auth.users(id), revision integer not null default 1 check(revision>0),
  current_checksum text, feedback text not null default '' check(length(feedback)<=2000), reviewer_id uuid references auth.users(id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), submitted_at timestamptz
);
create index developer_submissions_org on propit_ops.developer_submissions(organization_id,updated_at desc);
create index developer_submissions_review_queue on propit_ops.developer_submissions(status,created_at desc);
create table propit_ops.developer_submission_versions (
  submission_id uuid not null references propit_ops.developer_submissions(id), revision integer not null,
  payload jsonb not null check(jsonb_typeof(payload)='object'), checksum text not null,
  submitted_by uuid not null references auth.users(id), created_at timestamptz not null default now(),
  primary key(submission_id,revision)
);
create table propit_ops.developer_submission_events (
  id bigint generated always as identity primary key, submission_id uuid not null references propit_ops.developer_submissions(id),
  organization_id uuid not null references propit_ops.organizations(id), actor_id uuid not null references auth.users(id),
  action text not null check(action in ('created','submitted','review_started','changes_requested','approved','rejected','published','cancelled')),
  revision integer not null, details jsonb not null default '{}', created_at timestamptz not null default now()
);
create index developer_submission_events_recent on propit_ops.developer_submission_events(submission_id,id desc);
alter table propit_ops.developer_submissions enable row level security;
alter table propit_ops.developer_submission_versions enable row level security;
alter table propit_ops.developer_submission_events enable row level security;
revoke all on propit_ops.developer_submissions,propit_ops.developer_submission_versions,propit_ops.developer_submission_events from public,anon,authenticated,service_role;

create function propit_ops.developer_application_save(app_id uuid, expected_revision integer, fields jsonb, submit boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare actor uuid:=auth.uid(); app propit_ops.developer_applications;
begin
  if actor is null or jsonb_typeof(fields) is distinct from 'object' then raise insufficient_privilege; end if;
  if length(coalesce(fields->>'legalName','')) not between 2 and 240
    or length(coalesce(fields->>'brandName','')) not between 2 and 160
    or length(coalesce(fields->>'representativeName','')) not between 2 and 160
    or length(coalesce(fields->>'businessEmail','')) not between 5 and 254
    or length(coalesce(fields->>'designation','')) not between 2 and 120 then raise check_violation using message='Complete the company and authorized representative details.'; end if;
  if coalesce(fields->>'website','')<>'' and fields->>'website' !~ '^https://[^[:space:]]+$' then raise check_violation using message='Use a secure https website URL.'; end if;
  if jsonb_array_length(coalesce(fields->'operatingCities','[]'::jsonb))>30 then raise check_violation; end if;
  if app_id is null then
    insert into propit_ops.developer_applications(user_id,payload,status)
    values(actor,fields,case when submit then 'submitted' else 'draft' end) returning * into app;
  else
    select * into app from propit_ops.developer_applications where id=app_id and user_id=actor for update;
    if not found then raise insufficient_privilege; end if;
    if app.revision<>expected_revision or app.status not in ('draft','changes_requested') then raise sqlstate 'P0004' using message='Application revision changed or is not editable.'; end if;
    update propit_ops.developer_applications set payload=fields,status=case when submit then 'submitted' else 'draft' end,
      revision=revision+1,feedback='',updated_at=now() where id=app.id returning * into app;
  end if;
  return jsonb_build_object('id',app.id,'status',app.status,'revision',app.revision,'feedback',app.feedback,'updatedAt',app.updated_at);
end;
$$;

create function propit_ops.developer_application_read() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare actor uuid:=auth.uid(); app propit_ops.developer_applications;
begin
  if actor is null then raise insufficient_privilege; end if;
  select * into app from propit_ops.developer_applications where user_id=actor order by created_at desc limit 1;
  if not found then return null; end if;
  return jsonb_build_object('id',app.id,'payload',app.payload,'status',app.status,'revision',app.revision,'feedback',app.feedback,'updatedAt',app.updated_at);
end;
$$;

create function propit_ops.developer_application_review(app_id uuid, expected_revision integer, decision text, note text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare reviewer uuid:=propit_ops.require_permission('catalog.review'); app propit_ops.developer_applications; new_developer_id uuid; organization_id uuid; payload jsonb;
begin
  if decision not in ('under_review','changes_requested','rejected','approved','suspended') or length(coalesce(note,''))<4 then raise invalid_parameter_value; end if;
  select * into app from propit_ops.developer_applications where id=app_id for update;
  if not found or app.revision<>expected_revision or app.status not in ('submitted','under_review','changes_requested') then raise sqlstate 'P0004' using message='Application changed or cannot be reviewed.'; end if;
  if reviewer=app.user_id then raise insufficient_privilege using message='An applicant cannot review their own application.'; end if;
  payload:=app.payload;
  if decision='approved' then
    insert into propit_ops.developers(name,legal_name,website,description,status,updated_by)
      values(btrim(payload->>'brandName'),btrim(payload->>'legalName'),nullif(btrim(payload->>'website'),''),coalesce(payload->>'description',''),'approved',reviewer)
      returning id into new_developer_id;
    select o.id into strict organization_id from propit_ops.organizations o where o.developer_id=new_developer_id;
    insert into propit_ops.organization_members(organization_id,user_id,role) values(organization_id,app.user_id,'organization_owner');
    insert into propit_ops.catalog_events(actor_id,developer_id,action,details) values(reviewer,new_developer_id,'approve',jsonb_build_object('applicationId',app.id,'revision',app.revision));
  end if;
  update propit_ops.developer_applications set status=decision,feedback=note,reviewed_by=reviewer,reviewed_at=now(),updated_at=now()
    where id=app.id returning * into app;
  return jsonb_build_object('id',app.id,'status',app.status,'revision',app.revision,'developerId',new_developer_id,'organizationId',organization_id,'feedback',app.feedback);
end;
$$;

create function propit_ops.admin_developer_application_read(status_filter text, page_offset integer) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform propit_ops.require_permission('catalog.review');
  if page_offset not between 0 and 100000 or status_filter not in ('all','submitted','under_review','changes_requested','approved','rejected','suspended') then raise invalid_parameter_value; end if;
  return jsonb_build_object('applications',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'applicantId',a.user_id,
    'status',a.status,'revision',a.revision,'payload',a.payload,'feedback',a.feedback,'createdAt',a.created_at,'updatedAt',a.updated_at) order by a.created_at)
    from (select * from propit_ops.developer_applications where status<>'draft' and (status_filter='all' or status=status_filter)
      order by created_at limit 51 offset page_offset) a),'[]'));
end;
$$;

create function propit_ops.developer_submission_write(org_id uuid, submission_id uuid, expected_revision integer, kind text, payload jsonb, operation text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare actor uuid:=auth.uid(); item propit_ops.developer_submissions; next_revision integer; digest text;
begin
  if actor is null or not propit_ops.developer_has_permission(org_id,case when kind='company_profile' then 'organization.update' when kind in ('project','project_revision') then 'projects.submit' when kind in ('price_observation') then 'pricing.submit' when kind in ('availability_observation') then 'availability.submit' when kind in ('media') then 'media.submit' when kind in ('document') then 'documents.submit' when kind in ('import') then 'inventory.submit' else 'inventory.submit' end)
    or jsonb_typeof(payload) is distinct from 'object' or operation not in ('save','submit','cancel') then raise insufficient_privilege; end if;
  if kind not in ('company_profile','project','project_revision','unit','inventory_revision','price_observation','availability_observation','property_draft','media','document','import') then raise invalid_parameter_value; end if;
  if submission_id is null then
    if operation='cancel' then raise invalid_parameter_value; end if;
    insert into propit_ops.developer_submissions(organization_id,submission_type,submitted_by,status)
      values(org_id,kind,actor,'draft') returning * into item;
    insert into propit_ops.developer_submission_events(submission_id,organization_id,actor_id,action,revision)
      values(item.id,org_id,actor,'created',item.revision);
  else
    select * into item from propit_ops.developer_submissions where id=submission_id and organization_id=org_id for update;
    if not found or item.revision<>expected_revision then raise insufficient_privilege; end if;
    if operation='cancel' then
      if item.status not in ('draft','submitted','changes_requested') then raise sqlstate 'P0004'; end if;
      update propit_ops.developer_submissions set status='cancelled',revision=revision+1,updated_at=now() where id=item.id returning * into item;
      insert into propit_ops.developer_submission_events(submission_id,organization_id,actor_id,action,revision) values(item.id,org_id,actor,'cancelled',item.revision);
      return jsonb_build_object('id',item.id,'status',item.status,'revision',item.revision);
    end if;
    if item.status not in ('draft','changes_requested') then raise sqlstate 'P0004' using message='Only drafts and requested corrections can be changed.'; end if;
  end if;
  next_revision:=item.revision+case when submission_id is null then 0 else 1 end;
  digest:=md5(payload::text);
  insert into propit_ops.developer_submission_versions(submission_id,revision,payload,checksum,submitted_by)
    values(item.id,next_revision,payload,digest,actor);
  update propit_ops.developer_submissions set revision=next_revision,current_checksum=digest,
    status=case when operation='submit' then 'submitted' else 'draft' end,
    submitted_at=case when operation='submit' then now() else submitted_at end,feedback='',updated_at=now()
    where id=item.id returning * into item;
  insert into propit_ops.developer_submission_events(submission_id,organization_id,actor_id,action,revision,details)
    values(item.id,org_id,actor,case when operation='submit' then 'submitted' else 'created' end,item.revision,jsonb_build_object('checksum',digest));
  return jsonb_build_object('id',item.id,'status',item.status,'revision',item.revision,'checksum',item.current_checksum);
end;
$$;

create function propit_ops.developer_submission_read(org_id uuid, page_offset integer) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if page_offset not between 0 and 100000 or not propit_ops.developer_has_permission(org_id,'organization.read') then raise insufficient_privilege; end if;
  return jsonb_build_object('organizationId',org_id,'submissions',coalesce((select jsonb_agg(jsonb_build_object(
    'id',s.id,'type',s.submission_type,'status',s.status,'revision',s.revision,'submittedBy',s.submitted_by,
    'feedback',s.feedback,'updatedAt',s.updated_at,'payload',v.payload,'events',coalesce(e.events,'[]'::jsonb)) order by s.updated_at desc)
    from (select * from propit_ops.developer_submissions where organization_id=org_id order by updated_at desc limit 51 offset page_offset) s
    left join propit_ops.developer_submission_versions v on v.submission_id=s.id and v.revision=s.revision
    left join lateral (select jsonb_agg(jsonb_build_object('action',x.action,'revision',x.revision,'details',x.details,'createdAt',x.created_at) order by x.id desc) events
      from (select * from propit_ops.developer_submission_events where submission_id=s.id order by id desc limit 20) x) e on true
    ),'[]'));
end;
$$;

create function propit_ops.developer_dashboard(org_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare developer_key uuid; result jsonb;
begin
  if not propit_ops.developer_has_permission(org_id,'organization.read') then raise insufficient_privilege; end if;
  select o.developer_id into strict developer_key from propit_ops.organizations o where o.id=org_id;
  select jsonb_build_object(
    'organizationId',org_id,'developerId',developer_key,'developerName',d.name,
    'projects',jsonb_build_object('total',count(distinct p.id),'approved',count(distinct p.id) filter(where p.status='approved'),
      'draft',count(distinct p.id) filter(where p.status='draft'),'underReview',count(distinct p.id) filter(where p.status in ('submitted','changes_requested'))),
    'units',jsonb_build_object('total',count(distinct u.id),'available',count(distinct u.id) filter(where current.availability='available' and not coalesce(current.stale,false)),
      'reserved',count(distinct u.id) filter(where current.availability='reserved'),'sold',count(distinct u.id) filter(where current.availability='sold'),
      'unconfirmed',count(distinct u.id) filter(where current.availability is null or current.availability='unconfirmed' or current.stale),
      'stale',count(distinct u.id) filter(where current.stale)),
    'pendingSubmissions',(select count(*) from propit_ops.developer_submissions s where s.organization_id=org_id and s.status in ('submitted','under_review','changes_requested')),
    'recentActivity',coalesce((select jsonb_agg(jsonb_build_object('type',s.submission_type,'status',s.status,'updatedAt',s.updated_at) order by s.updated_at desc)
      from (select submission_type,status,updated_at from propit_ops.developer_submissions where organization_id=org_id order by updated_at desc limit 8) s),'[]'),
    'customerEnquiriesAvailable',false,'analyticsAvailable',false)
  into result from propit_ops.developers d
  left join propit_ops.projects p on p.developer_id=d.id
  left join propit_ops.project_units u on u.project_id=p.id
  left join lateral (select o.availability,(o.observed_on < (now() at time zone 'Asia/Kolkata')::date-30) stale
    from propit_ops.unit_observations o where o.unit_id=u.id order by o.observed_on desc,o.id desc limit 1) current on true
  where d.id=developer_key group by d.id,d.name;
  return result;
end;
$$;

create function propit_ops.admin_developer_submission_read(status_filter text, page_offset integer) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform propit_ops.require_permission('catalog.review');
  if page_offset not between 0 and 100000 or status_filter not in ('all','submitted','under_review','changes_requested','approved','rejected') then raise invalid_parameter_value; end if;
  return jsonb_build_object('submissions',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'organizationId',s.organization_id,'developerName',d.name,
    'projectId',s.target_id,'type',s.submission_type,'status',s.status,'revision',s.revision,'submittedBy',s.submitted_by,'feedback',s.feedback,
    'payload',v.payload,'checksum',v.checksum,'createdAt',s.created_at,'updatedAt',s.updated_at) order by s.created_at desc)
    from (select * from propit_ops.developer_submissions where status<>'draft' and (status_filter='all' or status=status_filter)
      order by created_at desc limit 51 offset page_offset) s
    join propit_ops.organizations o on o.id=s.organization_id join propit_ops.developers d on d.id=o.developer_id
    join propit_ops.developer_submission_versions v on v.submission_id=s.id and v.revision=s.revision
    ),'[]'));
end;
$$;

create function propit_ops.admin_developer_submission_review(submission_id uuid, expected_revision integer, decision text, note text, expected_checksum text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare reviewer uuid:=propit_ops.require_permission('catalog.review'); item propit_ops.developer_submissions; digest text;
begin
  if decision not in ('under_review','changes_requested','approved','rejected') or length(coalesce(note,''))<4 then raise invalid_parameter_value; end if;
  select * into item from propit_ops.developer_submissions where id=submission_id for update;
  if not found or item.revision<>expected_revision or item.status not in ('submitted','under_review','changes_requested','approved') then raise sqlstate 'P0004'; end if;
  if reviewer=item.submitted_by then raise insufficient_privilege using message='A submitter cannot review their own submission.'; end if;
  select checksum into strict digest from propit_ops.developer_submission_versions where developer_submission_versions.submission_id=item.id and revision=item.revision;
  if digest<>expected_checksum or digest<>item.current_checksum then raise sqlstate 'P0004' using message='Submission payload changed after review.'; end if;
  if exists(select 1 from propit_ops.developer_submission_versions where developer_submission_versions.submission_id=item.id and revision=item.revision and checksum<>md5(payload::text)) then raise sqlstate 'P0004'; end if;
  update propit_ops.developer_submissions set status=decision,feedback=note,reviewer_id=reviewer,revision=revision+1,updated_at=now() where id=item.id returning * into item;
  -- Carry the reviewed payload to a revision-bound version so the immutable approval stays verifiable.
  insert into propit_ops.developer_submission_versions(submission_id,revision,payload,checksum,submitted_by)
    select item.id,item.revision,payload,checksum,submitted_by from propit_ops.developer_submission_versions
    where developer_submission_versions.submission_id=item.id and revision=item.revision-1;
  insert into propit_ops.developer_submission_events(submission_id,organization_id,actor_id,action,revision,details)
    values(item.id,item.organization_id,reviewer,decision,item.revision,jsonb_build_object('note',note,'checksum',digest));
  return jsonb_build_object('id',item.id,'status',item.status,'revision',item.revision);
end;
$$;

-- Public entry points have invoker security; private tables remain inaccessible.
create function public.developer_application_save(app_id uuid, expected_revision integer, fields jsonb, submit boolean)
returns jsonb language sql security invoker set search_path = '' as $$ select propit_ops.developer_application_save(app_id,expected_revision,fields,submit); $$;
create function public.developer_application_read() returns jsonb language sql stable security invoker set search_path = '' as $$ select propit_ops.developer_application_read(); $$;
create function public.admin_developer_application_review(app_id uuid, expected_revision integer, decision text, note text)
returns jsonb language sql security invoker set search_path = '' as $$ select propit_ops.developer_application_review(app_id,expected_revision,decision,note); $$;
create function public.admin_developer_application_read(status_filter text, page_offset integer) returns jsonb language sql stable security invoker set search_path = '' as $$ select propit_ops.admin_developer_application_read(status_filter,page_offset); $$;
create function public.developer_submission_write(org_id uuid, submission_id uuid, expected_revision integer, kind text, payload jsonb, operation text)
returns jsonb language sql security invoker set search_path = '' as $$ select propit_ops.developer_submission_write(org_id,submission_id,expected_revision,kind,payload,operation); $$;
create function public.developer_submission_read(org_id uuid, page_offset integer) returns jsonb language sql stable security invoker set search_path = '' as $$ select propit_ops.developer_submission_read(org_id,page_offset); $$;
create function public.developer_dashboard(org_id uuid) returns jsonb language sql stable security invoker set search_path = '' as $$ select propit_ops.developer_dashboard(org_id); $$;
create function public.admin_developer_submission_read(status_filter text, page_offset integer) returns jsonb language sql stable security invoker set search_path = '' as $$ select propit_ops.admin_developer_submission_read(status_filter,page_offset); $$;
create function public.admin_developer_submission_review(submission_id uuid, expected_revision integer, decision text, note text, expected_checksum text)
returns jsonb language sql security invoker set search_path = '' as $$ select propit_ops.admin_developer_submission_review(submission_id,expected_revision,decision,note,expected_checksum); $$;
revoke all on function propit_ops.developer_role_permissions(text),propit_ops.developer_has_permission(uuid,text),
  propit_ops.developer_application_save(uuid,integer,jsonb,boolean),propit_ops.developer_application_read(),
  propit_ops.developer_application_review(uuid,integer,text,text),propit_ops.developer_submission_write(uuid,uuid,integer,text,jsonb,text),
  propit_ops.admin_developer_application_read(text,integer),
  propit_ops.developer_submission_read(uuid,integer),propit_ops.admin_developer_submission_read(text,integer),
  propit_ops.developer_dashboard(uuid),
  propit_ops.admin_developer_submission_review(uuid,integer,text,text,text),
  public.developer_application_save(uuid,integer,jsonb,boolean),public.developer_application_read(),
  public.admin_developer_application_review(uuid,integer,text,text),public.developer_submission_write(uuid,uuid,integer,text,jsonb,text),
  public.admin_developer_application_read(text,integer),
  public.developer_submission_read(uuid,integer),public.admin_developer_submission_read(text,integer),
  public.developer_dashboard(uuid),
  public.admin_developer_submission_review(uuid,integer,text,text,text)
  from public,anon,authenticated,service_role;
grant execute on function public.developer_application_save(uuid,integer,jsonb,boolean),public.developer_application_read(),
  public.developer_submission_write(uuid,uuid,integer,text,jsonb,text),public.developer_submission_read(uuid,integer),
  public.developer_dashboard(uuid) to authenticated;
grant execute on function public.admin_developer_application_review(uuid,integer,text,text),
  public.admin_developer_application_read(text,integer),public.admin_developer_submission_read(text,integer),
  public.admin_developer_submission_review(uuid,integer,text,text,text) to authenticated;
grant execute on function propit_ops.developer_application_save(uuid,integer,jsonb,boolean),propit_ops.developer_application_read(),
  propit_ops.developer_application_review(uuid,integer,text,text),propit_ops.admin_developer_application_read(text,integer),
  propit_ops.developer_submission_write(uuid,uuid,integer,text,jsonb,text),propit_ops.developer_submission_read(uuid,integer),
  propit_ops.developer_dashboard(uuid),propit_ops.admin_developer_submission_read(text,integer),
  propit_ops.admin_developer_submission_review(uuid,integer,text,text,text) to authenticated;

commit;
