begin;

alter table propit_ops.projects add column public_details jsonb not null default '{}';
alter table propit_ops.projects drop constraint projects_status_check;
alter table propit_ops.projects add check (status in ('draft','submitted','under_review','approved','changes_requested','rejected','archived'));
alter table propit_ops.catalog_events drop constraint catalog_events_action_check;
alter table propit_ops.catalog_events add check (action in (
  'create','edit','submit','review','approve','request_changes','reject','archive','restore','publish','withdraw','publication_failed'
));

create table propit_ops.public_developer_identities (
  developer_id uuid primary key references propit_ops.developers(id),
  public_id text unique not null
);
create table propit_ops.project_publications (
  project_id uuid primary key references propit_ops.projects(id),
  developer_id uuid not null references propit_ops.developers(id),
  public_id text unique not null,
  slug text unique not null,
  published_revision integer,
  snapshot_id uuid references public.catalog_snapshots(id),
  withdrawn_at timestamptz
);
create table propit_ops.project_publication_events (
  id bigint generated always as identity primary key,
  project_id uuid not null references propit_ops.projects(id),
  action text not null check(action in ('published','withdrawn')),
  actor_id uuid not null references auth.users(id),
  revision integer not null,
  previous_revision integer,
  snapshot_id uuid not null references public.catalog_snapshots(id),
  previous_snapshot_id uuid references public.catalog_snapshots(id),
  occurred_at timestamptz not null default now()
);
create index project_publication_events_history on propit_ops.project_publication_events(project_id,id desc);
alter table propit_ops.public_developer_identities enable row level security;
alter table propit_ops.project_publications enable row level security;
alter table propit_ops.project_publication_events enable row level security;
revoke all on propit_ops.public_developer_identities,propit_ops.project_publications,propit_ops.project_publication_events
  from public,anon,authenticated,service_role;

-- Preserve identities for existing, unambiguous catalogue matches before working names can change.
with candidates as (
  select d.id,draft->>'id' as public_id,
    count(*) over(partition by d.id) as developer_matches,
    count(*) over(partition by draft->>'id') as public_matches
  from public.catalog_snapshots s
  cross join lateral jsonb_array_elements(s.payload->'developers') draft
  join propit_ops.developers d on lower(d.name)=lower(draft->>'name')
  where s.city_slug='hyderabad' and s.published and draft->>'id' is not null
)
insert into propit_ops.public_developer_identities(developer_id,public_id)
select id,public_id from candidates where developer_matches=1 and public_matches=1;

with candidates as (
  select p.id,p.developer_id,draft->>'id' as public_id,draft->>'slug' as slug,s.id as snapshot_id,
    count(*) over(partition by p.id) as project_matches,
    count(*) over(partition by draft->>'id') as public_matches,
    count(*) over(partition by draft->>'slug') as slug_matches
  from public.catalog_snapshots s
  cross join lateral jsonb_array_elements(s.payload->'projects') draft
  join propit_ops.public_developer_identities d on d.public_id=draft->>'developerId'
  join propit_ops.projects p on p.developer_id=d.developer_id and lower(p.name)=lower(draft->>'name')
  where s.city_slug='hyderabad' and s.published and draft->>'id' is not null and draft->>'slug' is not null
)
insert into propit_ops.project_publications(project_id,developer_id,public_id,slug,snapshot_id)
select id,developer_id,public_id,slug,snapshot_id from candidates
where project_matches=1 and public_matches=1 and slug_matches=1;

create function propit_ops.guard_project_snapshot_activation()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.published and exists (
    select 1 from propit_ops.project_publications m
    join propit_ops.projects p on p.id=m.project_id
    join propit_ops.developers d on d.id=m.developer_id
    where (m.withdrawn_at is not null or p.status='archived' or d.status<>'approved')
      and (exists(select 1 from jsonb_array_elements(new.payload->'projects') item where item->>'id'=m.public_id)
        or exists(select 1 from jsonb_array_elements(new.payload->'properties') item where item->>'projectId'=m.public_id))
  ) then
    raise check_violation using message='A withdrawn project must be republished from its approved revision';
  end if;
  return new;
end;
$$;
create trigger guard_project_snapshot_activation before insert or update of published,payload on public.catalog_snapshots
for each row execute function propit_ops.guard_project_snapshot_activation();
revoke all on function propit_ops.guard_project_snapshot_activation() from public,anon,authenticated,service_role;

create function propit_ops.validate_project_public_details(fields jsonb)
returns jsonb language plpgsql immutable set search_path='' as $$
declare
  phase_list jsonb:=coalesce(fields->'phases','[]');
  tower_list jsonb:=coalesce(fields->'towers','[]');
  configuration_list jsonb:=coalesce(fields->'configurations','[]');
  amenity_list jsonb:=coalesce(fields->'amenities','[]');
  status_key text:=coalesce(nullif(fields->>'constructionStatus',''),'unknown');
  address_text text:=nullif(btrim(fields->>'address'),'');
  source_text text:=nullif(btrim(fields->>'sourceReference'),'');
  lat numeric:=nullif(fields->>'lat','')::numeric;
  lng numeric:=nullif(fields->>'lng','')::numeric;
  possession date:=nullif(fields->>'possessionDate','')::date;
  recorded date:=nullif(fields->>'observedOn','')::date;
  range_key text;
  value_list jsonb;
  result jsonb;
