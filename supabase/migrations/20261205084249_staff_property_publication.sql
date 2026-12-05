begin;

alter table propit_ops.role_permissions drop constraint role_permissions_permission_check;
alter table propit_ops.role_permissions add check
  (permission in ('listings.read', 'listings.review', 'sources.read', 'audit.read',
                  'catalog.read', 'catalog.write', 'catalog.review', 'catalog.publish'));
insert into propit_ops.role_permissions (role,permission) values
  ('operations_administrator','catalog.publish'),
  ('super_administrator','catalog.publish');

create table propit_ops.properties (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references propit_ops.projects(id),
  unit_id uuid references propit_ops.project_units(id),
  title text not null check (length(title) between 3 and 160),
  address text not null check (length(address) between 3 and 240),
  latitude numeric not null check (latitude between -90 and 90),
  longitude numeric not null check (longitude between -180 and 180),
  price numeric not null check (price between 1 and 100000000000),
  area numeric not null check (area between 1 and 1000000),
  bedrooms integer not null check (bedrooms between 0 and 100),
  bathrooms integer not null check (bathrooms between 0 and 100),
  listing_type text not null check (listing_type in ('buy','rent')),
  property_type text not null check (property_type in ('apartment','villa','plot','independent_house','penthouse','farmhouse','commercial')),
  possession text not null check (possession in ('ready','within_6_months','within_1_year','under_construction')),
  available_on date not null check (available_on between '1900-01-01' and '2200-12-31'),
  image_url text not null check (length(image_url) <= 2000 and image_url ~ '^https://[A-Za-z0-9.-]+/[^[:space:]]+'),
  description text not null check (length(description) <= 4000),
  amenities text[] not null check (cardinality(amenities) <= 25),
  source_reference text not null check (length(source_reference) between 2 and 500),
  revision integer not null default 1,
  status text not null default 'draft' check (status in ('draft','submitted','under_review','approved','published','changes_requested','rejected','archived')),
  submitted_by uuid,
  published_revision integer,
  created_at timestamptz not null default now()
);
create index properties_project on propit_ops.properties(project_id);
create index properties_unit on propit_ops.properties(unit_id) where unit_id is not null;
create table propit_ops.property_events (
  id bigint generated always as identity primary key,
  property_id uuid not null references propit_ops.properties(id),
  actor_id uuid not null,
  action text not null,
  revision integer not null,
  previous_status text,
  status text not null,
  created_at timestamptz not null default now()
);
create index property_events_record on propit_ops.property_events(property_id,id desc);
alter table propit_ops.properties enable row level security;
alter table propit_ops.property_events enable row level security;
revoke all on propit_ops.properties,propit_ops.property_events from public,anon,authenticated,service_role;

