begin;

alter table propit_ops.import_jobs drop constraint import_jobs_import_type_check;
alter table propit_ops.import_jobs add constraint import_jobs_import_type_check check(import_type in (
  'developers','projects','phases','towers','floors','units','properties','price_observations','availability_observations','amenities','localities'
));
alter table propit_ops.import_jobs drop constraint import_jobs_status_check;
alter table propit_ops.import_jobs add constraint import_jobs_status_check check(status in (
  'uploaded','mapping_required','validating','validation_failed','ready_for_review','awaiting_approval','approved','processing','completed','partially_completed','failed','cancelled'
));
alter table propit_ops.import_jobs add column approved_payload_checksum text;
alter table propit_ops.import_jobs add column cancelled_at timestamptz;
alter table propit_ops.import_jobs add column retry_count integer not null default 0 check(retry_count>=0);

alter table propit_ops.import_rows drop constraint import_rows_status_check;
alter table propit_ops.import_rows add constraint import_rows_status_check check(status in ('mapping_required','ready','invalid','duplicate','processed','failed','skipped','cancelled'));
alter table propit_ops.import_rows add column attempt_count integer not null default 0 check(attempt_count>=0);

alter table propit_ops.source_record_identifiers drop constraint source_record_identifiers_entity_type_check;
alter table propit_ops.source_record_identifiers add constraint source_record_identifiers_entity_type_check check(entity_type in ('developer','project','project_phase','tower','floor','unit','property','price_observation','availability_observation','amenity','locality'));
alter table propit_ops.import_provenance drop constraint import_provenance_entity_type_check;
alter table propit_ops.import_provenance add constraint import_provenance_entity_type_check check(entity_type in ('developer','project','project_phase','tower','floor','unit','property','price_observation','availability_observation','amenity','locality'));
alter table propit_ops.unit_observations drop constraint unit_observations_availability_check;
alter table propit_ops.unit_observations add constraint unit_observations_availability_check check(availability in ('available','reserved','sold','rented','blocked','under_negotiation','unconfirmed'));

create table propit_ops.project_phases (
  id uuid primary key default gen_random_uuid(), project_id uuid not null references propit_ops.projects(id),
  name text not null check(length(btrim(name)) between 1 and 120), created_by uuid not null, created_at timestamptz not null default now(),
  unique(project_id,id)
);
create unique index project_phase_name_unique on propit_ops.project_phases(project_id,lower(name));
create table propit_ops.project_amenities (
  id uuid primary key default gen_random_uuid(), project_id uuid not null references propit_ops.projects(id),
  name text not null check(length(btrim(name)) between 1 and 120), category text not null default '' check(length(category)<=80),
  source_reference text not null check(length(btrim(source_reference)) between 2 and 500), created_by uuid not null, created_at timestamptz not null default now(),
  unique(project_id,id)
);
create unique index project_amenity_name_unique on propit_ops.project_amenities(project_id,lower(name));
create table propit_ops.locality_registry (
  id uuid primary key default gen_random_uuid(), city text not null check(length(btrim(city)) between 2 and 120),
  name text not null check(length(btrim(name)) between 2 and 160), latitude numeric check(latitude is null or latitude between -90 and 90),
  longitude numeric check(longitude is null or longitude between -180 and 180), source_reference text not null check(length(btrim(source_reference)) between 2 and 500),
  created_by uuid not null, created_at timestamptz not null default now()
);
create unique index locality_registry_name_unique on propit_ops.locality_registry(lower(city),lower(name));

alter table propit_ops.project_phases enable row level security;
alter table propit_ops.project_amenities enable row level security;
alter table propit_ops.locality_registry enable row level security;
revoke all on propit_ops.project_phases,propit_ops.project_amenities,propit_ops.locality_registry from public,anon,authenticated,service_role;

create table propit_ops.import_events (
  id bigint generated always as identity primary key, job_id uuid not null references propit_ops.import_jobs(id),
  actor_id uuid not null, action text not null check(action in ('created','validated','approved','processing','retry_requested','cancelled','completed','partially_completed','failed')),
  revision integer not null, payload_checksum text, details jsonb not null default '{}', created_at timestamptz not null default now()
);
create index import_events_job on propit_ops.import_events(job_id,id desc);
create table propit_ops.import_row_attempts (
  id bigint generated always as identity primary key, job_id uuid not null, row_number integer not null, attempt integer not null,
  actor_id uuid not null, status text not null check(status in ('failed','processed','skipped','cancelled')),
  error_message text not null default '', details jsonb not null default '{}', created_at timestamptz not null default now(),
  foreign key(job_id,row_number) references propit_ops.import_rows(job_id,row_number), unique(job_id,row_number,attempt)
);
alter table propit_ops.import_events enable row level security;
alter table propit_ops.import_row_attempts enable row level security;
revoke all on propit_ops.import_events,propit_ops.import_row_attempts from public,anon,authenticated,service_role;
create function propit_ops.record_import_creation() returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into propit_ops.import_events(job_id,actor_id,action,revision,payload_checksum,details)
  values(new.id,new.uploaded_by,'created',new.revision,new.file_checksum,jsonb_build_object('type',new.import_type,'filename',new.filename,'rows',new.row_count));
  return new;
end;
$$;
create trigger import_job_created_event after insert on propit_ops.import_jobs
for each row execute function propit_ops.record_import_creation();

