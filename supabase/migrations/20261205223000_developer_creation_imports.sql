begin;

create table propit_ops.developer_import_record_keys (
  organization_id uuid not null references propit_ops.organizations(id),
  kind text not null check(kind in ('project','unit')),
  external_id text not null,
  project_id uuid not null references propit_ops.projects(id),
  unit_id uuid references propit_ops.project_units(id),
  submission_id uuid not null references propit_ops.developer_submissions(id),
  primary key(organization_id,kind,external_id),
  check ((kind='unit')=(unit_id is not null))
);
alter table propit_ops.developer_import_record_keys enable row level security;
revoke all on propit_ops.developer_import_record_keys from public,anon,authenticated,service_role;

create function propit_ops.developer_creation_preview(org_id uuid, project_key uuid, request jsonb)
returns jsonb language plpgsql stable set search_path='' as $$
declare
  mode text:=request->>'mode';
  creating_project boolean:=mode='csv_projects';
  provenance jsonb:=request->'csv';
  developer_key uuid;
  row_data jsonb;
  details jsonb;
  floor_key uuid;
  row_name text;
  external_key text;
  natural_key text;
  seen_names text[]:='{}';
  seen_source text[]:='{}';
  reason text;
  accepted jsonb:='[]';
  errors jsonb:='[]';
  result_row jsonb;
begin
  if mode not in ('csv_projects','csv_units') or creating_project<>(project_key is null)
    or not propit_ops.developer_project_scope(org_id,project_key)
    or not propit_ops.developer_has_permission(org_id,case when creating_project then 'projects.submit' else 'inventory.submit' end)
    or (not creating_project and not exists(select 1 from propit_ops.projects p where p.id=project_key and p.status='approved'))
    then raise insufficient_privilege; end if;
  if jsonb_typeof(request->'csvRows') is distinct from 'array' or jsonb_typeof(provenance) is distinct from 'object'
    or coalesce(provenance->>'sha256','') !~ '^[a-f0-9]{64}$' or length(coalesce(provenance->>'filename','')) not between 1 and 180
    or jsonb_array_length(request->'csvRows') not between 1 and 200
    then raise invalid_parameter_value; end if;
  provenance:=jsonb_build_object('filename',provenance->>'filename','sha256',provenance->>'sha256');
  select developer_id into strict developer_key from propit_ops.organizations where id=org_id;
  for row_data in select value from jsonb_array_elements(request->'csvRows') loop
    external_key:=nullif(lower(btrim(row_data->>'externalId')),'');
    reason:=null;
    begin
      if length(external_key)>160 or length(btrim(coalesce(row_data->>'sourceReference',''))) not between 2 and 240 then
        raise invalid_parameter_value;
      end if;
      if creating_project then
        row_name:=btrim(row_data->>'name');
        natural_key:=lower(row_name);
        if length(coalesce(row_name,'')) not between 2 and 160 or length(btrim(coalesce(row_data->>'locality',''))) not between 2 and 160
          or length(coalesce(row_data->>'description',''))>2000 or length(coalesce(row_data->>'regulatoryReference',''))>120
          then raise invalid_parameter_value; end if;
        details:=propit_ops.validate_project_public_details(coalesce(row_data->'publicDetails','{}')||
          jsonb_build_object('sourceReference',btrim(row_data->>'sourceReference')));
        if (details->>'observedOn')::date>(now() at time zone 'Asia/Kolkata')::date then raise invalid_parameter_value; end if;
        if exists(select 1 from propit_ops.projects p where p.developer_id=developer_key and lower(p.name)=natural_key) then
          reason:='A project with this name already exists.';
        end if;
        result_row:=jsonb_build_object('name',row_name,'locality',btrim(row_data->>'locality'),'description',row_data->>'description',
          'regulatoryReference',row_data->>'regulatoryReference','publicDetails',details);
      else
        row_name:=btrim(row_data->>'unitNumber');
        floor_key:=null;
        select f.id into floor_key from propit_ops.project_floors f
          join propit_ops.project_towers t on t.id=f.tower_id and t.project_id=f.project_id
          where f.project_id=project_key and lower(t.name)=lower(btrim(row_data->>'towerName'))
            and f.floor_number=(row_data->>'floorNumber')::integer;
        natural_key:=floor_key::text||':'||lower(row_name);
        if floor_key is null then
          reason:='The referenced tower and floor must already exist in this project.';
        elsif exists(select 1 from propit_ops.project_units u where u.project_id=project_key and u.floor_id=floor_key
          and lower(u.unit_number)=lower(row_name)) then
          reason:='This unit already exists on the selected floor.';
        end if;
        if length(coalesce(row_name,'')) not between 1 and 80
          or length(btrim(coalesce(row_data->>'configuration',''))) not between 1 and 100
          or coalesce((row_data->>'carpetSqft')::numeric,0) not between 0.01 and 1000000
          or (row_data->>'builtUpSqft')::numeric not between 0.01 and 1000000
          or (row_data->>'saleableSqft')::numeric not between 0.01 and 1000000
          or coalesce((row_data->>'askingPrice')::numeric,0) not between 0.01 and 100000000000
          or coalesce(row_data->>'availability','') not in ('available','reserved','sold','rented','blocked','under_negotiation','unconfirmed')
          or coalesce((row_data->>'observedOn')::date,date '0001-01-01') not between date '1900-01-01' and (now() at time zone 'Asia/Kolkata')::date
          then raise invalid_parameter_value; end if;
        result_row:=jsonb_build_object('unitNumber',row_name,'floorId',floor_key,'configuration',btrim(row_data->>'configuration'),
          'carpetSqft',(row_data->>'carpetSqft')::numeric,'builtUpSqft',(row_data->>'builtUpSqft')::numeric,
          'saleableSqft',(row_data->>'saleableSqft')::numeric,'originalAreaValue',(row_data->>'originalAreaValue')::numeric,
          'originalAreaUnit',row_data->>'originalAreaUnit','askingPrice',(row_data->>'askingPrice')::numeric,
          'availability',row_data->>'availability','observedOn',(row_data->>'observedOn')::date,'source',btrim(row_data->>'sourceReference'));
      end if;
      if natural_key=any(seen_names) or (external_key is not null and external_key=any(seen_source)) then
        reason:='Duplicate project, unit or external ID in this file.';
      elsif external_key is not null and exists(select 1 from propit_ops.developer_import_record_keys k
        where k.organization_id=org_id and k.kind=case when creating_project then 'project' else 'unit' end and k.external_id=external_key) then
        reason:='An applied import already uses this external ID.';
      end if;
      if natural_key is not null then seen_names:=array_append(seen_names,natural_key); end if;
      if external_key is not null then seen_source:=array_append(seen_source,external_key); end if;
    exception when data_exception then
      reason:='Check required fields, measurement, source and date values.';
    end;
    if reason is null then
      accepted:=accepted||jsonb_build_array(result_row||jsonb_build_object('rowNumber',row_data->'rowNumber',
        'externalId',external_key,'sourceReference',btrim(row_data->>'sourceReference')));
    else
      errors:=errors||jsonb_build_array(jsonb_build_object('rowNumber',row_data->'rowNumber','reason',reason));
    end if;
  end loop;
  return jsonb_build_object('projectId',project_key,'mode',mode,'selected',jsonb_array_length(request->'csvRows'),
    'rows',accepted,'errors',errors,'csv',provenance,'checksum',md5(jsonb_build_array(org_id,project_key,mode,accepted,errors,provenance)::text));
