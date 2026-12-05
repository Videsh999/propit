begin;

alter table propit_ops.role_permissions drop constraint role_permissions_permission_check;
alter table propit_ops.role_permissions add constraint role_permissions_permission_check check(permission in (
  'listings.read','listings.review','sources.read','audit.read','catalog.read','catalog.write','catalog.review','catalog.publish',
  'media.read','media.write','media.review','media.publish','documents.read',
  'imports.read','imports.write','imports.approve','imports.process','sources.write','quality.read','quality.resolve'
));
insert into propit_ops.role_permissions(role,permission) values
  ('operations_administrator','imports.read'),('operations_administrator','imports.write'),('operations_administrator','imports.approve'),('operations_administrator','imports.process'),('operations_administrator','sources.write'),('operations_administrator','quality.read'),('operations_administrator','quality.resolve'),
  ('property_manager','imports.read'),('property_manager','imports.write'),('property_manager','imports.process'),('property_manager','quality.read'),
  ('verification_officer','imports.read'),('verification_officer','imports.approve'),('verification_officer','quality.read'),('verification_officer','quality.resolve'),
  ('data_analyst','imports.read'),('data_analyst','quality.read'),('property_manager','sources.read')
on conflict do nothing;
insert into propit_ops.role_permissions(role,permission)
  select 'super_administrator',permission from propit_ops.role_permissions where role='operations_administrator'
on conflict do nothing;

create table propit_ops.data_sources (
  id uuid primary key default gen_random_uuid(),
  name text not null check(length(btrim(name)) between 2 and 160),
  source_type text not null check(source_type in ('developer_spreadsheet','developer_api','government_record','licensed_dataset','owner_submission','field_verification','manual_staff','demonstration')),
  responsible_organization text not null default '' check(length(responsible_organization)<=200),
  authorized_usage text not null check(length(btrim(authorized_usage)) between 4 and 1000),
  reference_url text check(reference_url is null or (length(reference_url)<=1000 and reference_url ~ '^https://[^[:space:]]+$')),
  reliability text not null default 'unassessed' check(reliability in ('unassessed','high','medium','low','demonstration')),
  refresh_frequency text not null default 'manual' check(refresh_frequency in ('manual','daily','weekly','monthly','quarterly','annual')),
  limitations text not null default '' check(length(limitations)<=2000),
  active boolean not null default true,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_success_at timestamptz,
  last_failure_at timestamptz
);
create unique index data_source_name_unique on propit_ops.data_sources(lower(name));
insert into propit_ops.data_sources(name,source_type,authorized_usage,reliability,limitations,created_by) values
 ('Demonstration data','demonstration','Synthetic records for local acceptance only. Never publish as genuine property information.','demonstration','Synthetic only; excluded from production publication.','00000000-0000-4000-8000-000000000000'),
 ('Manual staff entry','manual_staff','Staff-entered records with independently reviewed source evidence.','unassessed','Record the evidence reference and review status on each import.','00000000-0000-4000-8000-000000000000')
on conflict do nothing;