alter table propit_ops.data_quality_issues add column rule_id text not null default 'legacy';
alter table propit_ops.data_quality_issues add column rule_version integer not null default 1 check(rule_version>0);
alter table propit_ops.data_quality_issues add column last_detected_at timestamptz not null default now();
create table propit_ops.data_quality_issue_history (
  id bigint generated always as identity primary key, issue_id uuid not null references propit_ops.data_quality_issues(id),
  status text not null, actor_id uuid, notes text not null default '', evidence jsonb not null default '{}', occurred_at timestamptz not null default now()
);
alter table propit_ops.data_quality_issue_history enable row level security;
revoke all on propit_ops.data_quality_issue_history from public,anon,authenticated,service_role;
create function propit_ops.record_quality_issue_history() returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into propit_ops.data_quality_issue_history(issue_id,status,actor_id,notes,evidence)
  values(new.id,new.status,auth.uid(),new.resolution_notes,new.evidence);
  return new;
end;
$$;
create trigger data_quality_issue_history_write after insert or update of status,resolution_notes,assigned_to,evidence on propit_ops.data_quality_issues
for each row execute function propit_ops.record_quality_issue_history();

create or replace function propit_ops.data_quality_read()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=propit_ops.require_permission('quality.read');
begin
  return jsonb_build_object(
    'metrics',jsonb_build_object(
      'developers',(select count(*) from propit_ops.developers),
      'projects',(select count(*) from propit_ops.projects),
      'units',(select count(*) from propit_ops.project_units),
      'staleInventory',(select count(*) from propit_ops.project_units u where not exists(select 1 from propit_ops.unit_observations o where o.unit_id=u.id and o.observed_on >= (now() at time zone 'Asia/Kolkata')::date-30)),
      'missingDeveloperSource',(select count(*) from propit_ops.developers d where not exists(select 1 from propit_ops.source_record_identifiers s where s.entity_type='developer' and s.target_id=d.id)),
      'openIssues',(select count(*) from propit_ops.data_quality_issues where status in ('open','under_review','assigned','reopened')),
      'resolvedIssues',(select count(*) from propit_ops.data_quality_issues where status in ('resolved','dismissed')),
      'failedImports',(select count(*) from propit_ops.import_jobs where status in ('failed','partially_completed','validation_failed'))
    ),
    'issues',coalesce((select jsonb_agg(jsonb_build_object('id',q.id,'key',q.issue_key,'ruleId',q.rule_id,'ruleVersion',q.rule_version,
      'category',q.category,'severity',q.severity,'entityType',q.entity_type,'recordId',q.record_id,'title',q.title,'evidence',q.evidence,
      'status',q.status,'detectedAt',q.detected_at,'lastDetectedAt',q.last_detected_at,'notes',q.resolution_notes,
      'history',coalesce((select jsonb_agg(jsonb_build_object('status',h.status,'actorId',h.actor_id,'notes',h.notes,'occurredAt',h.occurred_at) order by h.occurred_at desc)
        from (select status,actor_id,notes,occurred_at from propit_ops.data_quality_issue_history where issue_id=q.id order by id desc limit 8) h),'[]'))
      order by case q.severity when 'critical' then 0 when 'high' then 1 when 'medium' then 2 else 3 end,q.detected_at desc)
      from (select * from propit_ops.data_quality_issues order by detected_at desc limit 200) q),'[]')
  );
end;
$$;

alter table propit_ops.role_permissions drop constraint role_permissions_permission_check;
alter table propit_ops.role_permissions add constraint role_permissions_permission_check check(permission in (
  'listings.read','listings.review','sources.read','audit.read','catalog.read','catalog.write','catalog.review','catalog.publish',
  'media.read','media.write','media.review','media.publish','documents.read','imports.read','imports.write','imports.approve',
  'imports.process','sources.write','quality.read','quality.resolve'
));

create function propit_ops.import_entity_type(kind text) returns text language sql immutable set search_path='' as $$
  select case kind when 'developers' then 'developer' when 'projects' then 'project' when 'phases' then 'project_phase'
    when 'towers' then 'tower' when 'floors' then 'floor' when 'units' then 'unit' when 'properties' then 'property'
    when 'price_observations' then 'price_observation' when 'availability_observations' then 'availability_observation'
    when 'amenities' then 'amenity' when 'localities' then 'locality' else null end
$$;

create function propit_ops.import_payload_checksum(job_key uuid,mapping_fields jsonb) returns text
language sql stable security definer set search_path='' as $$
  select md5(jsonb_build_object('mapping',mapping_fields,'rows',coalesce((
    select jsonb_agg(jsonb_build_object('rowNumber',r.row_number,'source',r.source_values,'values',r.normalized_values,'issues',r.issues) order by r.row_number)
    from propit_ops.import_rows r where r.job_id=job_key
  ),'[]'::jsonb))::text)
$$;