end;
$$;

create function propit_ops.apply_developer_creation_batch(item propit_ops.developer_submissions, fields jsonb)
returns jsonb language plpgsql set search_path='' as $$
declare
  creating_project boolean:=fields->>'mode'='csv_projects';
  developer_key uuid;
  project_key uuid:=item.target_id;
  unit_key uuid;
  floor_key uuid;
  row_data jsonb;
  external_key text;
  records jsonb:='[]';
  project_ids uuid[]:='{}';
  unit_ids uuid[]:='{}';
begin
  select developer_id into strict developer_key from propit_ops.organizations where id=item.organization_id;
  for row_data in select value from jsonb_array_elements(fields->'rows') loop
    external_key:=row_data->>'externalId';
    if creating_project then
      project_key:=propit_ops.catalog_write('project','create',null,null,row_data||jsonb_build_object('developerId',developer_key));
      project_ids:=array_append(project_ids,project_key);
      unit_key:=null;
    else
      floor_key:=(row_data->>'floorId')::uuid;
      perform 1 from propit_ops.project_floors f where f.id=floor_key and f.project_id=project_key for share;
      if not found then raise sqlstate 'P0004'; end if;
      perform propit_ops.admin_inventory_write_with_areas(project_key,'unit',row_data);
      select id into strict unit_key from propit_ops.project_units u where u.project_id=project_key and u.floor_id=floor_key
        and lower(u.unit_number)=lower(row_data->>'unitNumber');
      perform propit_ops.inventory_write(project_key,'observation',row_data||jsonb_build_object('unitId',unit_key));
      unit_ids:=array_append(unit_ids,unit_key);
    end if;
    if external_key is not null then
      insert into propit_ops.developer_import_record_keys(organization_id,kind,external_id,project_id,unit_id,submission_id)
        values(item.organization_id,case when creating_project then 'project' else 'unit' end,external_key,project_key,unit_key,item.id);
    end if;
    records:=records||jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('rowNumber',row_data->'rowNumber','projectId',project_key,'unitId',unit_key)));
  end loop;
  return jsonb_build_object('projectId',item.target_id,'projectIds',to_jsonb(project_ids),'unitIds',to_jsonb(unit_ids),
    'records',records,'reviewRequired',creating_project);