create table propit_ops.import_jobs (
  id uuid primary key default gen_random_uuid(),
  import_type text not null check(import_type in ('developers','projects','units')),
  source_id uuid not null references propit_ops.data_sources(id),
  filename text not null check(length(filename) between 1 and 255),
  file_checksum text not null check(file_checksum ~ '^[a-f0-9]{64}$'),
  file_bytes integer not null check(file_bytes between 1 and 10485760),
  headers jsonb not null check(jsonb_typeof(headers)='array'),
  row_count integer not null check(row_count between 1 and 5000),
  mapping jsonb not null default '{}' check(jsonb_typeof(mapping)='object'),
  validation_checksum text,
  status text not null default 'uploaded' check(status in ('uploaded','mapping_required','validating','validation_failed','ready_for_review','awaiting_approval','approved','processing','completed','partially_completed','failed','cancelled')),
  revision integer not null default 1 check(revision>0),
  uploaded_by uuid not null,
  approved_by uuid,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  processing_started_at timestamptz,
  completed_at timestamptz,
  total_rows integer not null default 0,
  valid_rows integer not null default 0,
  invalid_rows integer not null default 0,
  duplicate_rows integer not null default 0,
  successful_rows integer not null default 0,
  failed_rows integer not null default 0,
  skipped_rows integer not null default 0,
  error_summary jsonb not null default '[]'
);
create index import_jobs_recent on propit_ops.import_jobs(created_at desc,id desc);
create table propit_ops.import_rows (
  job_id uuid not null references propit_ops.import_jobs(id) on delete cascade,
  row_number integer not null check(row_number between 2 and 5001),
  source_values jsonb not null check(jsonb_typeof(source_values)='object'),
  normalized_values jsonb not null default '{}' check(jsonb_typeof(normalized_values)='object'),
  issues jsonb not null default '[]' check(jsonb_typeof(issues)='array'),
  status text not null default 'mapping_required' check(status in ('mapping_required','ready','invalid','duplicate','processed','failed','skipped')),
  target_id uuid,
  error_message text not null default '' check(length(error_message)<=1000),
  processed_at timestamptz,
  primary key(job_id,row_number)
);
create table propit_ops.source_record_identifiers (
  source_id uuid not null references propit_ops.data_sources(id),
  entity_type text not null check(entity_type in ('developer','project','unit')),
  external_id text not null check(length(btrim(external_id)) between 1 and 200),
  target_id uuid not null,
  import_job_id uuid not null references propit_ops.import_jobs(id),
  original_values jsonb not null default '{}',
  normalized_values jsonb not null default '{}',
  observed_at date,
  imported_by uuid not null,
  imported_at timestamptz not null default now(),
  primary key(source_id,entity_type,external_id),
  unique(import_job_id,entity_type,external_id)
);
create table propit_ops.import_provenance (
  id bigint generated always as identity primary key,
  job_id uuid not null references propit_ops.import_jobs(id),
  row_number integer not null,
  source_id uuid not null references propit_ops.data_sources(id),
  entity_type text not null check(entity_type in ('developer','project','unit')),
  target_id uuid not null,
  source_reference text not null default '',
  original_values jsonb not null,
  normalized_values jsonb not null,
  imported_by uuid not null,
  imported_at timestamptz not null default now(),
  unique(job_id,row_number)
);

create table propit_ops.data_quality_issues (
  id uuid primary key default gen_random_uuid(),
  issue_key text not null unique,
  category text not null check(category in ('completeness','consistency','freshness','validity','publication','provenance')),
  severity text not null check(severity in ('low','medium','high','critical')),
  entity_type text not null check(entity_type in ('developer','project','unit','property','media','source','import')),
  record_id uuid,
  title text not null check(length(title) between 2 and 200),
  evidence jsonb not null default '{}',
  status text not null default 'open' check(status in ('open','under_review','assigned','resolved','dismissed','reopened')),
  assigned_to uuid,
  resolution_notes text not null default '' check(length(resolution_notes)<=2000),
  detected_at timestamptz not null default now(),
  resolved_at timestamptz,
  updated_by uuid,
  updated_at timestamptz not null default now()
);
create index data_quality_issue_queue on propit_ops.data_quality_issues(status,severity,detected_at desc);

alter table propit_ops.data_sources enable row level security;
alter table propit_ops.import_jobs enable row level security;
alter table propit_ops.import_rows enable row level security;
alter table propit_ops.source_record_identifiers enable row level security;
alter table propit_ops.import_provenance enable row level security;
alter table propit_ops.data_quality_issues enable row level security;
revoke all on propit_ops.data_sources,propit_ops.import_jobs,propit_ops.import_rows,propit_ops.source_record_identifiers,propit_ops.import_provenance,propit_ops.data_quality_issues from public,anon,authenticated,service_role;

create function propit_ops.import_workspace(job_key uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid := propit_ops.require_permission('imports.read');
declare result jsonb;
begin
  if job_key is null then
    select jsonb_build_object(
      'sources',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'type',source_type,'active',active,'reliability',reliability,'authorizedUsage',authorized_usage,'lastSuccessAt',last_success_at,'lastFailureAt',last_failure_at) order by name)
        from propit_ops.data_sources),'[]'),
      'jobs',coalesce((select jsonb_agg(jsonb_build_object('id',id,'type',import_type,'filename',filename,'sourceId',source_id,'status',status,'createdAt',created_at,'total',total_rows,'valid',valid_rows,'invalid',invalid_rows,'duplicates',duplicate_rows,'successful',successful_rows,'failed',failed_rows,'skipped',skipped_rows) order by created_at desc,id desc)
        from (select * from propit_ops.import_jobs order by created_at desc,id desc limit 50) j),'[]'),
      'metrics',(select jsonb_build_object('total',count(*),'completed',count(*) filter(where status='completed'),'failed',count(*) filter(where status in ('failed','partially_completed','validation_failed')),'awaitingApproval',count(*) filter(where status='awaiting_approval'),'needsCorrection',count(*) filter(where invalid_rows>0)) from propit_ops.import_jobs)
    ) into result;
    return result;
  end if;
  select jsonb_build_object(
    'job',jsonb_build_object('id',j.id,'type',j.import_type,'sourceId',j.source_id,'filename',j.filename,'checksum',j.file_checksum,'status',j.status,'revision',j.revision,'createdAt',j.created_at,'total',j.total_rows,'valid',j.valid_rows,'invalid',j.invalid_rows,'duplicates',j.duplicate_rows,'successful',j.successful_rows,'failed',j.failed_rows,'skipped',j.skipped_rows,'mapping',j.mapping,'headers',j.headers,'canApprove',j.uploaded_by<>actor and j.status='awaiting_approval'),
    'rows',coalesce((select jsonb_agg(jsonb_build_object('rowNumber',r.row_number,'source',r.source_values,'values',r.normalized_values,'issues',r.issues,'status',r.status,'error',r.error_message,'targetId',r.target_id) order by r.row_number)
      from (select * from propit_ops.import_rows where job_id=j.id order by row_number limit 250) r),'[]')) into result
  from propit_ops.import_jobs j where j.id=job_key;
  if result is null then raise no_data_found; end if;
  return result;