create function propit_ops.property_workspace(record_id uuid, page_offset integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform propit_ops.require_permission('catalog.read');
  if page_offset is null or page_offset not between 0 and 100000 then raise invalid_parameter_value; end if;
  return jsonb_build_object(
    'records', coalesce((select jsonb_agg(p order by p.created_at desc,p.id) from (
      select r.*, j.name as project_name, d.name as developer_name
      from propit_ops.properties r join propit_ops.projects j on j.id=r.project_id
      join propit_ops.developers d on d.id=j.developer_id
      where record_id is null or r.id=record_id order by r.created_at desc,r.id limit 26 offset page_offset
    ) p),'[]'),
    'history',coalesce((select jsonb_agg(e order by e.id desc) from (
      select id,action,revision,status,created_at from propit_ops.property_events
      where property_id=record_id order by id desc limit 25
    ) e),'[]'));
end;
$$;

create function propit_ops.property_options(selected_project uuid, page_offset integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform propit_ops.require_permission('catalog.read');
  if page_offset is null or page_offset not between 0 and 100000 then raise invalid_parameter_value; end if;
  return jsonb_build_object(
    'projects',coalesce((select jsonb_agg(p order by p.name,p.id) from (
      select j.id,j.name,d.name as developer_name
      from propit_ops.projects j join propit_ops.developers d on d.id=j.developer_id
      where j.status='approved' and d.status='approved'
      order by j.name,j.id limit 26 offset page_offset
    ) p),'[]'),
    'units',coalesce((select jsonb_agg(u order by u.unit_number,u.id) from (
      select u.id,u.unit_number,t.name as tower,f.floor_number
      from propit_ops.project_units u left join propit_ops.project_floors f on f.id=u.floor_id
      left join propit_ops.project_towers t on t.id=f.tower_id
      where u.project_id=selected_project order by u.unit_number,u.id limit 26 offset page_offset
    ) u),'[]'));
end;
$$;

-- Only called from the permission-checked workflow. All publish paths share the publisher's lock.
create function propit_ops.replace_public_property(record propit_ops.properties, withdraw boolean, actor uuid)
returns void language plpgsql security invoker set search_path = '' as $$
declare
  snapshot jsonb;
  next_id uuid;
  public_project jsonb;
  projection jsonb;
  listings jsonb;
  public_id text := 'propit-' || record.id;
  unit_floor integer;
begin
  perform pg_advisory_xact_lock(hashtext('propit-catalog-publish'));
  select payload into strict snapshot from public.catalog_snapshots where city_slug='hyderabad' and published;
  if jsonb_typeof(snapshot->'properties') is distinct from 'array' then raise invalid_parameter_value; end if;
  select coalesce(jsonb_agg(p order by ordinal),'[]') into listings
    from jsonb_array_elements(snapshot->'properties') with ordinality as entries(p,ordinal)
    where p->>'id' is distinct from public_id;
  if withdraw and listings=snapshot->'properties' then return; end if;

  if not withdraw then
    -- Match the approved staff relationship to one existing canonical catalogue relationship.
    select p into strict public_project
    from propit_ops.projects j join propit_ops.developers d on d.id=j.developer_id
    cross join lateral jsonb_array_elements(snapshot->'projects') p
    cross join lateral jsonb_array_elements(snapshot->'developers') b
    where j.id=record.project_id and j.status='approved' and d.status='approved'
      and lower(p->>'name')=lower(j.name) and lower(b->>'name')=lower(d.name)
      and b->>'id'=p->>'developerId';
    if jsonb_array_length(listings) >= 20000 then raise check_violation; end if;
    select f.floor_number into unit_floor from propit_ops.project_units u
      join propit_ops.project_floors f on f.id=u.floor_id where u.id=record.unit_id;
    projection := jsonb_build_object(
      'id',public_id,'slug',public_id,'projectId',public_project->>'id','localityId',public_project->>'localityId',
      'listingType',record.listing_type,'propertyType',record.property_type,
      'location',jsonb_build_object('lat',record.latitude,'lng',record.longitude),
      'title',record.title,'address',record.address,'description',record.description,'price',record.price,
      'pricePerSqft',round(record.price/record.area,2),
      'rentMonthly',case when record.listing_type='rent' then record.price end,'deposit',null,'maintenanceMonthly',0,
      'carpetAreaSqft',record.area,'builtupAreaSqft',0,'bedrooms',record.bedrooms,'bathrooms',record.bathrooms,
      'balconies',0,'parking',0,'floor',coalesce(unit_floor,0),'totalFloors',coalesce((public_project->>'floors')::integer,0),
      'facing','','furnishing','unfurnished','ageYears',0,'possession',record.possession,
      'availabilityDate',record.available_on::text,'amenities',to_jsonb(record.amenities),
      'images',jsonb_build_array(jsonb_build_object('url',record.image_url,'roomTag','Property')),
      'isVerified',false,'reraNumber',null,'dataQuality','listed','viewCount',0,
      'createdAt',to_char(record.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
    if exists(select 1 from jsonb_array_elements(listings) p where p->>'slug'=public_id) then raise unique_violation; end if;
    listings := listings || jsonb_build_array(projection);
  end if;

  insert into public.catalog_snapshots(city_slug,payload,source_name,approved_by)
    values('hyderabad',jsonb_set(snapshot,'{properties}',listings),'PropIT staff publication',actor) returning id into next_id;
  perform public.publish_catalog(next_id);
end;
$$;

create function propit_ops.property_write(operation text, record_id uuid, expected_revision integer, fields jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid;
  entry propit_ops.properties;
  old_status text;
  next_status text;
  next_project uuid;
  next_unit uuid;
  saved uuid;
begin
  if operation is null or operation not in ('create','edit','submit','review','approve','request_changes','reject','publish','archive','restore') then
    raise invalid_parameter_value;
  end if;
  actor := propit_ops.require_permission(case when operation in ('create','edit','submit') then 'catalog.write'
    when operation='publish' then 'catalog.publish' else 'catalog.review' end);
  if operation='publish' then perform propit_ops.require_permission('catalog.review'); end if;
  if operation='create' then
    if record_id is not null or expected_revision is not null then raise invalid_parameter_value; end if;
  else
    select * into strict entry from propit_ops.properties where id=record_id for update;
    if entry.revision is distinct from expected_revision then raise sqlstate 'P0004'; end if;
    old_status := entry.status;
  end if;
  next_status := case
    when operation='create' or (operation='edit' and old_status in ('draft','changes_requested','published','approved')) then 'draft'
    when operation='submit' and old_status in ('draft','changes_requested') then 'submitted'
    when operation='review' and old_status='submitted' then 'under_review'
    when operation='approve' and old_status='under_review' then 'approved'
    when operation='request_changes' and old_status='under_review' then 'changes_requested'
    when operation='reject' and old_status='under_review' then 'rejected'
    when operation='publish' and old_status='approved' then 'published'
    when operation='archive' and old_status in ('draft','changes_requested','approved','published','rejected') then 'archived'
    when operation='restore' and old_status='archived' then 'draft'
  end;
  if next_status is null then raise sqlstate 'P0004'; end if;
  if operation in ('review','approve','request_changes','reject') and entry.submitted_by=actor then raise insufficient_privilege; end if;
  if operation='archive' and entry.published_revision is not null then perform propit_ops.require_permission('audit.read'); end if;
  if operation in ('create','edit','submit','approve','publish') then
    next_project := case when operation in ('create','edit') then (fields->>'projectId')::uuid else entry.project_id end;
    next_unit := case when operation in ('create','edit') then nullif(fields->>'unitId','')::uuid else entry.unit_id end;
    perform 1 from propit_ops.projects j join propit_ops.developers d on d.id=j.developer_id
      where j.id=next_project and j.status='approved' and d.status='approved' for share of j,d;
    if not found then raise foreign_key_violation; end if;
    if next_unit is not null and not exists(select 1 from propit_ops.project_units where id=next_unit and project_id=next_project) then
      raise foreign_key_violation;
    end if;
  end if;
  if operation in ('create','edit') then
    if jsonb_typeof(fields->'amenities') is distinct from 'array' or exists (
      select 1 from jsonb_array_elements(fields->'amenities') a where jsonb_typeof(a)<>'string' or length(a #>> '{}')>100
    ) then raise invalid_parameter_value; end if;
    if operation='create' then
      insert into propit_ops.properties(project_id,unit_id,title,address,latitude,longitude,price,area,bedrooms,bathrooms,
        listing_type,property_type,possession,available_on,image_url,description,amenities,source_reference)
      values (next_project,next_unit,btrim(fields->>'title'),btrim(fields->>'address'),(fields->>'latitude')::numeric,
        (fields->>'longitude')::numeric,(fields->>'price')::numeric,(fields->>'area')::numeric,(fields->>'bedrooms')::integer,
        (fields->>'bathrooms')::integer,fields->>'listingType',fields->>'propertyType',fields->>'possession',
        (fields->>'availableOn')::date,fields->>'imageUrl',fields->>'description',
        array(select jsonb_array_elements_text(fields->'amenities')),btrim(fields->>'sourceReference')) returning * into entry;
    else
      update propit_ops.properties set project_id=next_project,unit_id=next_unit,title=btrim(fields->>'title'),
        address=btrim(fields->>'address'),latitude=(fields->>'latitude')::numeric,longitude=(fields->>'longitude')::numeric,
        price=(fields->>'price')::numeric,area=(fields->>'area')::numeric,bedrooms=(fields->>'bedrooms')::integer,
        bathrooms=(fields->>'bathrooms')::integer,listing_type=fields->>'listingType',property_type=fields->>'propertyType',
        possession=fields->>'possession',available_on=(fields->>'availableOn')::date,image_url=fields->>'imageUrl',
        description=fields->>'description',amenities=array(select jsonb_array_elements_text(fields->'amenities')),
        source_reference=btrim(fields->>'sourceReference'), status='draft',revision=revision+1,submitted_by=null
        where id=record_id returning * into entry;
    end if;
  else
    if operation='publish' or (operation='archive' and entry.published_revision is not null) then
      perform propit_ops.replace_public_property(entry,operation='archive',actor);
    end if;
    update propit_ops.properties set status=next_status,revision=revision+1,
      submitted_by=case when operation='submit' then actor else submitted_by end,
      published_revision=case when operation='publish' then revision+1 when operation='archive' then null else published_revision end
      where id=record_id returning * into entry;
  end if;
  saved := entry.id;
  insert into propit_ops.property_events(property_id,actor_id,action,revision,previous_status,status)
    values(saved,actor,operation,entry.revision,old_status,entry.status);
  return saved;
end;
$$;

create function public.admin_property_workspace(record_id uuid,page_offset integer) returns jsonb
language sql stable security invoker set search_path='' as $$ select propit_ops.property_workspace(record_id,page_offset); $$;
create function public.admin_property_options(selected_project uuid,page_offset integer) returns jsonb
language sql stable security invoker set search_path='' as $$ select propit_ops.property_options(selected_project,page_offset); $$;
create function public.admin_property_write(operation text,record_id uuid,expected_revision integer,fields jsonb) returns uuid
language sql security invoker set search_path='' as $$ select propit_ops.property_write(operation,record_id,expected_revision,fields); $$;
revoke all on function propit_ops.replace_public_property(propit_ops.properties,boolean,uuid),
  propit_ops.property_workspace(uuid,integer),propit_ops.property_options(uuid,integer),propit_ops.property_write(text,uuid,integer,jsonb),
  public.admin_property_workspace(uuid,integer),public.admin_property_options(uuid,integer),public.admin_property_write(text,uuid,integer,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function propit_ops.property_workspace(uuid,integer),propit_ops.property_options(uuid,integer),propit_ops.property_write(text,uuid,integer,jsonb),
  public.admin_property_workspace(uuid,integer),public.admin_property_options(uuid,integer),public.admin_property_write(text,uuid,integer,jsonb)
  to authenticated;
commit;