create or replace function propit_ops.import_validate(job_key uuid,mapping_fields jsonb,transformed jsonb,validation_hash text,expected_revision integer)
returns integer language plpgsql security definer set search_path='' as $$
declare actor uuid := propit_ops.require_permission('imports.write');
declare job propit_ops.import_jobs;
declare row_item jsonb;
declare row_index integer := 0;
declare issue_count integer := 0;
declare duplicate_count integer := 0;
declare row_key text;
declare entity text;
declare project_key uuid;
declare unit_key uuid;
declare database_checksum text;
begin
  if jsonb_typeof(mapping_fields) is distinct from 'object' or jsonb_typeof(transformed) is distinct from 'array'
    or length(validation_hash)<>64 or validation_hash !~ '^[a-f0-9]{64}$' then raise invalid_parameter_value; end if;
  select * into strict job from propit_ops.import_jobs where id=job_key for update;
  if job.uploaded_by<>actor or job.revision<>expected_revision or job.status not in ('mapping_required','validation_failed') or jsonb_array_length(transformed)<>job.row_count then
    raise sqlstate 'P0004' using message='Import changed while it was being validated.'; end if;
  entity:=propit_ops.import_entity_type(job.import_type);
  update propit_ops.import_rows set normalized_values='{}',issues='[]',status='mapping_required',error_message='' where job_id=job_key;
  for row_item in select value from jsonb_array_elements(transformed) loop
    row_index:=row_index+1;
    if (row_item->>'rowNumber')::integer<>row_index+1 or jsonb_typeof(row_item->'values') is distinct from 'object'
      or jsonb_typeof(row_item->'issues') is distinct from 'array' then raise invalid_parameter_value; end if;
    row_key:=nullif(btrim(row_item#>>'{values,externalId}'),'');
    if row_key is not null and exists(select 1 from propit_ops.source_record_identifiers where source_id=job.source_id and entity_type=entity and external_id=row_key) then
      row_item:=jsonb_set(row_item,'{issues}',coalesce(row_item->'issues','[]')||jsonb_build_array(jsonb_build_object('field','external_id','message','This source identifier was imported previously; it will be skipped idempotently.','severity','warning')));
      duplicate_count:=duplicate_count+1;
    end if;
    project_key:=null; unit_key:=null;
    if job.import_type in ('projects','units','phases','towers','floors','properties','amenities')
      and (row_item#>>'{values,projectId}') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      project_key:=(row_item#>>'{values,projectId}')::uuid;
      if not exists(select 1 from propit_ops.projects where id=project_key and status in ('draft','changes_requested','approved')) then
        row_item:=jsonb_set(row_item,'{issues}',coalesce(row_item->'issues','[]')||jsonb_build_array(jsonb_build_object('field','project_id','message','The PropIT project does not exist or cannot accept this import.','severity','error')));
      end if;
    end if;
    if job.import_type='projects' and (row_item#>>'{values,developerId}') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      and not exists(select 1 from propit_ops.developers where id=(row_item#>>'{values,developerId}')::uuid and status<>'archived') then
      row_item:=jsonb_set(row_item,'{issues}',coalesce(row_item->'issues','[]')||jsonb_build_array(jsonb_build_object('field','developer_id','message','The PropIT developer does not exist or is archived.','severity','error')));
    elsif job.import_type='units' and project_key is not null then
      if not exists(select 1 from propit_ops.project_towers where project_id=project_key and lower(name)=lower(row_item#>>'{values,towerName}')) then
        row_item:=jsonb_set(row_item,'{issues}',coalesce(row_item->'issues','[]')||jsonb_build_array(jsonb_build_object('field','tower_identifier','message','Import this tower first or correct its identifier.','severity','error')));
      elsif not exists(select 1 from propit_ops.project_floors f join propit_ops.project_towers t on t.id=f.tower_id where f.project_id=project_key and lower(t.name)=lower(row_item#>>'{values,towerName}') and f.floor_number=(row_item#>>'{values,floorNumber}')::integer) then
        row_item:=jsonb_set(row_item,'{issues}',coalesce(row_item->'issues','[]')||jsonb_build_array(jsonb_build_object('field','floor_identifier','message','Import this floor first or correct its tower and floor number.','severity','error')));
      elsif exists(select 1 from propit_ops.project_units where project_id=project_key and lower(unit_number)=lower(row_item#>>'{values,unitNumber}')) then
        row_item:=jsonb_set(row_item,'{issues}',coalesce(row_item->'issues','[]')||jsonb_build_array(jsonb_build_object('field','unit_number','message','This unit number already exists in the project. Review or skip the matching record.','severity','error')));
      end if;
    elsif job.import_type='floors' and project_key is not null and not exists(select 1 from propit_ops.project_towers where project_id=project_key and lower(name)=lower(row_item#>>'{values,towerName}')) then
      row_item:=jsonb_set(row_item,'{issues}',coalesce(row_item->'issues','[]')||jsonb_build_array(jsonb_build_object('field','tower_identifier','message','Import this tower first or correct its identifier.','severity','error')));
    elsif job.import_type='properties' and project_key is not null then
      if not exists(select 1 from propit_ops.projects p join propit_ops.developers d on d.id=p.developer_id where p.id=project_key and p.status='approved' and d.status='approved') then
        row_item:=jsonb_set(row_item,'{issues}',coalesce(row_item->'issues','[]')||jsonb_build_array(jsonb_build_object('field','project_id','message','Listings require an approved project and developer.','severity','error')));
      end if;
      if nullif(row_item#>>'{values,unitId}','') is not null and (row_item#>>'{values,unitId}') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        unit_key:=(row_item#>>'{values,unitId}')::uuid;
        if not exists(select 1 from propit_ops.project_units where id=unit_key and project_id=project_key) then
          row_item:=jsonb_set(row_item,'{issues}',coalesce(row_item->'issues','[]')||jsonb_build_array(jsonb_build_object('field','unit_id','message','The selected unit does not belong to the selected project.','severity','error')));
        end if;
      end if;
    elsif job.import_type in ('price_observations','availability_observations') then
      if (row_item#>>'{values,unitId}') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        unit_key:=(row_item#>>'{values,unitId}')::uuid;
        if not exists(select 1 from propit_ops.project_units where id=unit_key) then
          row_item:=jsonb_set(row_item,'{issues}',coalesce(row_item->'issues','[]')||jsonb_build_array(jsonb_build_object('field','unit_id','message','The PropIT unit does not exist.','severity','error')));
        elsif job.import_type='availability_observations' and not exists(select 1 from propit_ops.unit_observations where unit_id=unit_key) then
          row_item:=jsonb_set(row_item,'{issues}',coalesce(row_item->'issues','[]')||jsonb_build_array(jsonb_build_object('field','unit_id','message','Availability updates require an existing price observation because the inventory schema stores both in one dated observation.','severity','error')));
        end if;
      else
        row_item:=jsonb_set(row_item,'{issues}',coalesce(row_item->'issues','[]')||jsonb_build_array(jsonb_build_object('field','unit_id','message','Use the PropIT UUID for an existing unit.','severity','error')));
      end if;
    end if;
    if row_key is not null and exists(select 1 from propit_ops.import_rows prior where prior.job_id=job_key and prior.row_number<row_index+1 and prior.normalized_values->>'externalId'=row_key) then
      row_item:=jsonb_set(row_item,'{issues}',coalesce(row_item->'issues','[]')||jsonb_build_array(jsonb_build_object('field','external_id','message','This source ID appears more than once in the uploaded file.','severity','error')));
    end if;
    if exists(select 1 from jsonb_array_elements(row_item->'issues') issue where issue->>'severity'='error') then issue_count:=issue_count+1; end if;
    update propit_ops.import_rows set normalized_values=row_item->'values',issues=row_item->'issues',status=
      case when exists(select 1 from jsonb_array_elements(row_item->'issues') issue where issue->>'severity'='error') then 'invalid'
      when row_key is not null and exists(select 1 from propit_ops.source_record_identifiers where source_id=job.source_id and entity_type=entity and external_id=row_key) then 'duplicate' else 'ready' end
      where job_id=job_key and row_number=row_index+1;
  end loop;
  database_checksum:=propit_ops.import_payload_checksum(job_key,mapping_fields);
  update propit_ops.import_jobs set mapping=mapping_fields,validation_checksum=database_checksum,approved_payload_checksum=null,approved_by=null,approved_at=null,
    revision=revision+1,valid_rows=job.row_count-issue_count,invalid_rows=issue_count,duplicate_rows=duplicate_count,
    status=case when issue_count=0 then 'awaiting_approval' else 'validation_failed' end,
    error_summary=coalesce((select jsonb_agg(distinct issue->>'message') from propit_ops.import_rows r cross join lateral jsonb_array_elements(r.issues) issue where r.job_id=job_key and issue->>'severity'='error'),'[]')
    where id=job_key returning revision into expected_revision;
  insert into propit_ops.import_events(job_id,actor_id,action,revision,payload_checksum,details)
    values(job_key,actor,'validated',expected_revision,database_checksum,jsonb_build_object('rows',job.row_count,'invalid',issue_count,'duplicates',duplicate_count));
  return expected_revision;
end;
$$;

create or replace function propit_ops.import_approve(job_key uuid,expected_revision integer)
returns integer language plpgsql security definer set search_path='' as $$
declare actor uuid := propit_ops.require_permission('imports.approve');
declare job propit_ops.import_jobs;
begin
  select * into strict job from propit_ops.import_jobs where id=job_key for update;
  if job.status<>'awaiting_approval' or job.revision<>expected_revision or job.uploaded_by=actor or job.validation_checksum is null then
    raise insufficient_privilege using message='A separate reviewer must approve the current validated import.';
  end if;
  update propit_ops.import_jobs set status='approved',approved_by=actor,approved_at=now(),approved_payload_checksum=validation_checksum,revision=revision+1 where id=job_key returning revision into expected_revision;
  insert into propit_ops.import_events(job_id,actor_id,action,revision,payload_checksum) values(job_key,actor,'approved',expected_revision,job.validation_checksum);
  return expected_revision;
end;
$$;

create or replace function propit_ops.import_process_batch(job_key uuid,expected_revision integer,batch_limit integer default 100)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid := propit_ops.require_permission('imports.process');
declare job propit_ops.import_jobs;
declare item record;
declare target uuid;
declare tower_key uuid;
declare floor_key uuid;
declare unit_area numeric;
declare amount numeric;
declare old_observation propit_ops.unit_observations;
declare entity text;
declare external text;
declare result_count integer := 0;
begin
  if batch_limit not between 1 and 100 then raise invalid_parameter_value; end if;
  select * into strict job from propit_ops.import_jobs where id=job_key for update;
  if job.revision<>expected_revision or job.status not in ('approved','processing') or job.approved_by is null
    or job.approved_by=job.uploaded_by or job.validation_checksum is null or job.validation_checksum<>job.approved_payload_checksum
    or job.validation_checksum<>propit_ops.import_payload_checksum(job_key,job.mapping) then
    raise sqlstate 'P0004' using message='Only the separately approved, unchanged import payload can be processed.';
  end if;
  entity:=propit_ops.import_entity_type(job.import_type);
  update propit_ops.import_jobs set status='processing',processing_started_at=coalesce(processing_started_at,now()) where id=job_key;
  insert into propit_ops.import_events(job_id,actor_id,action,revision,payload_checksum) values(job_key,actor,'processing',job.revision,job.approved_payload_checksum);
  for item in select * from propit_ops.import_rows where job_id=job_key and status in ('ready','duplicate') order by row_number limit batch_limit for update loop
    begin
      external:=nullif(btrim(item.normalized_values->>'externalId'),'');
      if item.status='duplicate' and external is not null then
        select target_id into target from propit_ops.source_record_identifiers where source_id=job.source_id and entity_type=entity and external_id=external;
        update propit_ops.import_rows set status='skipped',target_id=target,error_message='Previously imported from this source; no duplicate record was created.',processed_at=now() where job_id=job_key and row_number=item.row_number;
        update propit_ops.import_jobs set skipped_rows=skipped_rows+1 where id=job_key;
      else
        if external is not null and exists(select 1 from propit_ops.source_record_identifiers where source_id=job.source_id and entity_type=entity and external_id=external) then
          raise unique_violation using message='Source identifier has already been processed.';
        end if;
        target:=null;
        if job.import_type='developers' then
          target:=propit_ops.catalog_write('developer','create',null,null,jsonb_build_object('name',item.normalized_values->>'name','legalName',item.normalized_values->>'legalName','website',coalesce(item.normalized_values->>'website',''),'description',coalesce(item.normalized_values->>'description','')));
        elsif job.import_type='projects' then
          target:=propit_ops.catalog_write('project','create',null,null,jsonb_build_object('developerId',item.normalized_values->>'developerId','name',item.normalized_values->>'name','locality',item.normalized_values->>'locality','regulatoryReference',coalesce(item.normalized_values->>'regulatoryReference',''),'description',coalesce(item.normalized_values->>'description','')));
        elsif job.import_type='units' then
          select id into strict tower_key from propit_ops.project_towers where project_id=(item.normalized_values->>'projectId')::uuid and lower(name)=lower(item.normalized_values->>'towerName');
          select id into strict floor_key from propit_ops.project_floors where tower_id=tower_key and floor_number=(item.normalized_values->>'floorNumber')::integer;
          perform propit_ops.inventory_write((item.normalized_values->>'projectId')::uuid,'unit',jsonb_build_object('floorId',floor_key,'unitNumber',item.normalized_values->>'unitNumber','configuration',item.normalized_values->>'configuration','carpetSqft',item.normalized_values->>'carpetSqft'));
          select id into strict target from propit_ops.project_units where project_id=(item.normalized_values->>'projectId')::uuid and floor_id=floor_key and lower(unit_number)=lower(item.normalized_values->>'unitNumber');
          perform propit_ops.inventory_write((item.normalized_values->>'projectId')::uuid,'observation',jsonb_build_object('unitId',target,'observedOn',item.normalized_values->>'observedOn','availability',item.normalized_values->>'availability','askingPrice',item.normalized_values->>'askingPrice','source',item.normalized_values->>'source'));
        elsif job.import_type='towers' then
          select id into target from propit_ops.project_towers where project_id=(item.normalized_values->>'projectId')::uuid and lower(name)=lower(item.normalized_values->>'name');
          if target is null then perform propit_ops.inventory_write((item.normalized_values->>'projectId')::uuid,'tower',jsonb_build_object('name',item.normalized_values->>'name')); select id into strict target from propit_ops.project_towers where project_id=(item.normalized_values->>'projectId')::uuid and lower(name)=lower(item.normalized_values->>'name'); end if;
        elsif job.import_type='floors' then
          select id into strict tower_key from propit_ops.project_towers where project_id=(item.normalized_values->>'projectId')::uuid and lower(name)=lower(item.normalized_values->>'towerName');
          perform propit_ops.inventory_write((item.normalized_values->>'projectId')::uuid,'floor',jsonb_build_object('towerId',tower_key,'floorNumber',item.normalized_values->>'floorNumber'));
          select id into strict target from propit_ops.project_floors where tower_id=tower_key and floor_number=(item.normalized_values->>'floorNumber')::integer;
        elsif job.import_type='phases' then
          insert into propit_ops.project_phases(project_id,name,created_by) values((item.normalized_values->>'projectId')::uuid,btrim(item.normalized_values->>'name'),actor) returning id into target;
        elsif job.import_type='amenities' then
          insert into propit_ops.project_amenities(project_id,name,category,source_reference,created_by) values((item.normalized_values->>'projectId')::uuid,btrim(item.normalized_values->>'name'),coalesce(item.normalized_values->>'category',''),btrim(item.normalized_values->>'source'),actor) returning id into target;
        elsif job.import_type='localities' then
          insert into propit_ops.locality_registry(city,name,latitude,longitude,source_reference,created_by) values(btrim(item.normalized_values->>'city'),btrim(item.normalized_values->>'name'),nullif(item.normalized_values->>'latitude','')::numeric,nullif(item.normalized_values->>'longitude','')::numeric,btrim(item.normalized_values->>'source'),actor) returning id into target;
        elsif job.import_type in ('price_observations','availability_observations') then
          target:=(item.normalized_values->>'unitId')::uuid;
          select * into old_observation from propit_ops.unit_observations where unit_id=target order by observed_on desc,id desc limit 1;
          if not found then raise check_violation using message='An existing observation is required before a partial price or availability update.'; end if;
          amount:=old_observation.asking_price;
          if job.import_type='price_observations' then
            amount:=(item.normalized_values->>'askingPrice')::numeric;
            if item.normalized_values->>'priceBasis'='per_sqft' then
              select carpet_sqft into strict unit_area from propit_ops.project_units where id=target;
              amount:=amount*unit_area;
            end if;
          end if;
          perform propit_ops.inventory_write((select project_id from propit_ops.project_units where id=target),'observation',jsonb_build_object(
            'unitId',target,'observedOn',item.normalized_values->>'observedOn','availability',case when job.import_type='availability_observations' then item.normalized_values->>'availability' else old_observation.availability end,
            'askingPrice',amount,'source',item.normalized_values->>'source'));
        elsif job.import_type='properties' then
          target:=propit_ops.property_write('create',null,null,jsonb_build_object('projectId',item.normalized_values->>'projectId','unitId',item.normalized_values->>'unitId',
            'title',item.normalized_values->>'title','address',item.normalized_values->>'address','latitude',item.normalized_values->>'latitude','longitude',item.normalized_values->>'longitude',
            'price',item.normalized_values->>'price','area',item.normalized_values->>'area','bedrooms',item.normalized_values->>'bedrooms','bathrooms',item.normalized_values->>'bathrooms',
            'listingType',item.normalized_values->>'listingType','propertyType',item.normalized_values->>'propertyType','possession',item.normalized_values->>'possession',
            'availableOn',item.normalized_values->>'availableOn','imageUrl',item.normalized_values->>'imageUrl','description',coalesce(item.normalized_values->>'description',''),
            'amenities','[]'::jsonb,'sourceReference',item.normalized_values->>'sourceReference'));
        end if;
        if external is not null then insert into propit_ops.source_record_identifiers(source_id,entity_type,external_id,target_id,import_job_id,original_values,normalized_values,observed_at,imported_by)
          values(job.source_id,entity,external,target,job_key,item.source_values,item.normalized_values,nullif(item.normalized_values->>'observedOn','')::date,actor); end if;
        insert into propit_ops.import_provenance(job_id,row_number,source_id,entity_type,target_id,source_reference,original_values,normalized_values,imported_by)
          values(job_key,item.row_number,job.source_id,entity,target,coalesce(item.normalized_values->>'sourceReference',item.normalized_values->>'source',''),item.source_values,item.normalized_values,actor);
        update propit_ops.import_rows set status='processed',target_id=target,error_message='',processed_at=now(),attempt_count=attempt_count+1 where job_id=job_key and row_number=item.row_number;
        insert into propit_ops.import_row_attempts(job_id,row_number,attempt,actor_id,status) values(job_key,item.row_number,item.attempt_count+1,actor,'processed');
        update propit_ops.import_jobs set successful_rows=successful_rows+1 where id=job_key;
      end if;
    exception when others then
      update propit_ops.import_rows set status='failed',error_message=left(regexp_replace(sqlerrm,'(https?://[^ ]+|[A-Za-z0-9_]+@[A-Za-z0-9_.-]+)','[redacted]','g'),1000),processed_at=now(),attempt_count=attempt_count+1 where job_id=job_key and row_number=item.row_number;
      insert into propit_ops.import_row_attempts(job_id,row_number,attempt,actor_id,status,error_message) values(job_key,item.row_number,item.attempt_count+1,actor,'failed',left(regexp_replace(sqlerrm,'(https?://[^ ]+|[A-Za-z0-9_]+@[A-Za-z0-9_.-]+)','[redacted]','g'),1000));
      update propit_ops.import_jobs set failed_rows=failed_rows+1 where id=job_key;
    end;
    result_count:=result_count+1;
  end loop;
  if not exists(select 1 from propit_ops.import_rows where job_id=job_key and status in ('ready','duplicate')) then
    update propit_ops.import_jobs set status=case when cancelled_at is not null then 'cancelled' when failed_rows=0 then 'completed' when successful_rows+skipped_rows>0 then 'partially_completed' else 'failed' end,
      completed_at=now() where id=job_key;
    update propit_ops.data_sources set last_success_at=case when (select failed_rows from propit_ops.import_jobs where id=job_key)=0 then now() else last_success_at end,
      last_failure_at=case when (select failed_rows from propit_ops.import_jobs where id=job_key)>0 then now() else last_failure_at end,updated_at=now() where id=job.source_id;
  end if;
  insert into propit_ops.import_events(job_id,actor_id,action,revision,payload_checksum,details) values(job_key,actor,
    case (select status from propit_ops.import_jobs where id=job_key) when 'completed' then 'completed' when 'partially_completed' then 'partially_completed' when 'failed' then 'failed' else 'processing' end,
    job.revision,job.approved_payload_checksum,jsonb_build_object('processed',result_count));
  return jsonb_build_object('processed',result_count,'status',(select status from propit_ops.import_jobs where id=job_key),
    'successful',(select successful_rows from propit_ops.import_jobs where id=job_key),'failed',(select failed_rows from propit_ops.import_jobs where id=job_key),'skipped',(select skipped_rows from propit_ops.import_jobs where id=job_key));
end;
$$;

create function propit_ops.import_cancel(job_key uuid,expected_revision integer)
returns text language plpgsql security definer set search_path='' as $$
declare actor uuid:=propit_ops.require_permission('imports.write');
declare job propit_ops.import_jobs;
begin
  select * into strict job from propit_ops.import_jobs where id=job_key for update;
  if job.uploaded_by<>actor and not exists(select 1 from propit_ops.staff_assignments s where s.user_id=actor and s.role in ('operations_administrator','super_administrator')) then raise insufficient_privilege; end if;
  if job.revision<>expected_revision or job.status not in ('uploaded','mapping_required','validation_failed','awaiting_approval','approved','processing','partially_completed','failed') then raise sqlstate 'P0004' using message='This import can no longer be cancelled.'; end if;
  update propit_ops.import_rows set status='cancelled',processed_at=now(),error_message='Cancelled at a safe batch boundary by an authorized staff member.' where job_id=job_key and status in ('mapping_required','ready','duplicate');
  update propit_ops.import_jobs set status='cancelled',cancelled_at=now(),completed_at=now(),revision=revision+1 where id=job_key returning status into job.status;
  insert into propit_ops.import_events(job_id,actor_id,action,revision,payload_checksum,details) values(job_key,actor,'cancelled',job.revision+1,job.validation_checksum,jsonb_build_object('previousStatus',job.status));
  return job.status;
end;
$$;

create function propit_ops.import_retry_failed(job_key uuid,expected_revision integer)
returns integer language plpgsql security definer set search_path='' as $$
declare actor uuid:=propit_ops.require_permission('imports.process');
declare job propit_ops.import_jobs;
declare retries integer;
begin
  select * into strict job from propit_ops.import_jobs where id=job_key for update;
  if job.revision<>expected_revision or job.status not in ('failed','partially_completed') or job.approved_payload_checksum is null or job.approved_payload_checksum<>job.validation_checksum then raise sqlstate 'P0004' using message='Only unchanged, approved import failures can be retried.'; end if;
  select count(*) into retries from propit_ops.import_rows where job_id=job_key and status='failed' and not exists(select 1 from jsonb_array_elements(issues) issue where issue->>'severity'='error');
  if retries=0 then raise check_violation using message='No failed rows are eligible for retry. Correct and revalidate the source data in a new import.'; end if;
  update propit_ops.import_rows set status='ready',error_message='',processed_at=null where job_id=job_key and status='failed' and not exists(select 1 from jsonb_array_elements(issues) issue where issue->>'severity'='error');
  update propit_ops.import_jobs set failed_rows=failed_rows-retries,status='approved',completed_at=null,retry_count=retry_count+1,revision=revision+1 where id=job_key returning revision into expected_revision;
  insert into propit_ops.import_events(job_id,actor_id,action,revision,payload_checksum,details) values(job_key,actor,'retry_requested',expected_revision,job.approved_payload_checksum,jsonb_build_object('rows',retries));
  return expected_revision;
end;
$$;

create or replace function propit_ops.data_quality_scan()
returns integer language plpgsql security definer set search_path='' as $$
declare actor uuid:=propit_ops.require_permission('quality.resolve');
declare count_issues integer:=0;
declare rows_changed integer:=0;
begin
  insert into propit_ops.data_quality_issues(issue_key,rule_id,category,severity,entity_type,record_id,title,evidence)
    select 'project-missing-rera:'||p.id,'project.missing_regulatory_reference', 'completeness','low','project',p.id,'Project has no regulatory reference',jsonb_build_object('project',p.name,'locality',p.locality)
    from propit_ops.projects p where p.status<>'archived' and nullif(btrim(p.regulatory_reference),'') is null
    on conflict(issue_key) do update set last_detected_at=now(),status=case when propit_ops.data_quality_issues.status in ('resolved','dismissed') then 'reopened' else propit_ops.data_quality_issues.status end,evidence=excluded.evidence,updated_at=now();
  get diagnostics rows_changed=row_count; count_issues:=count_issues+rows_changed;
  insert into propit_ops.data_quality_issues(issue_key,rule_id,category,severity,entity_type,record_id,title,evidence)
    select 'unit-stale:'||u.id,'unit.stale_observation','freshness','medium','unit',u.id,'Unit inventory has no observation in the last 30 days',jsonb_build_object('unitNumber',u.unit_number,'projectId',u.project_id)
    from propit_ops.project_units u where not exists(select 1 from propit_ops.unit_observations o where o.unit_id=u.id and o.observed_on >= (now() at time zone 'Asia/Kolkata')::date-30)
    on conflict(issue_key) do update set last_detected_at=now(),status=case when propit_ops.data_quality_issues.status in ('resolved','dismissed') then 'reopened' else propit_ops.data_quality_issues.status end,evidence=excluded.evidence,updated_at=now();
  get diagnostics rows_changed=row_count; count_issues:=count_issues+rows_changed;
  insert into propit_ops.data_quality_issues(issue_key,rule_id,category,severity,entity_type,record_id,title,evidence)
    select 'property-unit-project:'||p.id,'property.unit_project_mismatch','consistency','high','property',p.id,'Property unit is associated with a different project',jsonb_build_object('propertyProject',p.project_id,'unitProject',u.project_id)
    from propit_ops.properties p join propit_ops.project_units u on u.id=p.unit_id where p.unit_id is not null and p.project_id<>u.project_id
    on conflict(issue_key) do update set last_detected_at=now(),status=case when propit_ops.data_quality_issues.status in ('resolved','dismissed') then 'reopened' else propit_ops.data_quality_issues.status end,evidence=excluded.evidence,updated_at=now();
  get diagnostics rows_changed=row_count; count_issues:=count_issues+rows_changed;
  insert into propit_ops.data_quality_issues(issue_key,rule_id,category,severity,entity_type,record_id,title,evidence)
    select 'property-missing-approved-cover:'||p.id,'property.missing_approved_cover','completeness','high','property',p.id,'Property has no approved public cover image',jsonb_build_object('status',p.status)
    from propit_ops.properties p where p.status in ('approved','published') and not exists(select 1 from propit_ops.media_links l join propit_ops.media_assets a on a.id=l.asset_id where l.target_type='property' and l.target_id=p.id and l.role='cover' and a.review_status='approved' and a.publication_status='published')
    on conflict(issue_key) do update set last_detected_at=now(),status=case when propit_ops.data_quality_issues.status in ('resolved','dismissed') then 'reopened' else propit_ops.data_quality_issues.status end,evidence=excluded.evidence,updated_at=now();
  get diagnostics rows_changed=row_count; count_issues:=count_issues+rows_changed;
  update propit_ops.data_quality_issues q set status='resolved',resolution_notes='Condition cleared during the latest database scan.',resolved_at=now(),updated_by=actor,updated_at=now()
    where q.status in ('open','under_review','assigned','reopened') and (
      (q.rule_id='project.missing_regulatory_reference' and exists(select 1 from propit_ops.projects p where p.id=q.record_id and (p.status='archived' or nullif(btrim(p.regulatory_reference),'') is not null))) or
      (q.rule_id='unit.stale_observation' and exists(select 1 from propit_ops.project_units u where u.id=q.record_id and exists(select 1 from propit_ops.unit_observations o where o.unit_id=u.id and o.observed_on >= (now() at time zone 'Asia/Kolkata')::date-30))) or
      (q.rule_id='property.unit_project_mismatch' and not exists(select 1 from propit_ops.properties p join propit_ops.project_units u on u.id=p.unit_id where p.id=q.record_id and p.project_id<>u.project_id)) or
      (q.rule_id='property.missing_approved_cover' and exists(select 1 from propit_ops.properties p where p.id=q.record_id and (p.status not in ('approved','published') or exists(select 1 from propit_ops.media_links l join propit_ops.media_assets a on a.id=l.asset_id where l.target_type='property' and l.target_id=p.id and l.role='cover' and a.review_status='approved' and a.publication_status='published'))))
    );
  return count_issues;
end;
$$;

create or replace function propit_ops.data_quality_resolve(issue_key_arg text,status_arg text,notes_arg text,assignee uuid default null)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=propit_ops.require_permission('quality.resolve');
declare issue propit_ops.data_quality_issues;
begin
  if status_arg not in ('under_review','assigned','resolved','dismissed','reopened') or length(btrim(coalesce(notes_arg,'')))<4 then raise invalid_parameter_value; end if;
  select * into strict issue from propit_ops.data_quality_issues where issue_key=issue_key_arg for update;
  if status_arg='dismissed' and length(btrim(notes_arg))<10 then raise check_violation using message='Dismissal requires a reason of at least 10 characters.'; end if;
  if status_arg='resolved' then
    if issue.rule_id='project.missing_regulatory_reference' and exists(select 1 from propit_ops.projects p where p.id=issue.record_id and p.status<>'archived' and nullif(btrim(p.regulatory_reference),'') is null) then raise check_violation using message='Correct the project record before resolving this issue.'; end if;
    if issue.rule_id='unit.stale_observation' and exists(select 1 from propit_ops.project_units u where u.id=issue.record_id and not exists(select 1 from propit_ops.unit_observations o where o.unit_id=u.id and o.observed_on >= (now() at time zone 'Asia/Kolkata')::date-30)) then raise check_violation using message='Record a recent inventory observation before resolving this issue.'; end if;
    if issue.rule_id='property.unit_project_mismatch' and exists(select 1 from propit_ops.properties p join propit_ops.project_units u on u.id=p.unit_id where p.id=issue.record_id and p.project_id<>u.project_id) then raise check_violation using message='Correct the property relationship before resolving this issue.'; end if;
    if issue.rule_id='property.missing_approved_cover' and exists(select 1 from propit_ops.properties p where p.id=issue.record_id and p.status in ('approved','published') and not exists(select 1 from propit_ops.media_links l join propit_ops.media_assets a on a.id=l.asset_id where l.target_type='property' and l.target_id=p.id and l.role='cover' and a.review_status='approved' and a.publication_status='published')) then raise check_violation using message='Approve a cover image before resolving this issue.'; end if;
  end if;
  update propit_ops.data_quality_issues set status=status_arg,assigned_to=coalesce(assignee,assigned_to),resolution_notes=btrim(notes_arg),resolved_at=case when status_arg in ('resolved','dismissed') then now() else null end,updated_by=actor,updated_at=now()
    where id=issue.id;
end;
$$;

create function public.admin_import_cancel(job_key uuid,expected_revision integer) returns text language sql security invoker set search_path='' as $$ select propit_ops.import_cancel(job_key,expected_revision); $$;
create function public.admin_import_retry_failed(job_key uuid,expected_revision integer) returns integer language sql security invoker set search_path='' as $$ select propit_ops.import_retry_failed(job_key,expected_revision); $$;
revoke all on function propit_ops.import_entity_type(text),propit_ops.import_payload_checksum(uuid,jsonb),propit_ops.import_cancel(uuid,integer),propit_ops.import_retry_failed(uuid,integer) from public,anon,authenticated,service_role;
grant execute on function propit_ops.import_entity_type(text),propit_ops.import_cancel(uuid,integer),propit_ops.import_retry_failed(uuid,integer) to authenticated;
revoke all on function public.admin_import_cancel(uuid,integer),public.admin_import_retry_failed(uuid,integer) from public,anon,authenticated,service_role;
grant execute on function public.admin_import_cancel(uuid,integer),public.admin_import_retry_failed(uuid,integer) to authenticated;

commit;