end;
$$;

create function propit_ops.import_create(fields jsonb, raw_rows jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid := propit_ops.require_permission('imports.write');
declare saved uuid := gen_random_uuid();
declare item jsonb;
declare index integer := 0;
declare source_key uuid := (fields->>'sourceId')::uuid;
declare count_rows integer := jsonb_array_length(raw_rows);
begin
  if jsonb_typeof(fields) is distinct from 'object' or jsonb_typeof(raw_rows) is distinct from 'array'
    or count_rows not between 1 and 5000 or (fields->>'fileBytes')::integer not between 1 and 10485760
    or not exists(select 1 from propit_ops.data_sources where id=source_key and active) then raise invalid_parameter_value; end if;
  insert into propit_ops.import_jobs(id,import_type,source_id,filename,file_checksum,file_bytes,headers,row_count,status,uploaded_by,total_rows)
  values(saved,fields->>'type',source_key,btrim(fields->>'filename'),fields->>'checksum',(fields->>'fileBytes')::integer,fields->'headers',count_rows,'mapping_required',actor,count_rows);
  for item in select value from jsonb_array_elements(raw_rows) loop
    index:=index+1;
    if jsonb_typeof(item) is distinct from 'object' then raise invalid_parameter_value; end if;
    insert into propit_ops.import_rows(job_id,row_number,source_values,status) values(saved,index+1,item,'mapping_required');
  end loop;
  return saved;
end;
$$;

create function propit_ops.import_validate(job_key uuid,mapping_fields jsonb,transformed jsonb,validation_hash text,expected_revision integer)
returns integer language plpgsql security definer set search_path='' as $$
declare actor uuid := propit_ops.require_permission('imports.write');
declare job propit_ops.import_jobs;
declare row_item jsonb;
declare row_index integer := 0;
declare issue_count integer := 0;
declare duplicate_count integer := 0;
declare row_key text;
begin
  if jsonb_typeof(mapping_fields) is distinct from 'object' or jsonb_typeof(transformed) is distinct from 'array'
    or length(validation_hash)<>64 or validation_hash !~ '^[a-f0-9]{64}$' then raise invalid_parameter_value; end if;
  select * into strict job from propit_ops.import_jobs where id=job_key for update;
  if job.uploaded_by<>actor or job.revision<>expected_revision or job.status not in ('mapping_required','validation_failed') or jsonb_array_length(transformed)<>job.row_count then
    raise sqlstate 'P0004' using message='Import changed while it was being validated.'; end if;
  update propit_ops.import_rows set normalized_values='{}',issues='[]',status='mapping_required',error_message='' where job_id=job_key;
  for row_item in select value from jsonb_array_elements(transformed) loop
    row_index:=row_index+1;
    if (row_item->>'rowNumber')::integer<>row_index+1 or jsonb_typeof(row_item->'values') is distinct from 'object'
       or jsonb_typeof(row_item->'issues') is distinct from 'array' then raise invalid_parameter_value; end if;
    row_key:=nullif(btrim(row_item#>>'{values,externalId}'),'');
    if row_key is not null and exists(select 1 from propit_ops.source_record_identifiers where source_id=job.source_id and entity_type=case job.import_type when 'developers' then 'developer' when 'projects' then 'project' else 'unit' end and external_id=row_key) then
      row_item:=jsonb_set(row_item,'{issues}',(coalesce(row_item->'issues','[]')||jsonb_build_array(jsonb_build_object('field','external_id','message','This source identifier was imported previously; row will be skipped as an idempotent duplicate.','severity','warning'))));
      duplicate_count:=duplicate_count+1;
    end if;
    if job.import_type='projects' and (row_item#>>'{values,developerId}') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      and not exists(select 1 from propit_ops.developers where id=(row_item#>>'{values,developerId}')::uuid and status<>'archived') then
      row_item:=jsonb_set(row_item,'{issues}',coalesce(row_item->'issues','[]')||jsonb_build_array(jsonb_build_object('field','developer_id','message','The PropIT developer does not exist or is archived.','severity','error')));
    elsif job.import_type='units' and (row_item#>>'{values,projectId}') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      if not exists(select 1 from propit_ops.projects where id=(row_item#>>'{values,projectId}')::uuid and status in ('draft','changes_requested','approved')) then
        row_item:=jsonb_set(row_item,'{issues}',coalesce(row_item->'issues','[]')||jsonb_build_array(jsonb_build_object('field','project_id','message','The PropIT project does not exist or cannot accept inventory.','severity','error')));
      elsif exists(select 1 from propit_ops.project_units where project_id=(row_item#>>'{values,projectId}')::uuid and lower(unit_number)=lower(row_item#>>'{values,unitNumber}'))
        and not (row_key is not null and exists(select 1 from propit_ops.source_record_identifiers where source_id=job.source_id and entity_type='unit' and external_id=row_key)) then
        row_item:=jsonb_set(row_item,'{issues}',coalesce(row_item->'issues','[]')||jsonb_build_array(jsonb_build_object('field','unit_number','message','This unit number already exists in the selected project; review the match before importing.','severity','error')));
      end if;
    end if;
    if row_key is not null and exists(select 1 from propit_ops.import_rows prior where prior.job_id=job_key and prior.row_number<row_index+1 and prior.normalized_values->>'externalId'=row_key) then
      row_item:=jsonb_set(row_item,'{issues}',coalesce(row_item->'issues','[]')||jsonb_build_array(jsonb_build_object('field','external_id','message','This source ID appears more than once in the uploaded file.','severity','error')));
    end if;
    if jsonb_array_length(row_item->'issues')>0 and exists(select 1 from jsonb_array_elements(row_item->'issues') issue where issue->>'severity'='error') then issue_count:=issue_count+1; end if;
    update propit_ops.import_rows set normalized_values=row_item->'values',issues=row_item->'issues',status=case when exists(select 1 from jsonb_array_elements(row_item->'issues') issue where issue->>'severity'='error') then 'invalid' when row_key is not null and exists(select 1 from propit_ops.source_record_identifiers where source_id=job.source_id and entity_type=case job.import_type when 'developers' then 'developer' when 'projects' then 'project' else 'unit' end and external_id=row_key) then 'duplicate' else 'ready' end
      where job_id=job_key and row_number=row_index+1;
  end loop;
  update propit_ops.import_jobs set mapping=mapping_fields,validation_checksum=validation_hash,revision=revision+1,
    valid_rows=job.row_count-issue_count,invalid_rows=issue_count,duplicate_rows=duplicate_count,
    status=case when issue_count=0 then 'awaiting_approval' else 'validation_failed' end,
    error_summary=coalesce((select jsonb_agg(distinct issue->>'message') from propit_ops.import_rows r cross join lateral jsonb_array_elements(r.issues) issue where r.job_id=job_key and issue->>'severity'='error'),'[]')
    where id=job_key returning revision into expected_revision;
  return expected_revision;
end;
$$;

create function propit_ops.import_approve(job_key uuid,expected_revision integer)
returns integer language plpgsql security definer set search_path='' as $$
declare actor uuid := propit_ops.require_permission('imports.approve');
declare job propit_ops.import_jobs;
begin
  select * into strict job from propit_ops.import_jobs where id=job_key for update;
  if job.status<>'awaiting_approval' or job.revision<>expected_revision or job.uploaded_by=actor then raise insufficient_privilege using message='A separate reviewer must approve the validated import.'; end if;
  update propit_ops.import_jobs set status='approved',approved_by=actor,approved_at=now(),revision=revision+1 where id=job_key returning revision into expected_revision;
  return expected_revision;
end;
$$;

create function propit_ops.import_process_batch(job_key uuid,expected_revision integer,batch_limit integer default 100)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid := propit_ops.require_permission('imports.process');
declare job propit_ops.import_jobs;
declare item record;
declare target uuid;
declare tower_key uuid;
declare floor_key uuid;
declare entity text;
declare external text;
declare processed_count integer := 0;
begin
  if batch_limit not between 1 and 100 then raise invalid_parameter_value; end if;
  select * into strict job from propit_ops.import_jobs where id=job_key for update;
  if job.revision<>expected_revision or job.status not in ('approved','processing') or job.approved_by is null or job.approved_by=job.uploaded_by then raise sqlstate 'P0004' using message='Only a separately approved, current import can be processed.'; end if;
  entity:=case job.import_type when 'developers' then 'developer' when 'projects' then 'project' else 'unit' end;
  update propit_ops.import_jobs set status='processing',processing_started_at=coalesce(processing_started_at,now()) where id=job_key;
  for item in select * from propit_ops.import_rows where job_id=job_key and status in ('ready','duplicate') order by row_number limit batch_limit for update loop
    begin
      external:=nullif(btrim(item.normalized_values->>'externalId'),'');
      if item.status='duplicate' and external is not null then
        select target_id into target from propit_ops.source_record_identifiers where source_id=job.source_id and entity_type=entity and external_id=external;
        update propit_ops.import_rows set status='skipped',target_id=target,error_message='Already imported from this source; no duplicate record was created.',processed_at=now() where job_id=job_key and row_number=item.row_number;
        update propit_ops.import_jobs set skipped_rows=skipped_rows+1 where id=job_key;
      else
        if external is not null and exists(select 1 from propit_ops.source_record_identifiers where source_id=job.source_id and entity_type=entity and external_id=external) then
          raise unique_violation using message='Source identifier has already been processed.';
        end if;
        if job.import_type='developers' then
          target:=propit_ops.catalog_write('developer','create',null,null,jsonb_build_object('name',item.normalized_values->>'name','legalName',item.normalized_values->>'legalName','website',coalesce(item.normalized_values->>'website',''),'description',coalesce(item.normalized_values->>'description','')));
        elsif job.import_type='projects' then
          target:=propit_ops.catalog_write('project','create',null,null,jsonb_build_object('developerId',item.normalized_values->>'developerId','name',item.normalized_values->>'name','locality',item.normalized_values->>'locality','regulatoryReference',coalesce(item.normalized_values->>'regulatoryReference',''),'description',coalesce(item.normalized_values->>'description','')));
        else
          select id into tower_key from propit_ops.project_towers where project_id=(item.normalized_values->>'projectId')::uuid and lower(name)=lower(item.normalized_values->>'towerName');
          if tower_key is null then perform propit_ops.inventory_write((item.normalized_values->>'projectId')::uuid,'tower',jsonb_build_object('name',item.normalized_values->>'towerName'));
            select id into strict tower_key from propit_ops.project_towers where project_id=(item.normalized_values->>'projectId')::uuid and lower(name)=lower(item.normalized_values->>'towerName'); end if;
          select id into floor_key from propit_ops.project_floors where tower_id=tower_key and floor_number=(item.normalized_values->>'floorNumber')::integer;
          if floor_key is null then perform propit_ops.inventory_write((item.normalized_values->>'projectId')::uuid,'floor',jsonb_build_object('towerId',tower_key,'floorNumber',item.normalized_values->>'floorNumber'));
            select id into strict floor_key from propit_ops.project_floors where tower_id=tower_key and floor_number=(item.normalized_values->>'floorNumber')::integer; end if;
          if exists(select 1 from propit_ops.project_units where project_id=(item.normalized_values->>'projectId')::uuid and lower(unit_number)=lower(item.normalized_values->>'unitNumber')) then
            raise unique_violation using message='A unit with this number already exists in the project.';
          end if;
          perform propit_ops.inventory_write((item.normalized_values->>'projectId')::uuid,'unit',jsonb_build_object('floorId',floor_key,'unitNumber',item.normalized_values->>'unitNumber','configuration',item.normalized_values->>'configuration','carpetSqft',item.normalized_values->>'carpetSqft'));
          select id into strict target from propit_ops.project_units where project_id=(item.normalized_values->>'projectId')::uuid and floor_id=floor_key and lower(unit_number)=lower(item.normalized_values->>'unitNumber');
          perform propit_ops.inventory_write((item.normalized_values->>'projectId')::uuid,'observation',jsonb_build_object('unitId',target,'observedOn',item.normalized_values->>'observedOn','availability',item.normalized_values->>'availability','askingPrice',item.normalized_values->>'askingPrice','source',item.normalized_values->>'source'));
        end if;
        if external is not null then insert into propit_ops.source_record_identifiers(source_id,entity_type,external_id,target_id,import_job_id,original_values,normalized_values,observed_at,imported_by)
          values(job.source_id,entity,external,target,item.job_id,item.source_values,item.normalized_values,nullif(item.normalized_values->>'observedOn','')::date,actor); end if;
        insert into propit_ops.import_provenance(job_id,row_number,source_id,entity_type,target_id,source_reference,original_values,normalized_values,imported_by)
          values(job_key,item.row_number,job.source_id,entity, target,coalesce(item.normalized_values->>'sourceReference',''),item.source_values,item.normalized_values,actor);
        update propit_ops.import_rows set status='processed',target_id=target,error_message='',processed_at=now() where job_id=job_key and row_number=item.row_number;
        update propit_ops.import_jobs set successful_rows=successful_rows+1 where id=job_key;
      end if;
    exception when others then
      update propit_ops.import_rows set status='failed',error_message=left(sqlerrm,1000),processed_at=now() where job_id=job_key and row_number=item.row_number;
      update propit_ops.import_jobs set failed_rows=failed_rows+1 where id=job_key;
    end;
    processed_count:=processed_count+1;
  end loop;
  if not exists(select 1 from propit_ops.import_rows where job_id=job_key and status in ('ready','duplicate')) then
    update propit_ops.import_jobs set status=case when failed_rows=0 then 'completed' when successful_rows+skipped_rows>0 then 'partially_completed' else 'failed' end,
      completed_at=now() where id=job_key;
    update propit_ops.data_sources set last_success_at=case when (select failed_rows from propit_ops.import_jobs where id=job_key)=0 then now() else last_success_at end,
      last_failure_at=case when (select failed_rows from propit_ops.import_jobs where id=job_key)>0 then now() else last_failure_at end,updated_at=now() where id=job.source_id;
  end if;
  return jsonb_build_object('processed',processed_count,'status',(select status from propit_ops.import_jobs where id=job_key),
    'successful',(select successful_rows from propit_ops.import_jobs where id=job_key),'failed',(select failed_rows from propit_ops.import_jobs where id=job_key),'skipped',(select skipped_rows from propit_ops.import_jobs where id=job_key));
end;
$$;

create function propit_ops.import_source_rows(job_key uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid := propit_ops.require_permission('imports.write');
declare result jsonb;
begin
  select jsonb_build_object('type',j.import_type,'headers',j.headers,'rows',coalesce(jsonb_agg(r.source_values order by r.row_number),'[]')) into result
    from propit_ops.import_jobs j left join propit_ops.import_rows r on r.job_id=j.id
    where j.id=job_key and j.uploaded_by=actor and j.status in ('mapping_required','validation_failed')
    group by j.id,j.import_type,j.headers;
  if result is null then raise no_data_found; end if;
  return result;
end;
$$;

create function propit_ops.data_sources_read()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid := propit_ops.require_permission('sources.read');
declare result jsonb;
begin
  select jsonb_build_object('sources',coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'type',source_type,'organization',responsible_organization,
    'authorizedUsage',authorized_usage,'url',reference_url,'reliability',reliability,'frequency',refresh_frequency,'limitations',limitations,'active',active,
    'lastSuccessAt',last_success_at,'lastFailureAt',last_failure_at) order by active desc,name),'[]'))
  into result from propit_ops.data_sources;
  return result;
end;
$$;

create function propit_ops.data_source_write(fields jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid := propit_ops.require_permission('sources.write');
declare saved uuid;
begin
  if jsonb_typeof(fields) is distinct from 'object' then raise invalid_parameter_value; end if;
  if fields->>'operation'='create' then
    insert into propit_ops.data_sources(name,source_type,responsible_organization,authorized_usage,reference_url,reliability,refresh_frequency,limitations,created_by)
    values(btrim(fields->>'name'),fields->>'type',coalesce(btrim(fields->>'organization'),''),btrim(fields->>'authorizedUsage'),nullif(btrim(fields->>'url'),''),
      coalesce(fields->>'reliability','unassessed'),coalesce(fields->>'frequency','manual'),coalesce(btrim(fields->>'limitations'),''),actor) returning id into saved;
  elsif fields->>'operation'='set_active' then
    update propit_ops.data_sources set active=(fields->>'active')::boolean,updated_at=now() where id=(fields->>'id')::uuid returning id into strict saved;
  else raise invalid_parameter_value; end if;
  return saved;
end;
$$;

create function propit_ops.data_quality_read()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid := propit_ops.require_permission('quality.read');
begin
  return jsonb_build_object(
    'metrics',jsonb_build_object(
      'developers', (select count(*) from propit_ops.developers),
      'projects', (select count(*) from propit_ops.projects),
      'units', (select count(*) from propit_ops.project_units),
      'staleInventory', (select count(*) from propit_ops.project_units u where not exists(select 1 from propit_ops.unit_observations o where o.unit_id=u.id and o.observed_on >= (now() at time zone 'Asia/Kolkata')::date-30)),
      'missingDeveloperSource', (select count(*) from propit_ops.developers d where not exists(select 1 from propit_ops.source_record_identifiers s where s.entity_type='developer' and s.target_id=d.id)),
      'openIssues', (select count(*) from propit_ops.data_quality_issues where status in ('open','under_review','assigned')),
      'resolvedIssues', (select count(*) from propit_ops.data_quality_issues where status in ('resolved','dismissed')),
      'failedImports', (select count(*) from propit_ops.import_jobs where status in ('failed','partially_completed','validation_failed'))
    ),
    'issues',coalesce((select jsonb_agg(jsonb_build_object('id',id,'key',issue_key,'category',category,'severity',severity,'entityType',entity_type,'recordId',record_id,'title',title,'evidence',evidence,'status',status,'detectedAt',detected_at,'notes',resolution_notes) order by case severity when 'critical' then 0 when 'high' then 1 when 'medium' then 2 else 3 end,detected_at desc) from (select * from propit_ops.data_quality_issues order by detected_at desc limit 200) q),'[]')
  );
end;
$$;

create function propit_ops.data_quality_scan()
returns integer language plpgsql security definer set search_path='' as $$
declare actor uuid := propit_ops.require_permission('quality.resolve');
declare inserted_count integer;
begin
  insert into propit_ops.data_quality_issues(issue_key,category,severity,entity_type,record_id,title,evidence)
  select 'project-missing-rera:'||p.id,'completeness','low','project',p.id,'Project has no regulatory reference',jsonb_build_object('project',p.name,'locality',p.locality)
    from propit_ops.projects p where p.status<>'archived' and nullif(btrim(p.regulatory_reference),'') is null
  on conflict(issue_key) do update set status=case when data_quality_issues.status in ('resolved','dismissed') then 'reopened' else data_quality_issues.status end,detected_at=now(),updated_at=now();
  get diagnostics inserted_count = row_count;
  insert into propit_ops.data_quality_issues(issue_key,category,severity,entity_type,record_id,title,evidence)
  select 'unit-stale:'||u.id,'freshness','medium','unit',u.id,'Unit inventory has no observation in the last 30 days',jsonb_build_object('unitNumber',u.unit_number,'projectId',u.project_id)
    from propit_ops.project_units u where not exists(select 1 from propit_ops.unit_observations o where o.unit_id=u.id and o.observed_on >= (now() at time zone 'Asia/Kolkata')::date-30)
  on conflict(issue_key) do update set status=case when data_quality_issues.status in ('resolved','dismissed') then 'reopened' else data_quality_issues.status end,detected_at=now(),updated_at=now();
  get diagnostics inserted_count = row_count;
  update propit_ops.data_quality_issues q set status='resolved',resolution_notes='Condition cleared during the latest database scan.',resolved_at=now(),updated_by=actor,updated_at=now()
    where q.status in ('open','under_review','assigned','reopened') and q.issue_key like 'project-missing-rera:%'
      and exists(select 1 from propit_ops.projects p where p.id=q.record_id and p.status<>'archived' and nullif(btrim(p.regulatory_reference),'') is not null);
  update propit_ops.data_quality_issues q set status='resolved',resolution_notes='Condition cleared during the latest database scan.',resolved_at=now(),updated_by=actor,updated_at=now()
    where q.status in ('open','under_review','assigned','reopened') and q.issue_key like 'unit-stale:%'
      and exists(select 1 from propit_ops.project_units u where u.id=q.record_id and exists(select 1 from propit_ops.unit_observations o where o.unit_id=u.id and o.observed_on >= (now() at time zone 'Asia/Kolkata')::date-30));
  return inserted_count;
end;
$$;

create function propit_ops.data_quality_resolve(issue_key_arg text,status_arg text,notes_arg text,assignee uuid default null)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid := propit_ops.require_permission('quality.resolve');
begin
  if status_arg not in ('under_review','assigned','resolved','dismissed','reopened') or length(btrim(coalesce(notes_arg,'')))<4 then raise invalid_parameter_value; end if;
  update propit_ops.data_quality_issues set status=status_arg,assigned_to=coalesce(assignee,assigned_to),resolution_notes=btrim(notes_arg),resolved_at=case when status_arg in ('resolved','dismissed') then now() else null end,updated_by=actor,updated_at=now()
    where issue_key=issue_key_arg;
  if not found then raise no_data_found; end if;
end;
$$;

create function public.admin_import_workspace(job_key uuid default null) returns jsonb language sql stable security invoker set search_path='' as $$ select propit_ops.import_workspace(job_key); $$;
create function public.admin_import_create(fields jsonb,raw_rows jsonb) returns uuid language sql security invoker set search_path='' as $$ select propit_ops.import_create(fields,raw_rows); $$;
create function public.admin_import_validate(job_key uuid,mapping_fields jsonb,transformed jsonb,validation_hash text,expected_revision integer) returns integer language sql security invoker set search_path='' as $$ select propit_ops.import_validate(job_key,mapping_fields,transformed,validation_hash,expected_revision); $$;
create function public.admin_import_source_rows(job_key uuid) returns jsonb language sql stable security invoker set search_path='' as $$ select propit_ops.import_source_rows(job_key); $$;
create function public.admin_import_approve(job_key uuid,expected_revision integer) returns integer language sql security invoker set search_path='' as $$ select propit_ops.import_approve(job_key,expected_revision); $$;
create function public.admin_import_process_batch(job_key uuid,expected_revision integer,batch_limit integer default 100) returns jsonb language sql security invoker set search_path='' as $$ select propit_ops.import_process_batch(job_key,expected_revision,batch_limit); $$;
create function public.admin_data_sources_read() returns jsonb language sql stable security invoker set search_path='' as $$ select propit_ops.data_sources_read(); $$;
create function public.admin_data_source_write(fields jsonb) returns uuid language sql security invoker set search_path='' as $$ select propit_ops.data_source_write(fields); $$;
create function public.admin_data_quality_read() returns jsonb language sql stable security invoker set search_path='' as $$ select propit_ops.data_quality_read(); $$;
create function public.admin_data_quality_scan() returns integer language sql security invoker set search_path='' as $$ select propit_ops.data_quality_scan(); $$;
create function public.admin_data_quality_resolve(issue_key_arg text,status_arg text,notes_arg text,assignee uuid default null) returns void language sql security invoker set search_path='' as $$ select propit_ops.data_quality_resolve(issue_key_arg,status_arg,notes_arg,assignee); $$;

revoke all on function propit_ops.import_workspace(uuid),propit_ops.import_create(jsonb,jsonb),propit_ops.import_validate(uuid,jsonb,jsonb,text,integer),propit_ops.import_source_rows(uuid),propit_ops.import_approve(uuid,integer),propit_ops.import_process_batch(uuid,integer,integer),propit_ops.data_sources_read(),propit_ops.data_source_write(jsonb),propit_ops.data_quality_read(),propit_ops.data_quality_scan(),propit_ops.data_quality_resolve(text,text,text,uuid) from public,anon,authenticated,service_role;
grant execute on function propit_ops.import_workspace(uuid),propit_ops.import_create(jsonb,jsonb),propit_ops.import_validate(uuid,jsonb,jsonb,text,integer),propit_ops.import_source_rows(uuid),propit_ops.import_approve(uuid,integer),propit_ops.import_process_batch(uuid,integer,integer),propit_ops.data_sources_read(),propit_ops.data_source_write(jsonb),propit_ops.data_quality_read(),propit_ops.data_quality_scan(),propit_ops.data_quality_resolve(text,text,text,uuid) to authenticated;
revoke all on function public.admin_import_workspace(uuid),public.admin_import_create(jsonb,jsonb),public.admin_import_validate(uuid,jsonb,jsonb,text,integer),public.admin_import_source_rows(uuid),public.admin_import_approve(uuid,integer),public.admin_import_process_batch(uuid,integer,integer),public.admin_data_sources_read(),public.admin_data_source_write(jsonb),public.admin_data_quality_read(),public.admin_data_quality_scan(),public.admin_data_quality_resolve(text,text,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.admin_import_workspace(uuid),public.admin_import_create(jsonb,jsonb),public.admin_import_validate(uuid,jsonb,jsonb,text,integer),public.admin_import_source_rows(uuid),public.admin_import_approve(uuid,integer),public.admin_import_process_batch(uuid,integer,integer),public.admin_data_sources_read(),public.admin_data_source_write(jsonb),public.admin_data_quality_read(),public.admin_data_quality_scan(),public.admin_data_quality_resolve(text,text,text,uuid) to authenticated;

commit;