end;
$$;

revoke all on function propit_ops.developer_creation_preview(uuid,uuid,jsonb),
  propit_ops.apply_developer_creation_batch(propit_ops.developer_submissions,jsonb) from public,anon,authenticated,service_role;

create or replace function propit_ops.bulk_inventory_preview(org_id uuid, project_key uuid, request jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  mode text:=request->>'mode';
  basis text:=request->>'measurementBasis';
  configuration_change text:=nullif(btrim(request->>'configuration'),'');
  area_field text;
  metadata_change jsonb;
  adjustment numeric;
  observed date;
  source text:=btrim(request->>'source');
  unit_key uuid;
  current_values jsonb;
  proposed numeric;
  reason text;
  rows jsonb:='[]';
  errors jsonb:='[]';
  selected integer;
begin
  if mode in ('csv_projects','csv_units') then return propit_ops.developer_creation_preview(org_id,project_key,request); end if;
  if project_key is null or not propit_ops.developer_project_scope(org_id,project_key)
     or not exists(select 1 from propit_ops.projects p where p.id=project_key and p.status='approved')
     or not propit_ops.developer_has_permission(org_id,case when mode in ('availability','csv_availability') then 'availability.submit' when mode='metadata' then 'inventory.submit' else 'pricing.submit' end)
    then raise insufficient_privilege; end if;
  if mode in ('csv_price','csv_availability') then return propit_ops.csv_inventory_preview(org_id,project_key,request); end if;
  if mode is null or mode not in ('availability','fixed','per_sqft','percent','adjustment','metadata')
    or jsonb_typeof(request->'unitIds') is distinct from 'array'
    or coalesce(request->>'observedOn','') !~ '^\d{4}-\d{2}-\d{2}$'
    or source is null or length(source) not between 2 and 240 then raise invalid_parameter_value; end if;
  selected:=jsonb_array_length(request->'unitIds');
  observed:=(request->>'observedOn')::date;
  if selected not between 1 and 200
    or observed not between date '1900-01-01' and (now() at time zone 'Asia/Kolkata')::date
    or selected<>(select count(distinct v::uuid) from jsonb_array_elements_text(request->'unitIds') v)
    then raise invalid_parameter_value; end if;
  if mode='availability' then
    if coalesce(request->>'availability','') not in ('available','reserved','sold','rented','blocked','under_negotiation','unconfirmed')
      then raise invalid_parameter_value; end if;
  elsif mode='metadata' then
    area_field:=case basis when 'carpet' then 'carpetSqft' when 'built_up' then 'builtUpSqft'
      when 'super_built_up' then 'superBuiltUpSqft' when 'saleable' then 'saleableSqft' when 'plot' then 'plotSqft' end;
    if length(configuration_change)>100 or (configuration_change is null and request->'value' is null)
      then raise invalid_parameter_value; end if;
    metadata_change:=jsonb_strip_nulls(jsonb_build_object('configuration',configuration_change));
    if request ? 'value' then
      if area_field is null or jsonb_typeof(request->'value') is distinct from 'number' or (request->>'value')::numeric not between 0.01 and 1000000
        then raise invalid_parameter_value; end if;
      metadata_change:=metadata_change||jsonb_build_object(area_field,round((request->>'value')::numeric,2));
    end if;
  else
    if jsonb_typeof(request->'value') is distinct from 'number' then raise invalid_parameter_value; end if;
    adjustment:=(request->>'value')::numeric;
    if abs(adjustment)>100000000000 or (mode='percent' and adjustment not between -99.99 and 1000)
      or (mode in ('fixed','per_sqft') and adjustment<=0)
      or (mode='per_sqft' and coalesce(basis,'') not in ('carpet','built_up','super_built_up','saleable','plot'))
      then raise invalid_parameter_value; end if;
  end if;

  for unit_key in select v::uuid from jsonb_array_elements_text(request->'unitIds') v order by v::uuid loop
    current_values:=propit_ops.observation_state(project_key,unit_key);
    proposed:=case mode
      when 'fixed' then adjustment
      when 'per_sqft' then adjustment*(current_values->>basis)::numeric
      when 'percent' then (current_values->>'askingPrice')::numeric*(1+adjustment/100)
      when 'adjustment' then (current_values->>'askingPrice')::numeric+adjustment
      else (current_values->>'askingPrice')::numeric end;
    reason:=case when current_values is null then 'Unit is unavailable in this project'
      when mode<>'metadata' and observed<(current_values->>'observedOn')::date then 'A more recent observation already exists'
      when mode<>'metadata' and (proposed is null or round(proposed,2) not between 0.01 and 100000000000) then 'A valid price or area measurement is required'
      end;
    if reason is not null then
      errors:=errors||jsonb_build_array(jsonb_build_object('unitId',unit_key,'reason',reason));
    elsif mode='metadata' then
      rows:=rows||jsonb_build_array(jsonb_build_object('unitId',unit_key,'current',current_values,'changes',metadata_change,
        'source',source,'observedOn',observed));
    else
      rows:=rows||jsonb_build_array(jsonb_build_object('unitId',unit_key,'current',current_values,
        'askingPrice',round(proposed,2),'price',case when mode='per_sqft' then adjustment else round(proposed,2) end,
        'priceBasis',case when mode='per_sqft' then 'per_sqft' else 'total' end,
        'measurementBasis',case when mode='per_sqft' then basis end,'currency','INR',
        'availability',case when mode='availability' then request->>'availability' end,
        'observedOn',observed,'source',source));
    end if;
  end loop;
  return jsonb_build_object('projectId',project_key,'mode',mode,'selected',selected,'rows',rows,'errors',errors,
    'checksum',md5(jsonb_build_array(org_id,project_key,mode,rows,errors)::text));
end;
$$;

create or replace function propit_ops.developer_submission_write(org_id uuid, submission_id uuid, expected_revision integer, kind text, payload jsonb, operation text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare actor uuid:=auth.uid(); item propit_ops.developer_submissions; next_revision integer; digest text; project_key uuid; preview jsonb; asset_version integer;
begin
  if actor is null or not propit_ops.developer_has_permission(org_id,case when kind='bulk_inventory' and payload->>'mode'='csv_projects' then 'projects.submit' when kind='bulk_inventory' and payload->>'mode'='csv_units' then 'inventory.submit' when kind='bulk_inventory' and payload->>'mode' in ('availability','csv_availability') then 'availability.submit' when kind='bulk_inventory' and payload->>'mode'='metadata' then 'inventory.submit' when kind='bulk_inventory' then 'pricing.submit' when kind='company_profile' then 'organization.update' when kind in ('project','project_revision') then 'projects.submit' when kind in ('price_observation') then 'pricing.submit' when kind in ('availability_observation') then 'availability.submit' when kind in ('media') then 'media.submit' when kind in ('document') then 'documents.submit' when kind in ('import') then 'inventory.submit' else 'inventory.submit' end)
    or jsonb_typeof(payload) is distinct from 'object' or operation is null or operation not in ('save','submit','cancel') then raise insufficient_privilege; end if;
  if kind not in ('company_profile','project','project_revision','unit','inventory_revision','price_observation','availability_observation','property_draft','media','document','import','bulk_inventory') then raise invalid_parameter_value; end if;
  project_key:=nullif(payload->>'projectId','')::uuid;
  if (kind='project_revision' and project_key is null and operation<>'cancel')
    or (operation<>'cancel' and not propit_ops.developer_project_scope(org_id,project_key))
    or (operation<>'cancel' and nullif(payload->>'unitId','') is not null and not exists (
      select 1 from propit_ops.project_units u where u.id=(payload->>'unitId')::uuid and u.project_id=project_key
    )) then raise insufficient_privilege; end if;
  if operation<>'cancel' and kind in ('price_observation','availability_observation') then
    if project_key is null or nullif(payload->>'unitId','') is null
      or coalesce(payload->>'observedOn','') !~ '^\d{4}-\d{2}-\d{2}$'
      or (payload->>'observedOn')::date not between date '1900-01-01' and (now() at time zone 'Asia/Kolkata')::date
      or length(btrim(coalesce(payload->>'source',''))) not between 2 and 240
      then raise invalid_parameter_value; end if;
    if kind='price_observation' and (
      jsonb_typeof(payload->'price') is distinct from 'number' or (payload->>'price')::numeric not between 0.01 and 100000000000
      or payload->>'currency' is distinct from 'INR'
      or coalesce(payload->>'priceBasis','') not in ('total','per_sqft')
      or (payload->>'priceBasis'='per_sqft' and coalesce(payload->>'measurementBasis','') not in ('carpet','built_up','super_built_up','saleable','plot'))
    ) then raise invalid_parameter_value; end if;
    if kind='availability_observation' and coalesce(payload->>'availability','') not in
      ('available','reserved','sold','rented','blocked','under_negotiation','unconfirmed')
      then raise invalid_parameter_value; end if;
  end if;
  if operation<>'cancel' and kind in ('media','document') then
    select a.current_version into asset_version from propit_ops.media_assets a
    where a.id=nullif(payload->>'assetId','')::uuid and a.organization_id=org_id and a.archived_at is null
      and a.processing_status='ready'
      and (kind='document')=(a.category in ('verification_document','business_document','supporting_document'))
      and exists (
        select 1 from propit_ops.media_links linked
        join propit_ops.organizations org on org.id=org_id
        left join propit_ops.properties listing on linked.target_type='property' and listing.id=linked.target_id
        where linked.asset_id=a.id and (
          (project_key is not null and ((linked.target_type='project' and linked.target_id=project_key)
            or listing.project_id=project_key))
          or (project_key is null and linked.target_type='developer' and linked.target_id=org.developer_id)
        )
      );
    if not found then raise insufficient_privilege; end if;
    payload:=jsonb_build_object('assetId',payload->>'assetId','projectId',project_key,'assetVersion',asset_version,
      'note',left(btrim(coalesce(payload->>'note','')),1000));
  end if;
  if kind='bulk_inventory' and operation<>'cancel' then
    preview:=propit_ops.bulk_inventory_preview(org_id,project_key,payload);
    if preview->>'checksum' is distinct from payload->>'previewChecksum' or jsonb_array_length(preview->'errors')<>0
      then raise sqlstate 'P0004'; end if;
    payload:=jsonb_build_object('projectId',project_key,'mode',preview->>'mode','rows',preview->'rows','csv',preview->'csv');
  end if;
  if submission_id is null then
    if operation='cancel' then raise invalid_parameter_value; end if;
    insert into propit_ops.developer_submissions(organization_id,submission_type,submitted_by,status,target_id)
      values(org_id,kind,actor,'draft',project_key) returning * into item;
    insert into propit_ops.developer_submission_events(submission_id,organization_id,actor_id,action,revision)
      values(item.id,org_id,actor,'created',item.revision);
  else
    select * into item from propit_ops.developer_submissions where id=submission_id and organization_id=org_id for update;
    if not found or item.revision is distinct from expected_revision or item.submission_type<>kind
      or item.submitted_by<>actor or not propit_ops.developer_project_scope(org_id,item.target_id)
      or (operation<>'cancel' and item.target_id is distinct from project_key) then raise insufficient_privilege; end if;
    if operation='cancel' then
      if item.status not in ('draft','submitted','changes_requested') then raise sqlstate 'P0004'; end if;
      update propit_ops.developer_submissions set status='cancelled',revision=revision+1,updated_at=now() where id=item.id returning * into item;
      insert into propit_ops.developer_submission_versions(submission_id,revision,payload,checksum,submitted_by)
        select item.id,item.revision,v.payload,v.checksum,v.submitted_by from propit_ops.developer_submission_versions v
        where v.submission_id=item.id and v.revision=item.revision-1;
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

create or replace function propit_ops.proposal_target(org_id uuid, project_key uuid, kind text, payload jsonb)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object('developerId',d.id,'developerStatus',d.status,'project',case when p.id is not null then
    jsonb_build_object('id',p.id,'revision',p.revision,'status',p.status,'name',p.name,'locality',p.locality,
      'description',p.description,'publicDetails',p.public_details,'regulatoryReference',p.regulatory_reference) end,
    'units',case when kind='bulk_inventory' and coalesce(payload->>'mode','') not in ('csv_projects','csv_units') then (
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

create or replace function propit_ops.freeze_proposal_target()
returns trigger language plpgsql set search_path='' as $$
declare item propit_ops.developer_submissions;
begin
  select * into strict item from propit_ops.developer_submissions where id=new.submission_id;
  if item.submission_type in ('project','project_revision','unit','inventory_revision','property_draft',
    'price_observation','availability_observation','bulk_inventory') then
    if item.status in ('under_review','approved','rejected','changes_requested','cancelled') and item.revision=new.revision then
      select v.target_baseline into new.target_baseline from propit_ops.developer_submission_versions v
        where v.submission_id=item.id and v.revision=new.revision-1;
    else
      new.target_baseline:=propit_ops.proposal_target(item.organization_id,item.target_id,item.submission_type,new.payload);
      if item.submission_type='bulk_inventory' and coalesce(new.payload->>'mode','') not in ('csv_projects','csv_units') then
        new.target_baseline:=jsonb_set(new.target_baseline,'{units}',(
          select jsonb_agg(row->'current' order by row->>'unitId') from jsonb_array_elements(new.payload->'rows') row
        ));
      end if;
    end if;
  end if;
  return new;
end;
$$;

create or replace function propit_ops.apply_proposal_changes(item propit_ops.developer_submissions, fields jsonb, baseline jsonb)
returns jsonb language plpgsql set search_path='' as $$
declare
  kind text:=item.submission_type;
  project_key uuid:=item.target_id;
  result_id uuid;
  unit_key uuid;
  entry jsonb;
  outcomes jsonb:='[]';
  outcome jsonb;
  location_key uuid;
  base_unit jsonb:=baseline->'units'->0;
  listing propit_ops.properties;
begin
  case kind
    when 'project' then
      if project_key is not null then raise invalid_parameter_value; end if;
      result_id:=propit_ops.catalog_write('project','create',null,null,
        fields||jsonb_build_object('developerId',baseline->>'developerId'));
      return jsonb_build_object('projectId',result_id,'reviewRequired',true);
    when 'project_revision' then
      result_id:=propit_ops.catalog_write('project','edit',project_key,(baseline->'project'->>'revision')::integer,
        (baseline->'project')||fields||jsonb_build_object('developerId',baseline->>'developerId'));
      return jsonb_build_object('projectId',result_id,'reviewRequired',true);
    when 'unit' then
      if nullif(fields->>'unitId','') is not null then raise invalid_parameter_value; end if;
      location_key:=nullif(fields->>'floorId','')::uuid;
      perform propit_ops.admin_inventory_write_with_areas(project_key,'unit',fields);
      select id into strict result_id from propit_ops.project_units
        where project_id=project_key and floor_id is not distinct from location_key
          and lower(unit_number)=lower(btrim(fields->>'unitNumber'));
      return jsonb_build_object('projectId',project_key,'unitId',result_id);
    when 'inventory_revision' then
      unit_key:=(base_unit->>'id')::uuid;
      if unit_key is null or not (fields ?| array['floorId','unitNumber','configuration','carpetSqft','builtUpSqft',
        'superBuiltUpSqft','saleableSqft','plotSqft','balconySqft','terraceSqft','originalAreaValue','originalAreaUnit'])
        then raise invalid_parameter_value; end if;
      perform propit_ops.inventory_write(project_key,'unit_revision',fields||jsonb_build_object('unitId',unit_key));
      return jsonb_build_object('projectId',project_key,'unitId',unit_key,'unit',propit_ops.observation_state(project_key,unit_key));
    when 'property_draft' then
      if not (fields ?| array['areaMeasurementType','area','carpetAreaSqft','builtUpAreaSqft','superBuiltUpAreaSqft',
        'saleableAreaSqft','plotAreaSqft','balconyAreaSqft','terraceAreaSqft','originalAreaValue','originalAreaUnit'])
        then raise invalid_parameter_value; end if;
      select * into strict listing from propit_ops.properties
        where id=(baseline->'property'->>'id')::uuid and project_id=project_key;
      result_id:=propit_ops.admin_property_write_with_areas('edit',listing.id,listing.revision, jsonb_build_object(
        'projectId',listing.project_id,'unitId',listing.unit_id,'title',listing.title,'address',listing.address,
        'latitude',listing.latitude,'longitude',listing.longitude,'price',listing.price,
        'bedrooms',listing.bedrooms,'bathrooms',listing.bathrooms,'listingType',listing.listing_type,
        'propertyType',listing.property_type,'possession',listing.possession,'availableOn',listing.available_on,
        'imageUrl',listing.image_url,'description',listing.description,'amenities',listing.amenities,'sourceReference',listing.source_reference,
        'area',listing.area,'areaMeasurementType',listing.area_measurement_type,'carpetAreaSqft',listing.carpet_area_sqft,
        'builtUpAreaSqft',listing.built_up_area_sqft,'superBuiltUpAreaSqft',listing.super_built_up_area_sqft,
        'saleableAreaSqft',listing.saleable_area_sqft,'plotAreaSqft',listing.plot_area_sqft,'balconyAreaSqft',listing.balcony_area_sqft,
        'terraceAreaSqft',listing.terrace_area_sqft,'originalAreaValue',listing.original_area_value,'originalAreaUnit',listing.original_area_unit
      ) || (fields - array(select k from jsonb_object_keys(fields) k where k not in (
        'area','areaMeasurementType','carpetAreaSqft','builtUpAreaSqft','superBuiltUpAreaSqft','saleableAreaSqft',
        'plotAreaSqft','balconyAreaSqft','terraceAreaSqft','originalAreaValue','originalAreaUnit'
      ))));
      return jsonb_build_object('projectId',project_key,'propertyId',result_id,'reviewRequired',true);
    when 'price_observation', 'availability_observation' then
      outcomes:=jsonb_build_array(propit_ops.apply_proposed_observation(project_key,kind,fields));
    when 'bulk_inventory' then
      if fields->>'mode' in ('csv_projects','csv_units') then return propit_ops.apply_developer_creation_batch(item,fields); end if;
      if fields->>'mode'='metadata' then
        for entry in select value from jsonb_array_elements(fields->'rows') order by value->>'unitId' loop
          unit_key:=(entry->>'unitId')::uuid;
          perform propit_ops.inventory_write(project_key,'unit_revision',entry->'changes'||jsonb_build_object('unitId',unit_key));
          outcomes:=outcomes||jsonb_build_array(propit_ops.observation_state(project_key,unit_key));
        end loop;
        return jsonb_build_object('projectId',project_key,'units',outcomes);
      end if;
      for entry in select value from jsonb_array_elements(fields->'rows') order by value->>'unitId' loop
        outcome:=propit_ops.apply_proposed_observation(project_key,
          case when fields->>'mode' in ('availability','csv_availability') then 'availability_observation' else 'price_observation' end,entry);
        outcomes:=outcomes||jsonb_build_array(outcome);
      end loop;
    else raise invalid_parameter_value;
  end case;
  return jsonb_build_object('projectId',project_key,'observations',outcomes);
end;
$$;

create or replace function propit_ops.admin_execute_developer_proposal(
  submission_key uuid, expected_revision integer, expected_checksum text, operation text
)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=propit_ops.require_permission(case when operation='publish' then 'catalog.publish' else 'catalog.write' end);
  item propit_ops.developer_submissions;
  approved propit_ops.developer_submission_versions;
  applied propit_ops.developer_proposal_applications;
  current_target jsonb;
  result jsonb;
  status_code text;
  affected_units uuid[];
  affected_project uuid;
begin
  if operation is null or operation not in ('apply','publish') then raise invalid_parameter_value; end if;
  select * into item from propit_ops.developer_submissions where id=submission_key for update;
  if not found or item.revision is distinct from expected_revision or item.status not in ('approved','applied','published')
    then raise sqlstate 'P0004'; end if;
  if actor=item.submitted_by or item.reviewer_id is null or item.reviewer_id=item.submitted_by
    then raise insufficient_privilege; end if;
  select * into strict approved from propit_ops.developer_submission_versions
    where submission_id=item.id and revision=expected_revision;
  if approved.checksum is distinct from expected_checksum or approved.checksum is distinct from item.current_checksum
    or approved.checksum<>md5(approved.payload::text) or not exists (
      select 1 from propit_ops.developer_submission_events e where e.submission_id=item.id and e.revision=expected_revision
        and e.action='approved' and e.actor_id=item.reviewer_id and e.details->>'checksum'=approved.checksum
    ) then raise sqlstate 'P0004'; end if;
  select * into applied from propit_ops.developer_proposal_applications where submission_id=item.id;
  if applied.submission_id is not null and (applied.approved_revision<>expected_revision or applied.checksum<>expected_checksum)
    then raise sqlstate 'P0004'; end if;
  if applied.submission_id is not null and (operation='apply' or applied.snapshot_id is not null) then
    return jsonb_build_object('status',item.status,'result',applied.result,'snapshotId',applied.snapshot_id);
  end if;

  -- The catalogue inventory writer also locks the parent project and unit before observations.
  if item.target_id is not null then
    perform 1 from propit_ops.projects p where p.id=item.target_id for update;
  end if;
  perform 1 from propit_ops.developers d join propit_ops.organizations o on o.developer_id=d.id
    where o.id=item.organization_id for share of d;
  if operation='publish' then
    perform propit_ops.require_permission('catalog.review');
    if applied.submission_id is null or applied.result->'observations' is null
      then raise sqlstate 'P0004'; end if;
    begin
      applied.snapshot_id:=propit_ops.publish_proposal_observations(item,applied.result->'observations',actor);
      update propit_ops.developer_proposal_applications set snapshot_id=applied.snapshot_id where submission_id=item.id;
      update propit_ops.developer_submissions set status='published',updated_at=now() where id=item.id;
      insert into propit_ops.developer_submission_events(submission_id,organization_id,actor_id,action,revision,details)
        values(item.id,item.organization_id,actor,'published',item.revision,jsonb_build_object('snapshotId',applied.snapshot_id));
      return jsonb_build_object('status','published','snapshotId',applied.snapshot_id);
    exception when sqlstate 'P0004' or no_data_found or check_violation then
      insert into propit_ops.developer_submission_events(submission_id,organization_id,actor_id,action,revision)
        values(item.id,item.organization_id,actor,'publication_failed',item.revision);
      return jsonb_build_object('status','publication_failed');
    end;
  end if;
  if item.status<>'approved' then raise sqlstate 'P0004'; end if;

  begin
    if approved.target_baseline is null then raise sqlstate 'P0004'; end if;
    if item.submission_type not in ('project','project_revision','unit','inventory_revision','property_draft',
      'price_observation','availability_observation','bulk_inventory') then raise invalid_parameter_value; end if;
    select coalesce(array_agg((entry->>'id')::uuid),'{}') into affected_units
      from jsonb_array_elements(approved.target_baseline->'units') entry;
    perform 1 from propit_ops.project_units u where u.id=any(affected_units) and u.project_id=item.target_id order by u.id for update;
    if item.submission_type='property_draft' then
      perform 1 from propit_ops.properties p where p.id=(approved.target_baseline->'property'->>'id')::uuid
        and p.project_id=item.target_id for update nowait;
    end if;
    current_target:=propit_ops.proposal_target(item.organization_id,item.target_id,item.submission_type,approved.payload);
    if current_target is distinct from approved.target_baseline or current_target->>'developerStatus' is distinct from 'approved'
      or (item.submission_type<>'project' and coalesce(approved.payload->>'mode','')<>'csv_projects' and current_target->'project'->>'status' is distinct from 'approved')
      or exists(select 1 from jsonb_array_elements(current_target->'units') u where u='null')
      then raise sqlstate 'P0004'; end if;
    result:=propit_ops.apply_proposal_changes(item,approved.payload,approved.target_baseline);
    if result->'projectIds' is not null and jsonb_array_length(result->'projectIds')>0 then
      for affected_project in select value::uuid from jsonb_array_elements_text(result->'projectIds') loop
        perform propit_ops.proposal_quality_scan(actor,affected_project,'{}',null);
      end loop;
    else
      if result ? 'unitIds' then affected_units:=array(select value::uuid from jsonb_array_elements_text(result->'unitIds')); end if;
      perform propit_ops.proposal_quality_scan(actor,(result->>'projectId')::uuid,
      case when result ? 'unitId' then array[(result->>'unitId')::uuid] else affected_units end,
      (result->>'propertyId')::uuid);
    end if;
    insert into propit_ops.developer_proposal_applications(submission_id,approved_revision,checksum,applied_by,result)
      values(item.id,item.revision,approved.checksum,actor,result);
    update propit_ops.developer_submissions set status='applied',updated_at=now() where id=item.id;
    insert into propit_ops.developer_submission_events(submission_id,organization_id,actor_id,action,revision)
      values(item.id,item.organization_id,actor,'applied',item.revision);
    return jsonb_build_object('status','applied','result',result,'snapshotId',null);
  exception
    when sqlstate 'P0004' or lock_not_available then status_code:='application_conflict';
    when data_exception or integrity_constraint_violation or no_data_found then status_code:='application_failed';
  end;
  -- The failed subtransaction has rolled back all business writes. Persist the attempt separately.
  insert into propit_ops.developer_submission_events(submission_id,organization_id,actor_id,action,revision)
    values(item.id,item.organization_id,actor,status_code,item.revision);
  return jsonb_build_object('status',status_code);
end;
$$;

commit;