begin
  if jsonb_typeof(fields) is distinct from 'object' or length(address_text)>240 or length(source_text)>500
    or status_key not in ('new_launch','under_construction','ready','upcoming','unknown')
    or (lat is null)<>(lng is null) or lat not between -90 and 90 or lng not between -180 and 180
    or possession not between date '1900-01-01' and date '2200-12-31'
    or recorded not between date '1900-01-01' and date '2200-12-31'
    then raise invalid_parameter_value using message='Invalid public project information'; end if;
  foreach value_list in array array[phase_list,tower_list,configuration_list,amenity_list] loop
    if jsonb_typeof(value_list)<>'array' or jsonb_array_length(value_list)>60 or exists (
      select 1 from jsonb_array_elements(value_list) v where jsonb_typeof(v)<>'string' or length(btrim(v#>>'{}')) not between 1 and 100
    ) then raise invalid_parameter_value; end if;
  end loop;
  result:=jsonb_strip_nulls(jsonb_build_object('address',address_text,'sourceReference',source_text,'lat',lat,'lng',lng,
    'constructionStatus',status_key,'possessionDate',possession,'observedOn',recorded,'phases',phase_list,
    'towers',tower_list,'configurations',configuration_list,'amenities',amenity_list));
  foreach range_key in array array['carpetRange','builtUpRange','saleableRange'] loop
    value_list:=fields->range_key;
    if value_list is null or value_list='null' then continue; end if;
    if jsonb_typeof(value_list)<>'array' or jsonb_array_length(value_list)<>2
      or jsonb_typeof(value_list->0)<>'number' or jsonb_typeof(value_list->1)<>'number'
      or (value_list->>0)::numeric not between 0.01 and 1000000
      or (value_list->>1)::numeric not between (value_list->>0)::numeric and 1000000
      then raise invalid_parameter_value; end if;
    result:=result||jsonb_build_object(range_key,value_list);
  end loop;
  return result;
end;
$$;

create function propit_ops.public_developer_identity(snapshot jsonb, developer_key uuid, developer_name text)
returns jsonb language plpgsql stable set search_path='' as $$
declare value jsonb; mapped text;
begin
  select public_id into mapped from propit_ops.public_developer_identities where developer_id=developer_key;
  if mapped is not null then
    select d into value from jsonb_array_elements(snapshot->'developers') d where d->>'id'=mapped;
    return value;
  end if;
  select d into value from jsonb_array_elements(snapshot->'developers') d
    where lower(d->>'name')=lower(developer_name)
      and not exists(select 1 from propit_ops.public_developer_identities m where m.public_id=d->>'id')
    limit 2;
  if (select count(*) from jsonb_array_elements(snapshot->'developers') d where lower(d->>'name')=lower(developer_name))>1 then
    raise sqlstate 'P0004' using message='Public developer identity is ambiguous';
  end if;
  return value;
end;
$$;

create function propit_ops.public_project_identity(snapshot jsonb, project_key uuid)
returns jsonb language plpgsql stable set search_path='' as $$
declare
  entry propit_ops.projects;
  developer_name text;
  mapping propit_ops.project_publications;
  brand jsonb;
  result jsonb;
begin
  select * into entry from propit_ops.projects where id=project_key;
  if not found then return null; end if;
  select * into mapping from propit_ops.project_publications where project_id=project_key;
  if found then
    select p into result from jsonb_array_elements(snapshot->'projects') p where p->>'id'=mapping.public_id;
  else
    select name into developer_name from propit_ops.developers where id=entry.developer_id;
    brand:=propit_ops.public_developer_identity(snapshot,entry.developer_id,developer_name);
    begin
      select p into strict result from jsonb_array_elements(snapshot->'projects') p
        where lower(p->>'name')=lower(entry.name) and p->>'developerId'=brand->>'id'
          and not exists(select 1 from propit_ops.project_publications m where m.public_id=p->>'id');
    exception when no_data_found then return null;
    end;
  end if;
  return result;
end;
$$;

create function propit_ops.public_project_media(project_key uuid, org_id uuid)
returns table(url text, role text, category text, mime_type text, display_position integer, created_at timestamptz)
language sql stable set search_path='' as $$
  select v.public_url,l.role,a.category,v.mime_type,l.display_order,l.created_at
  from propit_ops.media_links l join propit_ops.media_assets a on a.id=l.asset_id
  join propit_ops.media_versions mv on mv.asset_id=a.id and mv.version=a.published_version
  join propit_ops.media_variants v on v.media_version_id=mv.id and v.role='gallery'
  where l.target_type='project' and l.target_id=project_key and a.organization_id=org_id
    and a.archived_at is null and a.publication_status='published' and a.processing_status='ready'
    and v.bucket_id='propit-public-media' and v.public_path is not null
    and v.public_url ~ '^https://[^/?#]+/storage/v1/object/public/propit-public-media/[^?#]+$'
    and exists(select 1 from propit_ops.media_reviews r where r.asset_id=a.id and r.version=mv.version and r.decision='approved')
    and a.category not in ('verification_document','business_document','supporting_document')
  order by l.display_order,l.created_at,l.id limit 100;
$$;

create function propit_ops.project_publication_plan(project_key uuid, snapshot jsonb)
returns jsonb language plpgsql stable set search_path='' as $$
declare
  entry propit_ops.projects;
  developer propit_ops.developers;
  mapping propit_ops.project_publications;
  org_id uuid;
  details jsonb;
  previous jsonb;
  old_brand jsonb;
  brand jsonb;
  scene jsonb;
  locality_record jsonb;
  public_id text;
  slug text;
  warnings text[]:='{}';
  photos jsonb;
  media_count integer;
  listing_count integer;
  price_min numeric;
  price_max numeric;
begin
  select * into strict entry from propit_ops.projects where id=project_key;
  select * into strict developer from propit_ops.developers where id=entry.developer_id;
  select id into org_id from propit_ops.organizations where developer_id=developer.id;
  select * into mapping from propit_ops.project_publications where project_id=project_key;
  details:=entry.public_details;
  if entry.status<>'approved' then warnings:=array_append(warnings,'The working revision needs staff approval.'); end if;
  if developer.status<>'approved' or org_id is null then warnings:=array_append(warnings,'The developer organization is ineligible.'); end if;
  if snapshot is null then warnings:=array_append(warnings,'An active Hyderabad catalogue is required.'); end if;
  if entry.description='' then warnings:=array_append(warnings,'A public project description is required.'); end if;
  if coalesce(length(details->>'address'),0)<3 then warnings:=array_append(warnings,'A public project address is required.'); end if;
  if coalesce(length(details->>'sourceReference'),0)<3 then warnings:=array_append(warnings,'An internal source reference is required.'); end if;
  if details->>'lat' is null or details->>'lng' is null then warnings:=array_append(warnings,'Confirmed coordinates are required.'); end if;
  if (details->>'observedOn')::date>(now() at time zone 'Asia/Kolkata')::date then
    warnings:=array_append(warnings,'The source observation date is in the future.');
  end if;
  begin
    select l into strict locality_record from jsonb_array_elements(snapshot->'localities') l
      where lower(entry.locality) in (lower(l->>'name'),lower(l->>'slug')) and l->>'cityId'=snapshot->'city'->>'id';
  exception when no_data_found or too_many_rows then
    warnings:=array_append(warnings,'Choose a unique Hyderabad catalogue locality.');
  end;
  if (details->>'lat')::numeric not between (snapshot->'city'->'bounds'->>'south')::numeric and (snapshot->'city'->'bounds'->>'north')::numeric
     or (details->>'lng')::numeric not between (snapshot->'city'->'bounds'->>'west')::numeric and (snapshot->'city'->'bounds'->>'east')::numeric then
    warnings:=array_append(warnings,'Coordinates are outside the public catalogue city.');
  end if;
  begin
    old_brand:=propit_ops.public_developer_identity(snapshot,developer.id,developer.name);
    previous:=propit_ops.public_project_identity(snapshot,entry.id);
  exception when too_many_rows or sqlstate 'P0004' then
    warnings:=array_append(warnings,'Resolve ambiguous legacy catalogue identities before publishing.');
  end;
  public_id:=coalesce(mapping.public_id,previous->>'id','propit-project-'||entry.id);
  slug:=coalesce(mapping.slug,previous->>'slug','propit-project-'||entry.id);
  brand:=coalesce(old_brand,jsonb_build_object('id',coalesce(
    (select i.public_id from propit_ops.public_developer_identities i where i.developer_id=developer.id),'propit-builder-'||developer.id),
    'slug','propit-builder-'||developer.id,'name',developer.name,'establishedYear',1800,'projectsDelivered',0,
    'reraRegistered',false,'about',developer.description,'logoMark',left(developer.name,2),'profileOnly',true));
  if exists(select 1 from jsonb_array_elements(snapshot->'projects') p where p->>'id'<>public_id and
      (p->>'slug'=slug or (p->>'developerId'=brand->>'id' and lower(p->>'name')=lower(entry.name)))) then
    warnings:=array_append(warnings,'An active public project already uses this name or URL.');
  end if;
  select coalesce(jsonb_agg(m.url order by (m.role='cover') desc,m.display_position,m.created_at)
      filter(where m.mime_type like 'image/%'),'[]'), count(*)
    into photos,media_count from propit_ops.public_project_media(project_key,org_id) m;
  select count(*),min((p->>'price')::numeric) filter(where p->>'listingType'='buy'),
    max((p->>'price')::numeric) filter(where p->>'listingType'='buy')
    into listing_count,price_min,price_max from jsonb_array_elements(snapshot->'properties') p where p->>'projectId'=public_id;
  scene:=jsonb_build_object('id',public_id,'slug',slug,'developerId',brand->>'id','localityId',locality_record->>'id',
    'name',entry.name,'description',entry.description,'address',details->>'address',
    'location',jsonb_build_object('lat',(details->>'lat')::numeric,'lng',(details->>'lng')::numeric),
    'status',coalesce(details->>'constructionStatus','unknown'),'possessionDate',coalesce(details->>'possessionDate',''),
    'reraNumber',coalesce(entry.regulatory_reference,''),'reraVerified',false,'priceMin',coalesce(price_min,0),'priceMax',coalesce(price_max,0),
    'unitsTotal',0,'unitsAvailable',0,'inventoryUnknown',true,'landAreaAcres',0,'floors',0,'towers',jsonb_array_length(coalesce(details->'towers','[]')),
    'configurations',coalesce(details->'configurations','[]'),'amenities',coalesce(details->'amenities','[]'),
    'heroImage',coalesce(photos->>0,''),'gallery',photos,'dataQuality','listed','sourceClassification','staff-reviewed developer information',
    'publishedRevision',entry.revision,'sourceObservedOn',details->>'observedOn',
    'profile',jsonb_strip_nulls(jsonb_build_object('phases',details->'phases','towerNames',details->'towers',
      'carpetAreaRangeSqft',details->'carpetRange','unitSizeRangeSqft',details->'builtUpRange','saleableAreaRangeSqft',details->'saleableRange',
      'brochureUrl',(select m.url from propit_ops.public_project_media(project_key,org_id) m where m.role='brochure' and m.mime_type='application/pdf' limit 1),
      'floorPlans',(select coalesce(jsonb_agg(jsonb_build_object('configuration','Project floor plan','url',m.url)),'[]')
        from propit_ops.public_project_media(project_key,org_id) m where m.role='floor_plan' and m.mime_type='application/pdf')
    )));
  return jsonb_build_object('eligible',cardinality(warnings)=0,'blockers',warnings,'draft',scene,'publicDeveloper',brand,
    'published',previous,'currentPublishedRevision',case when mapping.withdrawn_at is null then mapping.published_revision end,
    'approvedRevision',case when entry.status='approved' then entry.revision end,'listingCount',listing_count,'approvedMediaCount',media_count,
    'unitCount',(select count(*) from propit_ops.project_units u where u.project_id=project_key));
end;
$$;

alter table propit_ops.developer_notifications add column project_id uuid references propit_ops.projects(id);

create function propit_ops.notify_project_members(project_key uuid, event_name text)
returns void language sql set search_path='' as $$
  insert into propit_ops.developer_notifications(recipient,organization_id,project_id,event)
  select m.user_id,o.id,project_key,event_name from propit_ops.projects p
  join propit_ops.organizations o on o.developer_id=p.developer_id
  join propit_ops.organization_members m on m.organization_id=o.id
  where p.id=project_key and m.suspended_at is null and m.revoked_at is null
    and (m.project_ids is null or project_key=any(m.project_ids))
    and 'projects.read'=any(propit_ops.developer_role_permissions(m.role));
$$;

create function propit_ops.notify_developer_quality_issue()
returns trigger language plpgsql security definer set search_path='' as $$
declare project_key uuid;
begin
  if tg_op='UPDATE' and (new.status<>'reopened' or old.status='reopened') then return new; end if;
  case new.rule_id
    when 'project.missing_regulatory_reference' then project_key:=new.record_id;
    when 'unit.stale_observation' then
      select project_id into project_key from propit_ops.project_units where id=new.record_id;
    when 'property.missing_approved_cover' then
      select project_id into project_key from propit_ops.properties where id=new.record_id;
    else return new;
  end case;
  if project_key is not null then perform propit_ops.notify_project_members(project_key,'project_quality_issue'); end if;
  return new;
end;
$$;
create trigger notify_developer_quality_issue after insert or update of status on propit_ops.data_quality_issues
for each row execute function propit_ops.notify_developer_quality_issue();
revoke all on function propit_ops.notify_developer_quality_issue() from public,anon,authenticated,service_role;

create function propit_ops.admin_project_publication(project_key uuid, expected_revision integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=propit_ops.require_permission('catalog.publish');
  entry propit_ops.projects;
  current_snapshot public.catalog_snapshots;
  latest propit_ops.project_publications;
  plan jsonb;
  project_json jsonb;
  brand jsonb;
  project_list jsonb;
  developer_list jsonb;
  property_list jsonb;
  next_snapshot uuid;
  previous_revision integer;
begin
  perform propit_ops.require_permission('catalog.review');
  select * into strict entry from propit_ops.projects where id=project_key for update;
  if entry.revision is distinct from expected_revision or entry.status<>'approved' then raise sqlstate 'P0004'; end if;
  perform 1 from propit_ops.developers where id=entry.developer_id for share;
  perform pg_advisory_xact_lock(hashtext('propit-catalog-publish'));
  select * into current_snapshot from public.catalog_snapshots where city_slug='hyderabad' and published;
  select * into latest from propit_ops.project_publications where project_id=project_key;
  if latest.published_revision=expected_revision and latest.withdrawn_at is null
    and exists(select 1 from jsonb_array_elements(current_snapshot.payload->'projects') p
      where p->>'id'=latest.public_id and p->>'publishedRevision'=expected_revision::text) then
    return jsonb_build_object('status','published','snapshotId',latest.snapshot_id,'slug',latest.slug);
  end if;
  plan:=propit_ops.project_publication_plan(project_key,current_snapshot.payload);
  if not (plan->>'eligible')::boolean then
    insert into propit_ops.catalog_events(actor_id,project_id,action,details)
      values(actor,project_key,'publication_failed',jsonb_build_object('from',entry.status,'to',entry.status,'revision',entry.revision,'blockers',plan->'blockers'));
    perform propit_ops.notify_project_members(project_key,'project_publication_failed');
    return jsonb_build_object('status','blocked','blockers',plan->'blockers');
  end if;

  project_json:=plan->'draft';
  brand:=plan->'publicDeveloper';
  select coalesce(jsonb_agg(value order by ord),'[]')||jsonb_build_array(project_json) into project_list
    from jsonb_array_elements(current_snapshot.payload->'projects') with ordinality as items(value,ord)
    where value->>'id'<>project_json->>'id';
  select coalesce(jsonb_agg(value order by ord),'[]')||jsonb_build_array(brand) into developer_list
    from jsonb_array_elements(current_snapshot.payload->'developers') with ordinality as items(value,ord)
    where value->>'id'<>brand->>'id';
  if jsonb_array_length(project_list)>5000 or jsonb_array_length(developer_list)>1000 then raise check_violation; end if;

  -- Reconcile existing published listings on the same stable project ID when its locality changes.
  select coalesce(jsonb_agg(case when value->>'projectId'=project_json->>'id' then
    jsonb_set(value,'{localityId}',project_json->'localityId') else value end order by ord),'[]') into property_list
  from jsonb_array_elements(current_snapshot.payload->'properties') with ordinality as items(value,ord);
  insert into public.catalog_snapshots(city_slug,payload,source_name,approved_by)
  values('hyderabad',current_snapshot.payload||jsonb_build_object('projects',project_list,'developers',developer_list,'properties',property_list),
    'Approved project publication',actor) returning id into next_snapshot;

  insert into propit_ops.public_developer_identities(developer_id,public_id) values(entry.developer_id,brand->>'id')
    on conflict(developer_id) do nothing;
  previous_revision:=latest.published_revision;
  insert into propit_ops.project_publications(project_id,developer_id,public_id,slug,published_revision,snapshot_id)
    values(project_key,entry.developer_id,project_json->>'id',project_json->>'slug',entry.revision,next_snapshot)
    on conflict(project_id) do update set published_revision=excluded.published_revision,snapshot_id=excluded.snapshot_id,withdrawn_at=null;
  perform public.publish_catalog(next_snapshot);
  insert into propit_ops.project_publication_events(project_id,action,actor_id,revision,previous_revision,snapshot_id,previous_snapshot_id)
    values(project_key,'published',actor,entry.revision,previous_revision,next_snapshot,current_snapshot.id);
  insert into propit_ops.catalog_events(actor_id,project_id,action,details)
    values(actor,project_key,'publish',jsonb_build_object('from',entry.status,'to',entry.status,'revision',entry.revision,'snapshotId',next_snapshot));
  perform propit_ops.proposal_quality_scan(actor,project_key,'{}',null);
  perform propit_ops.notify_project_members(project_key,'project_published');
  return jsonb_build_object('status','published','snapshotId',next_snapshot,'slug',project_json->>'slug');
end;
$$;

create function propit_ops.withdraw_public_project(project_key uuid, actor uuid)
returns void language plpgsql set search_path='' as $$
declare
  entry propit_ops.projects;
  current_snapshot public.catalog_snapshots;
  previous jsonb;
  previous_revision integer;
  next_snapshot uuid;
  project_list jsonb;
  property_list jsonb;
begin
  select * into strict entry from propit_ops.projects where id=project_key;
  perform pg_advisory_xact_lock(hashtext('propit-catalog-publish'));
  select * into current_snapshot from public.catalog_snapshots where city_slug='hyderabad' and published;
  if current_snapshot.id is null then return; end if;
  previous:=propit_ops.public_project_identity(current_snapshot.payload,project_key);
  if previous is null then return; end if;
  select published_revision into previous_revision from propit_ops.project_publications where project_id=project_key;
  select coalesce(jsonb_agg(value order by ord),'[]') into project_list from jsonb_array_elements(current_snapshot.payload->'projects')
    with ordinality as items(value,ord) where value->>'id'<>previous->>'id';
  select coalesce(jsonb_agg(value order by ord),'[]') into property_list from jsonb_array_elements(current_snapshot.payload->'properties')
    with ordinality as items(value,ord) where value->>'projectId' is distinct from previous->>'id';
  insert into public.catalog_snapshots(city_slug,payload,source_name,approved_by)
    values('hyderabad',current_snapshot.payload||jsonb_build_object('projects',project_list,'properties',property_list),
      'Project catalogue withdrawal',actor) returning id into next_snapshot;
  perform public.publish_catalog(next_snapshot);
  insert into propit_ops.project_publications(project_id,developer_id,public_id,slug,snapshot_id,withdrawn_at)
    values(project_key,entry.developer_id,previous->>'id',previous->>'slug',next_snapshot,now())
    on conflict(project_id) do update set snapshot_id=excluded.snapshot_id,withdrawn_at=excluded.withdrawn_at;
  insert into propit_ops.project_publication_events(project_id,action,actor_id,revision,previous_revision,snapshot_id,previous_snapshot_id)
    values(project_key,'withdrawn',actor,entry.revision,previous_revision,next_snapshot,current_snapshot.id);
  insert into propit_ops.catalog_events(actor_id,project_id,action,details)
    values(actor,project_key,'withdraw',jsonb_build_object('from',entry.status,'to',entry.status,'revision',entry.revision,'snapshotId',next_snapshot));
  perform propit_ops.notify_project_members(project_key,'project_archived');
end;
$$;

create function propit_ops.project_lifecycle_publication()
returns trigger language plpgsql security definer set search_path='' as $$
declare project_key uuid;
begin
  if tg_table_name='projects' then
    if new.developer_id<>old.developer_id and exists(select 1 from propit_ops.project_publications p where p.project_id=old.id)
      then raise sqlstate 'P0004' using message='A project with public history cannot change developer identity'; end if;
    if new.status='archived' and old.status<>'archived' then
      perform propit_ops.withdraw_public_project(new.id,new.updated_by);
      perform propit_ops.proposal_quality_scan(new.updated_by,new.id,'{}',null);
    elsif new.status='approved' and old.status<>'approved' then
      perform propit_ops.notify_project_members(new.id,'project_approved');
    end if;
  elsif old.status='approved' and new.status<>'approved' then
    for project_key in select id from propit_ops.projects where developer_id=new.id order by id loop
      perform propit_ops.withdraw_public_project(project_key,new.updated_by);
    end loop;
  end if;
  return new;
end;
$$;
create trigger project_lifecycle_publication after update on propit_ops.projects
  for each row execute function propit_ops.project_lifecycle_publication();
create trigger developer_lifecycle_publication after update of status on propit_ops.developers
  for each row execute function propit_ops.project_lifecycle_publication();

create function propit_ops.admin_project_publication_preview(project_key uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare snapshot jsonb;
begin
  perform propit_ops.require_permission('catalog.read');
  select payload into snapshot from public.catalog_snapshots where city_slug='hyderabad' and published;
  return propit_ops.project_publication_plan(project_key,snapshot)||jsonb_build_object('history',coalesce((
    select jsonb_agg(to_jsonb(e) order by e.id desc) from (
      select * from propit_ops.project_publication_events where project_id=project_key order by id desc limit 20
    ) e
  ),'[]'));
end;
$$;

create function propit_ops.developer_project_publication(org_id uuid, project_key uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if not propit_ops.developer_has_permission(org_id,'projects.read') or not propit_ops.developer_project_scope(org_id,project_key)
    or project_key is null then raise insufficient_privilege; end if;
  select jsonb_build_object('slug',m.slug,'publishedRevision',case when m.withdrawn_at is null then m.published_revision end,
    'withdrawn',m.withdrawn_at is not null,'lastPublicationFailed',coalesce((
      select e.action='publication_failed' from propit_ops.catalog_events e where e.project_id=p.id
        and e.action in ('publish','publication_failed','withdraw') order by e.id desc limit 1
    ),false),'qualityIssues',coalesce((
      select jsonb_agg(jsonb_build_object('title',q.title,'status',q.status,'severity',q.severity) order by q.title)
      from propit_ops.data_quality_issues q where q.record_id=p.id and q.entity_type='project' and q.status not in ('resolved','dismissed')
    ),'[]'),'history',coalesce((
      select jsonb_agg(jsonb_build_object('action',e.action,'revision',e.revision,'occurredAt',e.occurred_at) order by e.id desc)
      from (select * from propit_ops.project_publication_events where project_id=project_key order by id desc limit 20) e
    ),'[]')) into result
  from propit_ops.projects p left join propit_ops.project_publications m on m.project_id=p.id where p.id=project_key;
  return result;
end;
$$;

create or replace function propit_ops.catalog_write(
  kind text, operation text, record_id uuid, expected_revision integer, fields jsonb
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid;
  developer propit_ops.developers;
  project propit_ops.projects;
  linked_developer uuid;
  previous_status text;
  next_status text;
  previous_revision integer;
  previous_editor uuid;
  saved_id uuid := record_id;
begin
  if kind is null or kind not in ('developer', 'project') or operation is null
     or operation not in ('create', 'edit', 'submit', 'review', 'approve', 'request_changes', 'reject', 'archive', 'restore') then
    raise invalid_parameter_value;
  end if;
  actor := propit_ops.require_permission(case when operation in ('review', 'approve', 'request_changes', 'reject', 'archive', 'restore')
    then 'catalog.review' else 'catalog.write' end);
  if operation = 'create' then
    if record_id is not null or expected_revision is not null then raise invalid_parameter_value; end if;
  elsif kind = 'developer' then
    select * into strict developer from propit_ops.developers where id = record_id for update;
    previous_status := developer.status;
    previous_revision := developer.revision;
    previous_editor := developer.updated_by;
  else
    select * into strict project from propit_ops.projects where id = record_id for update;
    previous_status := project.status;
    previous_revision := project.revision;
    previous_editor := project.updated_by;
  end if;

  if operation <> 'create' and previous_revision is distinct from expected_revision then
    raise sqlstate 'P0004' using message = 'Catalogue record has changed';
  end if;
  next_status := case
    when operation = 'create' then 'draft'
    when operation = 'edit' and previous_status in ('draft', 'changes_requested', 'approved') then 'draft'
    when operation = 'submit' and previous_status in ('draft', 'changes_requested') then 'submitted'
    when operation = 'review' and kind='project' and previous_status='submitted' then 'under_review'
    when operation = 'approve' and previous_status in ('submitted','under_review') then 'approved'
    when operation = 'request_changes' and previous_status in ('submitted','under_review') then 'changes_requested'
    when operation = 'reject' and previous_status in ('submitted','under_review') then 'rejected'
    when operation = 'archive' and previous_status in ('approved', 'draft', 'rejected', 'changes_requested') then 'archived'
    when operation = 'restore' and previous_status = 'archived' then 'draft'
  end;
  if next_status is null then raise sqlstate 'P0004' using message = 'This change is unavailable in the current status'; end if;
  if operation in ('review', 'approve', 'request_changes', 'reject') and actor = previous_editor then
    raise insufficient_privilege using message = 'A different staff member must review this submission';
  end if;

  if operation in ('create', 'edit') and jsonb_typeof(fields) is distinct from 'object' then
    raise invalid_parameter_value;
  end if;
  if kind = 'project' and operation in ('create', 'edit', 'submit', 'review', 'approve') then
    linked_developer := case when operation in ('create', 'edit') then (fields->>'developerId')::uuid else project.developer_id end;
    perform 1 from propit_ops.developers where id = linked_developer and status <> 'archived'
      and (operation <> 'approve' or status = 'approved') for share;
    if not found then raise foreign_key_violation using message = 'Select an eligible developer'; end if;
  end if;
  if kind = 'developer' and previous_status = 'approved' and next_status <> 'approved'
     and exists (select 1 from propit_ops.projects where developer_id = record_id and status = 'approved') then
    raise foreign_key_violation using message = 'Archive approved projects before withdrawing developer approval';
  end if;

  if kind = 'developer' and operation = 'create' then
    insert into propit_ops.developers (name, legal_name, website, description, updated_by)
    values (btrim(fields->>'name'), btrim(fields->>'legalName'), nullif(btrim(fields->>'website'), ''),
            coalesce(btrim(fields->>'description'), ''), actor) returning id into saved_id;
  elsif kind = 'project' and operation = 'create' then
    insert into propit_ops.projects (developer_id, name, locality, regulatory_reference, description, updated_by, public_details)
    values (linked_developer, btrim(fields->>'name'), btrim(fields->>'locality'),
            nullif(btrim(fields->>'regulatoryReference'), ''), coalesce(btrim(fields->>'description'), ''), actor,
            propit_ops.validate_project_public_details(coalesce(fields->'publicDetails','{}')))
    returning id into saved_id;
  elsif kind = 'developer' then
    update propit_ops.developers set
      name = case when operation = 'edit' then btrim(fields->>'name') else developer.name end,
      legal_name = case when operation = 'edit' then btrim(fields->>'legalName') else developer.legal_name end,
      website = case when operation = 'edit' then nullif(btrim(fields->>'website'), '') else developer.website end,
      description = case when operation = 'edit' then coalesce(btrim(fields->>'description'), '') else developer.description end,
      status = next_status, revision = revision + 1, updated_by = actor, updated_at = now()
    where id = saved_id;
  else
    update propit_ops.projects set
      developer_id = case when operation = 'edit' then linked_developer else project.developer_id end,
      name = case when operation = 'edit' then btrim(fields->>'name') else project.name end,
      locality = case when operation = 'edit' then btrim(fields->>'locality') else project.locality end,
      regulatory_reference = case when operation = 'edit' then nullif(btrim(fields->>'regulatoryReference'), '') else project.regulatory_reference end,
      description = case when operation = 'edit' then coalesce(btrim(fields->>'description'), '') else project.description end,
      public_details = case when operation='edit' and fields ? 'publicDetails' then propit_ops.validate_project_public_details(fields->'publicDetails') else project.public_details end,
      status = next_status, revision = revision + 1,
      updated_by = case when operation='review' then project.updated_by else actor end, updated_at = now()
    where id = saved_id;
  end if;

  insert into propit_ops.catalog_events (actor_id, developer_id, project_id, action, details)
  values (actor, case when kind = 'developer' then saved_id end, case when kind = 'project' then saved_id end,
          operation, jsonb_build_object('from', previous_status, 'to', next_status, 'previousRevision', previous_revision));
  return saved_id;
end;
$$;

create or replace function propit_ops.catalog_read(kind text, record_id uuid, page_offset integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  records jsonb;
  history jsonb;
begin
  perform propit_ops.require_permission('catalog.read');
  if page_offset is null or page_offset not between 0 and 100000 or kind is null or kind not in ('developer', 'project') then
    raise invalid_parameter_value;
  end if;
  if kind = 'developer' then
    select jsonb_agg(to_jsonb(row_data) order by row_data.name, row_data.id) into records from (
      select id, name, legal_name, website, description, status, revision, updated_at
      from propit_ops.developers where record_id is null or id = record_id
      order by name, id limit 26 offset page_offset
    ) row_data;
  else
    select jsonb_agg(to_jsonb(row_data) order by row_data.name, row_data.id) into records from (
      select p.id, p.name, p.developer_id, d.name as developer_name, p.locality, p.regulatory_reference,
             p.description, p.status, p.revision, p.updated_at, p.public_details
      from propit_ops.projects p join propit_ops.developers d on d.id = p.developer_id
      where record_id is null or p.id = record_id
      order by p.name, p.id limit 26 offset page_offset
    ) row_data;
  end if;
  if record_id is not null then
    select jsonb_agg(to_jsonb(event) order by event.id desc) into history from (
      select id, action, details->>'from' as previous_status, details->>'to' as status, created_at
      from propit_ops.catalog_events
      where (kind = 'developer' and developer_id = record_id) or (kind = 'project' and project_id = record_id)
      order by id desc limit 25
    ) event;
  end if;
  return jsonb_build_object('records', coalesce(records, '[]'), 'history', coalesce(history, '[]'));
end;
$$;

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
    public_project:=propit_ops.public_project_identity(snapshot,record.project_id);
    if public_project is null then raise no_data_found; end if;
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

create or replace function propit_ops.publish_media_catalog(asset_key uuid, actor uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
  -- Property links are consumed only by the property revision publisher below.
  -- Approved project and developer records have no separate property-style revision snapshot.
  declare snapshot jsonb;
  declare next_snapshot jsonb;
  declare snapshot_id uuid;
  declare item record;
  declare projection jsonb;
  declare projects_json jsonb;
  declare developers_json jsonb;
  begin
    for item in select distinct p.id property_id,p.project_id from propit_ops.media_links l
      join propit_ops.properties p on l.target_type='property' and l.target_id=p.id
      where l.asset_id=asset_key and p.project_id is not null
    loop
      perform propit_ops.proposal_quality_scan(actor,item.project_id,'{}',item.property_id);
    end loop;
    perform pg_advisory_xact_lock(hashtext('propit-catalog-publish'));
    select payload,id into strict snapshot,snapshot_id from public.catalog_snapshots where city_slug='hyderabad' and published for update;
    next_snapshot:=snapshot;
    for item in select l.target_type,l.target_id,l.role,a.category,a.caption,a.alt_text,a.mime_type,v.public_url,v.width,v.height,a.id asset_id
      from propit_ops.media_links l join propit_ops.media_assets a on a.id=l.asset_id
      join propit_ops.media_versions mv on mv.asset_id=a.id and mv.version=a.current_version
      join propit_ops.media_variants v on v.media_version_id=mv.id and v.role='gallery'
      where l.asset_id=asset_key and a.review_status='approved' and a.publication_status='published' and a.mime_type like 'image/%'
        and l.target_type in ('project','developer')
    loop
      if item.target_type='project' and exists(select 1 from propit_ops.projects p where p.id=item.target_id and p.status='approved') then
        select jsonb_agg(case when public_row->>'id'=propit_ops.public_project_identity(next_snapshot,item.target_id)->>'id' then
          case when item.role='cover' then jsonb_set(jsonb_set(public_row,'{heroImage}',to_jsonb(item.public_url),true),'{gallery}',
            case when coalesce(public_row->'gallery','[]') @> jsonb_build_array(item.public_url) then coalesce(public_row->'gallery','[]') else coalesce(public_row->'gallery','[]')||to_jsonb(item.public_url) end,true)
          else jsonb_set(public_row,'{gallery}',case when coalesce(public_row->'gallery','[]') @> jsonb_build_array(item.public_url)
            then coalesce(public_row->'gallery','[]') else coalesce(public_row->'gallery','[]')||to_jsonb(item.public_url) end,true) end
          else public_row end order by ordinality) into projects_json
        from jsonb_array_elements(next_snapshot->'projects') with ordinality x(public_row,ordinality);
        if projects_json is not null then next_snapshot:=jsonb_set(next_snapshot,'{projects}',projects_json,true); end if;
      elsif item.target_type='developer' and item.category='developer_logo' and exists(select 1 from propit_ops.developers d where d.id=item.target_id and d.status='approved') then
        select jsonb_agg(case when exists(select 1 from propit_ops.developers d where d.id=item.target_id and public_row->>'id'=propit_ops.public_developer_identity(next_snapshot,d.id,d.name)->>'id')
          then jsonb_set(public_row,'{logoUrl}',to_jsonb(item.public_url),true) else public_row end order by ordinality)
          into developers_json from jsonb_array_elements(next_snapshot->'developers') with ordinality x(public_row,ordinality)
          ;
        if developers_json is not null then next_snapshot:=jsonb_set(next_snapshot,'{developers}',developers_json,true); end if;
      end if;
    end loop;
    if next_snapshot is distinct from snapshot then
      insert into public.catalog_snapshots(city_slug,payload,source_name,approved_by)
        values('hyderabad',next_snapshot,'PropIT approved project media',actor) returning id into snapshot_id;
      perform public.publish_catalog(snapshot_id);
    end if;
  end;
end;
$$;

create or replace function propit_ops.developer_notification_list(org_id uuid, mark_id bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if not propit_ops.developer_has_permission(org_id,'organization.read') then raise insufficient_privilege; end if;
  if mark_id is not null then
    update propit_ops.developer_notifications n set read_at=coalesce(n.read_at,now())
      where n.id=mark_id and n.organization_id=org_id and n.recipient=auth.uid()
        and (n.project_id is null or propit_ops.developer_project_scope(org_id,n.project_id))
        and (n.submission_id is null or exists(select 1 from propit_ops.developer_submissions s
          where s.id=n.submission_id and propit_ops.developer_project_scope(org_id,s.target_id)));
  end if;
  return (select coalesce(jsonb_agg(to_jsonb(entry) order by entry.id desc),'[]') from (
    select n.id,n.event,n.created_at,n.read_at,n.submission_id,n.project_id
    from propit_ops.developer_notifications n
    where n.organization_id=org_id and n.recipient=auth.uid()
        and (n.project_id is null or propit_ops.developer_project_scope(org_id,n.project_id))
      and (n.submission_id is null or exists(select 1 from propit_ops.developer_submissions s
        where s.id=n.submission_id and propit_ops.developer_project_scope(org_id,s.target_id)))
    order by n.id desc limit 50
  ) entry);
end;
$$;

create or replace function propit_ops.proposal_target(org_id uuid, project_key uuid, kind text, payload jsonb)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object('developerId',d.id,'developerStatus',d.status,'project',case when p.id is not null then
    jsonb_build_object('id',p.id,'revision',p.revision,'status',p.status,'name',p.name,'locality',p.locality,
      'description',p.description,'publicDetails',p.public_details,'regulatoryReference',p.regulatory_reference) end,
    'units',case when kind='bulk_inventory' then (
      select coalesce(jsonb_agg(propit_ops.observation_state(project_key,(r->>'unitId')::uuid) order by r->>'unitId'),'[]')
      from jsonb_array_elements(payload->'rows') r
    ) when nullif(payload->>'unitId','') is not null then
      jsonb_build_array(propit_ops.observation_state(project_key,(payload->>'unitId')::uuid))
    else '[]' end,
    'property',case when kind='property_draft' and nullif(payload->>'propertyId','') is not null then (
      select to_jsonb(l) from propit_ops.properties l where l.project_id=p.id and l.id=(payload->>'propertyId')::uuid
    ) end)
  from propit_ops.organizations org join propit_ops.developers d on d.id=org.developer_id
  left join propit_ops.projects p on p.id=project_key and p.developer_id=d.id
  where org.id=org_id;
$$;

create function public.admin_project_publication(project_key uuid, expected_revision integer)
returns jsonb language sql  security invoker set search_path='' as $$
  select propit_ops.admin_project_publication(project_key, expected_revision);
$$;
revoke all on function public.admin_project_publication(uuid, integer),propit_ops.admin_project_publication(uuid, integer)
  from public,anon,authenticated,service_role;
grant execute on function public.admin_project_publication(uuid, integer),propit_ops.admin_project_publication(uuid, integer) to authenticated;

create function public.admin_project_publication_preview(project_key uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
  select propit_ops.admin_project_publication_preview(project_key);
$$;
revoke all on function public.admin_project_publication_preview(uuid),propit_ops.admin_project_publication_preview(uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.admin_project_publication_preview(uuid),propit_ops.admin_project_publication_preview(uuid) to authenticated;

create function public.developer_project_publication(org_id uuid, project_key uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
  select propit_ops.developer_project_publication(org_id, project_key);
$$;
revoke all on function public.developer_project_publication(uuid, uuid),propit_ops.developer_project_publication(uuid, uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.developer_project_publication(uuid, uuid),propit_ops.developer_project_publication(uuid, uuid) to authenticated;

revoke all on function propit_ops.validate_project_public_details(jsonb),propit_ops.public_developer_identity(jsonb,uuid,text),
  propit_ops.public_project_identity(jsonb,uuid),propit_ops.public_project_media(uuid,uuid),propit_ops.project_publication_plan(uuid,jsonb),
  propit_ops.notify_project_members(uuid,text),propit_ops.withdraw_public_project(uuid,uuid),propit_ops.project_lifecycle_publication()
  from public,anon,authenticated,service_role;
create or replace function propit_ops.developer_project_workspace(org_id uuid, project_key uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not propit_ops.developer_has_permission(org_id,'projects.read') or project_key is null
     or not propit_ops.developer_project_scope(org_id,project_key) then raise insufficient_privilege; end if;
  return (select jsonb_build_object('id',p.id,'name',p.name,'locality',p.locality,'status',p.status,
    'description',p.description,'publicDetails',p.public_details,'regulatoryReference',p.regulatory_reference,
    'canPropose',propit_ops.developer_has_permission(org_id,'projects.submit'),
    'phases',(select coalesce(jsonb_agg(ph.name order by ph.name),'[]') from propit_ops.project_phases ph where ph.project_id=p.id),
    'towers',(select coalesce(jsonb_agg(t.name order by t.name),'[]') from propit_ops.project_towers t where t.project_id=p.id),
    'floors',(select count(*) from propit_ops.project_floors f where f.project_id=p.id),
    'inventory',case when propit_ops.developer_has_permission(org_id,'inventory.read') then jsonb_build_object(
      'units',(select count(*) from propit_ops.project_units u where u.project_id=p.id),
      'available',(select count(*) from propit_ops.project_units u
        join lateral (select ob.availability,(case when ob.price_basis is null then coalesce(ob.availability_observed_on,ob.observed_on) else ob.availability_observed_on end) observed_on from propit_ops.unit_observations ob where ob.unit_id=u.id
          order by ob.observed_on desc,ob.id desc limit 1) latest on true
        where u.project_id=p.id and latest.availability='available' and latest.observed_on >= (now() at time zone 'Asia/Kolkata')::date-30)
    ) end,
    'submissions',coalesce((select jsonb_agg(to_jsonb(s) order by s.updated_at desc) from (
      select s.id,s.submission_type,s.status,s.revision,s.feedback,s.updated_at,v.payload
      from propit_ops.developer_submissions s left join propit_ops.developer_submission_versions v
        on v.submission_id=s.id and v.revision=s.revision
      where s.organization_id=org_id and s.target_id=p.id and s.submission_type in ('project','project_revision')
      order by s.updated_at desc limit 20
    ) s),'[]'))
    from propit_ops.projects p where p.id=project_key);
end;
$$;

commit;
