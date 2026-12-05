begin;

alter table propit_ops.developer_submissions drop constraint developer_submissions_status_check;
alter table propit_ops.developer_submissions add check (status in (
  'draft','submitted','under_review','changes_requested','approved','applied','rejected','published','cancelled'
));
alter table propit_ops.developer_submissions drop constraint developer_submissions_submission_type_check;
alter table propit_ops.developer_submissions add check (submission_type in (
  'company_profile','project','project_revision','unit','inventory_revision','price_observation',
  'availability_observation','property_draft','media','document','import','bulk_inventory'
));
alter table propit_ops.developer_submission_events drop constraint developer_submission_events_action_check;
alter table propit_ops.developer_submission_events add check (action in (
  'created','submitted','review_started','changes_requested','approved','rejected','published','cancelled',
  'applied','application_conflict','application_failed','publication_failed'
));
alter table propit_ops.developer_submission_versions add column target_baseline jsonb;

create table propit_ops.developer_proposal_applications (
  submission_id uuid primary key references propit_ops.developer_submissions(id),
  approved_revision integer not null,
  checksum text not null,
  applied_by uuid not null references auth.users(id),
  applied_at timestamptz not null default now(),
  result jsonb not null,
  snapshot_id uuid references public.catalog_snapshots(id),
  foreign key(submission_id,approved_revision)
    references propit_ops.developer_submission_versions(submission_id,revision)
);
alter table propit_ops.developer_proposal_applications enable row level security;
revoke all on propit_ops.developer_proposal_applications from public,anon,authenticated,service_role;

alter table propit_ops.unit_observations
  add column availability_observed_on date,
  add column price_observed_on date,
  add column reported_price numeric(18,4),
  add column price_basis text check (price_basis in ('total','per_sqft')),
  add column measurement_basis text check (measurement_basis in ('carpet','built_up','super_built_up','saleable','plot')),
  add column availability_source text,
  add column price_source text;

-- A new combined row can carry the untouched dimension forward without making it fresh.
create function propit_ops.observation_state(project_key uuid, unit_key uuid)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object('id',u.id,'unitNumber',u.unit_number,'floorId',u.floor_id,'configuration',u.configuration,
    'carpet',u.carpet_sqft,'built_up',u.built_up_sqft,'super_built_up',u.super_built_up_sqft,
    'saleable',u.saleable_sqft,'plot',u.plot_sqft,'balcony',u.balcony_sqft,'terrace',u.terrace_sqft,
    'originalAreaValue',u.original_area_value,'originalAreaUnit',u.original_area_unit,
    'observationId',o.id,'observedOn',o.observed_on,'askingPrice',o.asking_price,'availability',o.availability,
    'availabilityOn',(case when o.price_basis is null then coalesce(o.availability_observed_on,o.observed_on) else o.availability_observed_on end),'priceOn',coalesce(o.price_observed_on,o.observed_on),
    'priceBasis',coalesce(o.price_basis,'total'),'measurementBasis',o.measurement_basis,
    'reportedPrice',coalesce(o.reported_price,o.asking_price),
    'availabilitySource',(case when o.price_basis is null then coalesce(o.availability_source,o.source) else o.availability_source end),'priceSource',coalesce(o.price_source,o.source))
  from propit_ops.project_units u
  left join lateral (select * from propit_ops.unit_observations latest where latest.unit_id=u.id
    order by latest.observed_on desc,latest.id desc limit 1) o on true
  where u.project_id=project_key and u.id=unit_key;
$$;

create function propit_ops.proposal_target(org_id uuid, project_key uuid, kind text, payload jsonb)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object('developerId',d.id,'developerStatus',d.status,'project',case when p.id is not null then
    jsonb_build_object('id',p.id,'revision',p.revision,'status',p.status,'name',p.name,'locality',p.locality,
      'description',p.description,'regulatoryReference',p.regulatory_reference) end,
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

create function propit_ops.freeze_proposal_target()
returns trigger language plpgsql set search_path='' as $$
declare item propit_ops.developer_submissions;
begin
  select * into strict item from propit_ops.developer_submissions where id=new.submission_id;
  if item.submission_type in ('project','project_revision','unit','inventory_revision','property_draft',
    'price_observation','availability_observation','bulk_inventory') then
    if item.status in ('under_review','approved','rejected','changes_requested') and item.revision=new.revision then
      select v.target_baseline into new.target_baseline from propit_ops.developer_submission_versions v
        where v.submission_id=item.id and v.revision=new.revision-1;
    else
      new.target_baseline:=propit_ops.proposal_target(item.organization_id,item.target_id,item.submission_type,new.payload);
      if item.submission_type='bulk_inventory' then
        new.target_baseline:=jsonb_set(new.target_baseline,'{units}',(
          select jsonb_agg(row->'current' order by row->>'unitId') from jsonb_array_elements(new.payload->'rows') row
        ));
      end if;
    end if;
  end if;
  return new;
end;
$$;
create trigger freeze_developer_proposal_target before insert on propit_ops.developer_submission_versions
  for each row execute function propit_ops.freeze_proposal_target();

-- CSV columns are normalized by the Data Import Center parser. Revalidate every row here
-- because callers can submit directly through the proposal RPC.
create function propit_ops.csv_inventory_preview(org_id uuid, project_key uuid, request jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  mode text:=request->>'mode';
  provenance jsonb:=request->'csv';
  row_data jsonb;
  current_values jsonb;
  unit_key uuid;
  price numeric;
  observed date;
  reason text;
  rows jsonb:='[]';
  errors jsonb:='[]';
  selected integer;
begin
  if jsonb_typeof(request->'csvRows') is distinct from 'array' or jsonb_typeof(provenance) is distinct from 'object'
    or coalesce(provenance->>'sha256','') !~ '^[a-f0-9]{64}$' or length(coalesce(provenance->>'filename','')) not between 1 and 180
    then raise invalid_parameter_value; end if;
  selected:=jsonb_array_length(request->'csvRows');
  if selected not between 1 and 200
    or selected<>(select count(distinct (row->>'unitId')::uuid) from jsonb_array_elements(request->'csvRows') row)
    then raise invalid_parameter_value; end if;
  provenance:=jsonb_build_object('filename',provenance->>'filename','sha256',provenance->>'sha256');
  for row_data in select value from jsonb_array_elements(request->'csvRows') order by (value->>'unitId')::uuid loop
    unit_key:=(row_data->>'unitId')::uuid;
    current_values:=propit_ops.observation_state(project_key,unit_key);
    observed:=case when coalesce(row_data->>'observedOn','') ~ '^\d{4}-\d{2}-\d{2}$' then (row_data->>'observedOn')::date end;
    price:=null;
    reason:=case
      when current_values is null then 'Unit is unavailable in this project'
      when observed is null or observed not between date '1900-01-01' and (now() at time zone 'Asia/Kolkata')::date
        or length(btrim(coalesce(row_data->>'source',''))) not between 2 and 240 then 'A valid date and source are required'
      when observed<(current_values->>'observedOn')::date then 'A more recent observation already exists'
      end;
    if reason is null and mode='csv_availability' then
      price:=(current_values->>'askingPrice')::numeric;
      if coalesce(row_data->>'availability','') not in ('available','reserved','sold','rented','blocked','under_negotiation','unconfirmed')
        or price is null then reason:='A supported status and a previously recorded price are required'; end if;
    elsif reason is null then
      if row_data->>'currency' is distinct from 'INR' or jsonb_typeof(row_data->'price') is distinct from 'number'
        or coalesce(row_data->>'priceBasis','') not in ('total','per_sqft')
        or (row_data->>'priceBasis'='per_sqft' and row_data->>'measurementBasis' is distinct from 'carpet')
        then reason:='A supported INR price and measurement basis are required';
      else
        price:=round((row_data->>'price')::numeric * case when row_data->>'priceBasis'='per_sqft'
          then (current_values->>'carpet')::numeric else 1 end,2);
        if price is null or price not between 0.01 and 100000000000
          or round((row_data->>'price')::numeric,4)<>(row_data->>'price')::numeric
          then reason:='The proposed price is outside the supported range'; end if;
      end if;
    end if;
    if reason is not null then
      errors:=errors||jsonb_build_array(jsonb_build_object('unitId',unit_key,'rowNumber',row_data->'rowNumber','reason',reason));
    else
      rows:=rows||jsonb_build_array(jsonb_build_object('unitId',unit_key,'rowNumber',row_data->'rowNumber','current',current_values,
        'price',row_data->'price','askingPrice',price,'priceBasis',row_data->>'priceBasis','measurementBasis',row_data->>'measurementBasis',
        'currency','INR','availability',row_data->>'availability','observedOn',observed,'source',btrim(row_data->>'source')));
    end if;
  end loop;
  return jsonb_build_object('projectId',project_key,'mode',mode,'selected',selected,'rows',rows,'errors',errors,'csv',provenance,
    'checksum',md5(jsonb_build_array(org_id,project_key,mode,rows,errors,provenance)::text));
end;
$$;
revoke all on function propit_ops.csv_inventory_preview(uuid,uuid,jsonb) from public,anon,authenticated,service_role;

create function propit_ops.bulk_inventory_preview(org_id uuid, project_key uuid, request jsonb)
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
  if actor is null or not propit_ops.developer_has_permission(org_id,case when kind='bulk_inventory' and payload->>'mode' in ('availability','csv_availability') then 'availability.submit' when kind='bulk_inventory' and payload->>'mode'='metadata' then 'inventory.submit' when kind='bulk_inventory' then 'pricing.submit' when kind='company_profile' then 'organization.update' when kind in ('project','project_revision') then 'projects.submit' when kind in ('price_observation') then 'pricing.submit' when kind in ('availability_observation') then 'availability.submit' when kind in ('media') then 'media.submit' when kind in ('document') then 'documents.submit' when kind in ('import') then 'inventory.submit' else 'inventory.submit' end)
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

create or replace function propit_ops.inventory_write(project uuid, operation text, fields jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := propit_ops.require_permission('catalog.write');
  unit_key uuid;
  observation_date date;
begin
  if jsonb_typeof(fields) is distinct from 'object' or operation is null
    or operation not in ('tower', 'floor', 'unit', 'unit_revision', 'observation') then raise invalid_parameter_value; end if;

  perform 1 from propit_ops.projects p where p.id = project
    and p.status in ('draft', 'changes_requested', 'approved') for share;
  if not found then raise sqlstate 'P0004' using message = 'Inventory edits are unavailable in the current project status'; end if;

  case operation
    when 'tower' then
      insert into propit_ops.project_towers (project_id, name, created_by)
      values (project, btrim(fields->>'name'), actor);
    when 'floor' then
      insert into propit_ops.project_floors (project_id, tower_id, floor_number, created_by)
      values (project, (fields->>'towerId')::uuid, (fields->>'floorNumber')::integer, actor);
    when 'unit' then
      insert into propit_ops.project_units (project_id, floor_id, unit_number, configuration, carpet_sqft, created_by)
      values (project, nullif(fields->>'floorId', '')::uuid, btrim(fields->>'unitNumber'), btrim(fields->>'configuration'),
              (fields->>'carpetSqft')::numeric, actor);
    when 'unit_revision' then
      select id into strict unit_key from propit_ops.project_units
        where project_id=project and id=(fields->>'unitId')::uuid for update;
      -- The same inventory table constraints and composite floor FK apply to metadata corrections.
      update propit_ops.project_units set
        floor_id=case when fields ? 'floorId' then nullif(fields->>'floorId','')::uuid else floor_id end,
        unit_number=case when fields ? 'unitNumber' then btrim(fields->>'unitNumber') else unit_number end,
        configuration=case when fields ? 'configuration' then btrim(fields->>'configuration') else configuration end,
        carpet_sqft=case when fields ? 'carpetSqft' then (fields->>'carpetSqft')::numeric else carpet_sqft end,
        built_up_sqft=case when fields ? 'builtUpSqft' then (fields->>'builtUpSqft')::numeric else built_up_sqft end,
        super_built_up_sqft=case when fields ? 'superBuiltUpSqft' then (fields->>'superBuiltUpSqft')::numeric else super_built_up_sqft end,
        saleable_sqft=case when fields ? 'saleableSqft' then (fields->>'saleableSqft')::numeric else saleable_sqft end,
        plot_sqft=case when fields ? 'plotSqft' then (fields->>'plotSqft')::numeric else plot_sqft end,
        balcony_sqft=case when fields ? 'balconySqft' then (fields->>'balconySqft')::numeric else balcony_sqft end,
        terrace_sqft=case when fields ? 'terraceSqft' then (fields->>'terraceSqft')::numeric else terrace_sqft end,
        original_area_value=case when fields ? 'originalAreaValue' then (fields->>'originalAreaValue')::numeric else original_area_value end,
        original_area_unit=case when fields ? 'originalAreaUnit' then fields->>'originalAreaUnit' else original_area_unit end
      where project_id=project and id=unit_key;
    when 'observation' then
      observation_date := (fields->>'observedOn')::date;
      if observation_date is null or not isfinite(observation_date)
        or observation_date > (now() at time zone 'Asia/Kolkata')::date then raise invalid_parameter_value; end if;
      select id into strict unit_key from propit_ops.project_units
        where project_id = project and id = (fields->>'unitId')::uuid for update;
      insert into propit_ops.unit_observations (unit_id, asking_price, availability, source, observed_on, recorded_by, availability_observed_on, price_observed_on,
        reported_price,price_basis,measurement_basis,availability_source,price_source)
      select unit_key, (fields->>'askingPrice')::numeric, fields->>'availability',
             btrim(fields->>'source'), observation_date, actor,
        case when fields ? 'availabilityOn' then (fields->>'availabilityOn')::date else observation_date end,
        coalesce((fields->>'priceOn')::date,observation_date),
        (fields->>'reportedPrice')::numeric,fields->>'priceBasis',fields->>'measurementBasis',
        fields->>'availabilitySource',fields->>'priceSource'
      where not exists (
        select 1 from propit_ops.unit_observations o where o.id = (
          select recent.id from propit_ops.unit_observations recent where recent.unit_id = unit_key order by recent.id desc limit 1
        ) and o.observed_on = observation_date and o.asking_price = (fields->>'askingPrice')::numeric
          and o.availability = fields->>'availability' and o.source = btrim(fields->>'source')
          and (case when o.price_basis is null then coalesce(o.availability_observed_on,o.observed_on) else o.availability_observed_on end)=case when fields ? 'availabilityOn' then (fields->>'availabilityOn')::date else observation_date end
          and coalesce(o.price_observed_on,o.observed_on)=coalesce((fields->>'priceOn')::date,observation_date)
          and o.reported_price is not distinct from (fields->>'reportedPrice')::numeric
          and o.price_basis is not distinct from fields->>'priceBasis'
          and o.measurement_basis is not distinct from fields->>'measurementBasis'
          and o.availability_source is not distinct from fields->>'availabilitySource'
          and o.price_source is not distinct from fields->>'priceSource'
      );
  end case;
end;
$$;

create or replace function propit_ops.admin_developer_submission_review(submission_id uuid, expected_revision integer, decision text, note text, expected_checksum text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare reviewer uuid:=propit_ops.require_permission('catalog.review'); item propit_ops.developer_submissions; digest text;
begin
  if decision is null or decision not in ('under_review','changes_requested','approved','rejected') or length(coalesce(note,''))<4 then raise invalid_parameter_value; end if;
  select * into item from propit_ops.developer_submissions where id=submission_id for update;
  if not found or item.revision is distinct from expected_revision or (item.status not in ('submitted','under_review') and not (
    item.status='approved' and decision='changes_requested' and (
      exists (
        select 1 from propit_ops.developer_submission_versions v where v.submission_id=item.id
          and v.revision=item.revision and v.target_baseline is null
      ) or exists (
        select 1 from propit_ops.developer_submission_events e where e.submission_id=item.id
          and e.revision=item.revision and e.action in ('application_conflict','application_failed')
      )
    )
  )) then raise sqlstate 'P0004'; end if;
  if reviewer=item.submitted_by then raise insufficient_privilege using message='A submitter cannot review their own submission.'; end if;
  select checksum into strict digest from propit_ops.developer_submission_versions where developer_submission_versions.submission_id=item.id and revision=item.revision;
  if digest is distinct from expected_checksum or digest is distinct from item.current_checksum then raise sqlstate 'P0004' using message='Submission payload changed after review.'; end if;
  if exists(select 1 from propit_ops.developer_submission_versions where developer_submission_versions.submission_id=item.id and revision=item.revision and checksum<>md5(payload::text)) then raise sqlstate 'P0004'; end if;
  update propit_ops.developer_submissions set status=decision,feedback=note,reviewer_id=reviewer,revision=revision+1,updated_at=now() where id=item.id returning * into item;
  -- Carry the reviewed payload to a revision-bound version so the immutable approval stays verifiable.
  insert into propit_ops.developer_submission_versions(submission_id,revision,payload,checksum,submitted_by)
    select item.id,item.revision,payload,checksum,submitted_by from propit_ops.developer_submission_versions
    where developer_submission_versions.submission_id=item.id and revision=item.revision-1;
  insert into propit_ops.developer_submission_events(submission_id,organization_id,actor_id,action,revision,details)
    values(item.id,item.organization_id,reviewer,case when decision='under_review' then 'review_started' else decision end,item.revision,jsonb_build_object('note',note,'checksum',digest));
  return jsonb_build_object('id',item.id,'status',item.status,'revision',item.revision);
end;
$$;

create function propit_ops.apply_proposed_observation(project_key uuid, kind text, fields jsonb)
returns jsonb language plpgsql set search_path='' as $$
declare
  unit_key uuid:=(fields->>'unitId')::uuid;
  current_values jsonb:=propit_ops.observation_state(project_key,unit_key);
  observed date:=(fields->>'observedOn')::date;
  new_price numeric;
  reported numeric;
  basis text;
  measurement text;
  availability text;
  source text:=btrim(fields->>'source');
  outcome jsonb;
begin
  if current_values is null or observed is null or observed<(current_values->>'observedOn')::date then
    raise sqlstate 'P0004' using message='Unit observation is no longer current';
  end if;
  if kind='price_observation' then
    reported:=(fields->>'price')::numeric;
    basis:=fields->>'priceBasis';
    measurement:=case when basis='per_sqft' then fields->>'measurementBasis' end;
    if fields->>'currency' is distinct from 'INR' or reported is null or reported<=0 or reported>100000000000
      or round(reported,4)<>reported or coalesce(basis,'') not in ('total','per_sqft')
      or (basis='per_sqft' and coalesce(measurement,'') not in ('carpet','built_up','super_built_up','saleable','plot'))
      then raise invalid_parameter_value; end if;
    new_price:=round(case when basis='per_sqft' then reported*(current_values->>measurement)::numeric else reported end,2);
    availability:=coalesce(current_values->>'availability','unconfirmed');
  else
    reported:=(current_values->>'reportedPrice')::numeric;
    basis:=current_values->>'priceBasis';
    measurement:=current_values->>'measurementBasis';
    new_price:=(current_values->>'askingPrice')::numeric;
    availability:=fields->>'availability';
    if coalesce(availability,'') not in ('available','reserved','sold','rented','blocked','under_negotiation','unconfirmed')
      then raise invalid_parameter_value; end if;
  end if;
  if new_price is null or new_price not between 0.01 and 100000000000 then raise invalid_parameter_value; end if;
  perform propit_ops.inventory_write(project_key,'observation',jsonb_build_object(
    'unitId',unit_key,'availability',availability,'askingPrice',new_price,'source',source,'observedOn',observed,
    'availabilityOn',case when kind='availability_observation' then observed else (current_values->>'availabilityOn')::date end,
    'priceOn',case when kind='price_observation' then observed else (current_values->>'priceOn')::date end,
    'availabilitySource',case when kind='availability_observation' then source else current_values->>'availabilitySource' end,
    'priceSource',case when kind='price_observation' then source else current_values->>'priceSource' end,
    'reportedPrice',reported,'priceBasis',basis,'measurementBasis',measurement));
  outcome:=propit_ops.observation_state(project_key,unit_key);
  return outcome||jsonb_build_object('dimension',case when kind='price_observation' then 'price' else 'availability' end);
end;
$$;

create function propit_ops.apply_proposal_changes(item propit_ops.developer_submissions, fields jsonb, baseline jsonb)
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

create function propit_ops.admin_execute_developer_proposal(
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
      or (item.submission_type<>'project' and current_target->'project'->>'status' is distinct from 'approved')
      or exists(select 1 from jsonb_array_elements(current_target->'units') u where u='null')
      then raise sqlstate 'P0004'; end if;
    result:=propit_ops.apply_proposal_changes(item,approved.payload,approved.target_baseline);
    perform propit_ops.proposal_quality_scan(actor,(result->>'projectId')::uuid,
      case when result ? 'unitId' then array[(result->>'unitId')::uuid] else affected_units end,
      (result->>'propertyId')::uuid);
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

create function propit_ops.publish_proposal_observations(item propit_ops.developer_submissions, observations jsonb, actor uuid)
returns uuid language plpgsql set search_path='' as $$
declare
  snapshot public.catalog_snapshots;
  next_id uuid;
  published_listings jsonb;
  updated_listings jsonb;
  change jsonb;
  property_key uuid;
  unit_keys uuid[];
  current_values jsonb;
  comparison_keys text[];
begin
  if not exists (
    select 1 from propit_ops.projects p join propit_ops.organizations o on o.developer_id=p.developer_id
    join propit_ops.developers d on d.id=p.developer_id
    where p.id=item.target_id and p.status='approved' and o.id=item.organization_id and d.status='approved'
  ) then raise sqlstate 'P0004'; end if;
  select array_agg((value->>'id')::uuid) into unit_keys from jsonb_array_elements(observations);
  perform 1 from propit_ops.project_units where project_id=item.target_id and id=any(unit_keys) order by id for update;
  for change in select value from jsonb_array_elements(observations) loop
    current_values:=propit_ops.observation_state(item.target_id,(change->>'id')::uuid);
    comparison_keys:=case when change->>'dimension'='price' then
      array['priceOn','priceSource','askingPrice','reportedPrice','priceBasis','measurementBasis']
      else array['availabilityOn','availabilitySource','availability'] end;
    if current_values is null or exists (
      select 1 from unnest(comparison_keys) field_name
      where current_values->field_name is distinct from change->field_name
    ) then raise sqlstate 'P0004'; end if;
  end loop;
  for property_key in select id from propit_ops.properties p
    where p.project_id=item.target_id and p.unit_id=any(unit_keys) and p.status='published'
    order by p.id for share nowait
  loop
    null;
  end loop;

  -- Coordinate with existing property, media and catalogue publication.
  perform pg_advisory_xact_lock(hashtext('propit-catalog-publish'));
  select * into strict snapshot from public.catalog_snapshots where city_slug='hyderabad' and published;
  published_listings:=snapshot.payload->'properties';
  select jsonb_agg(case
    when p.id is null or observation.value is null then listing.value
    when observation.value->>'dimension'='price' then listing.value||jsonb_build_object(
      'price',(observation.value->>'askingPrice')::numeric,
      'pricePerSqft',case when observation.value->>'priceBasis'='per_sqft' then (observation.value->>'reportedPrice')::numeric else 0 end,
      'pricePerSqftBasis',case when observation.value->>'priceBasis'='per_sqft' then observation.value->>'measurementBasis' else 'legacy_unknown' end
    )
    else listing.value||jsonb_build_object(
      'stockStatus',case when (observation.value->>'availabilityOn')::date<(now() at time zone 'Asia/Kolkata')::date-30
        then 'unconfirmed' else observation.value->>'availability' end,
      'stockObservedOn',observation.value->>'availabilityOn'
    ) end order by listing.position)
    into updated_listings
    from jsonb_array_elements(published_listings) with ordinality as listing(value,position)
    left join propit_ops.properties p on listing.value->>'id'='propit-'||p.id::text
      and p.project_id=item.target_id and p.unit_id=any(unit_keys) and p.status='published'
      and p.revision=p.published_revision and p.listing_type='buy'
    left join lateral (select value from jsonb_array_elements(observations)
      where value->>'id'=p.unit_id::text) observation on true;
  if updated_listings is null or updated_listings=published_listings then
    raise sqlstate 'P0004' using message='No eligible public listing would change';
  end if;
  insert into public.catalog_snapshots(city_slug,payload,source_name,approved_by)
    values(snapshot.city_slug,jsonb_set(snapshot.payload,'{properties}',updated_listings),'Approved developer observations',actor)
    returning id into next_id;
  perform public.publish_catalog(next_id);
  return next_id;
exception when lock_not_available then raise sqlstate 'P0004';
end;
$$;

create function public.admin_execute_developer_proposal(submission_key uuid, expected_revision integer, expected_checksum text, operation text)
returns jsonb language sql security invoker set search_path='' as $$
  select propit_ops.admin_execute_developer_proposal(submission_key,expected_revision,expected_checksum,operation);
$$;
create function public.developer_bulk_inventory_preview(org_id uuid, project_key uuid, request jsonb)
returns jsonb language sql stable security invoker set search_path='' as $$
  select propit_ops.bulk_inventory_preview(org_id,project_key,request);
$$;
revoke all on function propit_ops.observation_state(uuid,uuid),propit_ops.proposal_target(uuid,uuid,text,jsonb),
  propit_ops.freeze_proposal_target(),propit_ops.apply_proposed_observation(uuid,text,jsonb),
  propit_ops.apply_proposal_changes(propit_ops.developer_submissions,jsonb,jsonb),
  propit_ops.publish_proposal_observations(propit_ops.developer_submissions,jsonb,uuid),
  propit_ops.admin_execute_developer_proposal(uuid,integer,text,text),public.admin_execute_developer_proposal(uuid,integer,text,text),
  propit_ops.bulk_inventory_preview(uuid,uuid,jsonb),public.developer_bulk_inventory_preview(uuid,uuid,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function propit_ops.admin_execute_developer_proposal(uuid,integer,text,text),
  public.admin_execute_developer_proposal(uuid,integer,text,text),
  propit_ops.bulk_inventory_preview(uuid,uuid,jsonb),public.developer_bulk_inventory_preview(uuid,uuid,jsonb)
  to authenticated;

create or replace function propit_ops.admin_developer_submission_read(status_filter text, page_offset integer) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform propit_ops.require_permission('catalog.review');
  if page_offset not between 0 and 100000 or status_filter not in ('all','submitted','under_review','changes_requested','approved','rejected','applied','published') then raise invalid_parameter_value; end if;
  return jsonb_build_object('submissions',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'organizationId',s.organization_id,'developerName',d.name,
    'projectId',s.target_id,'memberRole',m.role,'memberProjects',m.project_ids,
    'currentProject',case when p.id is not null then jsonb_build_object('name',p.name,'locality',p.locality,
      'description',p.description,'regulatoryReference',p.regulatory_reference,'status',p.status) end,
    'reviewedTarget',v.target_baseline,
    'currentTarget',case when v.target_baseline is not null then propit_ops.proposal_target(s.organization_id,s.target_id,s.submission_type,v.payload) end,
    'application',a.result,'snapshotId',a.snapshot_id,
    'history',coalesce(events.history,'[]'),'type',s.submission_type,'status',s.status,'revision',s.revision,'submittedBy',s.submitted_by,'feedback',s.feedback,
    'payload',v.payload,'checksum',v.checksum,'createdAt',s.created_at,'updatedAt',s.updated_at) order by s.created_at desc)
    from (select * from propit_ops.developer_submissions where status not in ('draft','cancelled') and (status_filter='all' or status=status_filter)
      order by created_at desc limit 51 offset page_offset) s
    join propit_ops.organizations o on o.id=s.organization_id join propit_ops.developers d on d.id=o.developer_id
    join propit_ops.developer_submission_versions v on v.submission_id=s.id and v.revision=s.revision
    left join propit_ops.developer_proposal_applications a on a.submission_id=s.id
    left join propit_ops.organization_members m on m.organization_id=s.organization_id and m.user_id=s.submitted_by
    left join propit_ops.projects p on p.id=s.target_id and p.developer_id=o.developer_id
    left join lateral (
      select jsonb_agg(to_jsonb(e) order by e.id desc) history from (
        select id,actor_id,action,revision,details,created_at from propit_ops.developer_submission_events
        where submission_id=s.id order by id desc limit 20
      ) e
    ) events on true
    ),'[]'));
end;
$$;

create or replace function propit_ops.developer_submission_read(org_id uuid, page_offset integer) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if page_offset not between 0 and 100000 or not propit_ops.developer_has_permission(org_id,'organization.read') then raise insufficient_privilege; end if;
  return jsonb_build_object('organizationId',org_id,'submissions',coalesce((select jsonb_agg(jsonb_build_object(
    'id',s.id,'projectId',s.target_id,'submittedAt',s.submitted_at,'type',s.submission_type,'status',s.status,'revision',s.revision,'submittedBy',s.submitted_by,
    'application',a.result,'snapshotId',a.snapshot_id,'feedback',s.feedback,'updatedAt',s.updated_at,'payload',v.payload,'events',coalesce(e.events,'[]'::jsonb)) order by s.updated_at desc)
    from (select * from propit_ops.developer_submissions where organization_id=org_id and propit_ops.developer_project_scope(org_id,target_id) order by updated_at desc limit 51 offset page_offset) s
    left join propit_ops.developer_proposal_applications a on a.submission_id=s.id
    left join propit_ops.developer_submission_versions v on v.submission_id=s.id and v.revision=s.revision
    left join lateral (select jsonb_agg(jsonb_build_object('action',x.action,'revision',x.revision,'createdAt',x.created_at) order by x.id desc) events
      from (select * from propit_ops.developer_submission_events where submission_id=s.id order by id desc limit 20) x) e on true
    ),'[]'));
end;
$$;

create or replace function propit_ops.notify_developer_event()
returns trigger language plpgsql set search_path='' as $$
declare
  notification_recipient uuid;
  submission uuid;
begin
  if tg_table_name='developer_submission_events' then
    if new.action not in ('submitted','changes_requested','approved','rejected','published','applied','application_conflict','application_failed','publication_failed') then return new; end if;
    submission:=new.submission_id;
    select s.submitted_by into notification_recipient from propit_ops.developer_submissions s where s.id=submission;
  elsif new.action='invitation_accepted' then
    select i.invited_by into notification_recipient from propit_ops.organization_invitations i where i.id=new.target_id;
  elsif new.action in ('membership_activated','membership_update','membership_suspend','membership_restore','membership_revoke') then
    notification_recipient:=new.target_id;
  else
    return new;
  end if;
  if notification_recipient is not null then
    insert into propit_ops.developer_notifications(recipient,organization_id,submission_id,event)
      values(notification_recipient,new.organization_id,submission,new.action);
  end if;
  return new;
end;
$$;

create or replace function propit_ops.developer_portal(organization uuid, page_offset integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  organizations jsonb;
  projects jsonb;
  selected_developer uuid;
begin
  if actor is null then raise insufficient_privilege; end if;
  if page_offset is null or page_offset not between 0 and 100000 then raise invalid_parameter_value; end if;

  select jsonb_agg(to_jsonb(membership) order by membership.name, membership.id) into organizations from (
    select o.id, d.name, d.legal_name, m.role
    from propit_ops.organization_members m
    join propit_ops.organizations o on o.id = m.organization_id
    join propit_ops.developers d on d.id = o.developer_id and d.status = 'approved'
    where m.user_id = actor and m.suspended_at is null and m.revoked_at is null
  ) membership;
  if organization is not null then
    select o.developer_id into selected_developer
    from propit_ops.organization_members m
    join propit_ops.organizations o on o.id = m.organization_id
    join propit_ops.developers d on d.id = o.developer_id and d.status = 'approved'
    where m.user_id = actor and m.suspended_at is null and m.revoked_at is null and o.id = organization;
    if not found then raise insufficient_privilege; end if;
    select jsonb_agg(to_jsonb(project) order by project.name, project.id) into projects from (
      select page.*, inventory.units, inventory.available, inventory.stale,
        (select count(*) from propit_ops.developer_submissions s
          where s.organization_id=organization and s.target_id=page.id
            and s.submission_type in ('project','project_revision')
            and s.status in ('submitted','under_review','changes_requested')) as pending_proposals,
        (select count(*) from propit_ops.data_quality_issues issue
          where issue.entity_type='project' and issue.record_id=page.id
            and issue.status not in ('resolved','dismissed')) as quality_issues
      from (
        select id,name,locality,status from propit_ops.projects
        where developer_id=selected_developer and status='approved' and propit_ops.developer_project_scope(organization,id)
        order by name,id limit 26 offset page_offset
      ) page
      left join lateral (
        select count(*) units, count(*) filter (
          where latest.availability='available' and latest.observed_on >= (now() at time zone 'Asia/Kolkata')::date-30
        ) available, count(*) filter (
          where latest.observed_on is null or latest.observed_on < (now() at time zone 'Asia/Kolkata')::date-30
        ) stale
        from propit_ops.project_units u
        left join lateral (select o.availability,(case when o.price_basis is null then coalesce(o.availability_observed_on,o.observed_on) else o.availability_observed_on end) observed_on from propit_ops.unit_observations o
          where o.unit_id=u.id order by o.observed_on desc,o.id desc limit 1) latest on true
        where u.project_id=page.id
      ) inventory on propit_ops.developer_has_permission(organization,'inventory.read')
    ) project;
  end if;
  return jsonb_build_object('organizations',coalesce(organizations,'[]'),'projects',coalesce(projects,'[]'),
    'canCreateProject',organization is not null and propit_ops.developer_has_permission(organization,'projects.submit')
      and propit_ops.developer_project_scope(organization,null));
end;
$$;

create or replace function propit_ops.developer_project_workspace(org_id uuid, project_key uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not propit_ops.developer_has_permission(org_id,'projects.read') or project_key is null
     or not propit_ops.developer_project_scope(org_id,project_key) then raise insufficient_privilege; end if;
  return (select jsonb_build_object('id',p.id,'name',p.name,'locality',p.locality,'status',p.status,
    'description',p.description,'regulatoryReference',p.regulatory_reference,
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

create or replace function propit_ops.developer_dashboard(org_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare developer_key uuid; result jsonb;
begin
  if not propit_ops.developer_has_permission(org_id,'organization.read') then raise insufficient_privilege; end if;
  select o.developer_id into strict developer_key from propit_ops.organizations o where o.id=org_id;
  select jsonb_build_object(
    'organizationId',org_id,'developerId',developer_key,'developerName',d.name,
    'projects',jsonb_build_object('total',count(distinct p.id),'approved',count(distinct p.id) filter(where p.status='approved'),
      'draft',count(distinct p.id) filter(where p.status='draft'),'underReview',count(distinct p.id) filter(where p.status in ('submitted','changes_requested'))),
    'units',jsonb_build_object('total',count(distinct u.id),'available',count(distinct u.id) filter(where current.availability='available' and current.stale is false),
      'reserved',count(distinct u.id) filter(where current.availability='reserved' and current.stale is false),'sold',count(distinct u.id) filter(where current.availability='sold' and current.stale is false),
      'unconfirmed',count(distinct u.id) filter(where current.availability is null or current.availability='unconfirmed' or current.stale),
      'stale',count(distinct u.id) filter(where current.stale)),
    'pendingSubmissions',(select count(*) from propit_ops.developer_submissions s where s.organization_id=org_id and propit_ops.developer_project_scope(org_id,s.target_id) and s.status in ('submitted','under_review','changes_requested')),
    'recentActivity',coalesce((select jsonb_agg(jsonb_build_object('type',s.submission_type,'status',s.status,'updatedAt',s.updated_at) order by s.updated_at desc)
      from (select submission_type,status,updated_at from propit_ops.developer_submissions where organization_id=org_id and propit_ops.developer_project_scope(org_id,target_id) order by updated_at desc limit 8) s),'[]'),
    'customerEnquiriesAvailable',false,'analyticsAvailable',false)
  into result from propit_ops.developers d
  left join propit_ops.projects p on p.developer_id=d.id and propit_ops.developer_project_scope(org_id,p.id)
  left join propit_ops.project_units u on u.project_id=p.id and propit_ops.developer_has_permission(org_id,'inventory.read')
  left join lateral (select o.availability,((case when o.price_basis is null then coalesce(o.availability_observed_on,o.observed_on) else o.availability_observed_on end) < (now() at time zone 'Asia/Kolkata')::date-30) stale
    from propit_ops.unit_observations o where o.unit_id=u.id order by o.observed_on desc,o.id desc limit 1) current on true
  where d.id=developer_key group by d.id,d.name;
  return result;
end;
$$;

create or replace function propit_ops.developer_inventory(org_id uuid, project_key uuid, filters jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  result_limit integer := case when filters->>'selection'='bulk' then 201 else 26 end;
  query text := lower(left(btrim(coalesce(filters->>'q','')),100));
  availability_filter text := nullif(filters->>'availability','');
  freshness_filter text := nullif(filters->>'freshness','');
  tower_filter text := nullif(filters->>'tower','');
  floor_filter integer := nullif(filters->>'floor','')::integer;
  measurement text := coalesce(filters->>'measurement','carpet');
  minimum_area numeric := nullif(filters->>'minimumArea','')::numeric;
  maximum_area numeric := nullif(filters->>'maximumArea','')::numeric;
  minimum_price numeric := nullif(filters->>'minimumPrice','')::numeric;
  maximum_price numeric := nullif(filters->>'maximumPrice','')::numeric;
  pending_filter text := nullif(filters->>'pending','');
  offset_rows integer := coalesce((filters->>'offset')::integer,0);
begin
  if project_key is null or not propit_ops.developer_has_permission(org_id,'inventory.read')
    or not propit_ops.developer_project_scope(org_id,project_key) then raise insufficient_privilege; end if;
  if offset_rows not between 0 and 100000 or measurement not in ('carpet','built_up','saleable','super_built_up','plot')
    then raise invalid_parameter_value; end if;

  return jsonb_build_object(
    'projectName',(select name from propit_ops.projects where id=project_key),
    'canMetadata',propit_ops.developer_has_permission(org_id,'inventory.submit'),
    'canPrice',propit_ops.developer_has_permission(org_id,'pricing.submit'),
    'canAvailability',propit_ops.developer_has_permission(org_id,'availability.submit'),
    'towers',coalesce((select jsonb_agg(t.name order by t.name) from propit_ops.project_towers t where t.project_id=project_key),'[]'),
    'units',coalesce((select jsonb_agg(to_jsonb(row_data) order by row_data.floor_number desc nulls last,row_data.unit_number,row_data.id)
      from (
        select u.id,u.unit_number,u.configuration,u.carpet_sqft,u.built_up_sqft,u.saleable_sqft,
          f.floor_number,t.name as tower,latest.asking_price,latest.observed_on,latest.source,latest.price_on,latest.basis,latest.measurement_basis,latest.reported_price,latest.price_source,
          effective.availability,effective.freshness,
          pending.count as pending,coalesce(history.observations,'[]') as history
        from propit_ops.project_units u
        left join propit_ops.project_floors f on f.id=u.floor_id
        left join propit_ops.project_towers t on t.id=f.tower_id
        left join lateral (select o.asking_price,(case when o.price_basis is null then coalesce(o.availability_observed_on,o.observed_on) else o.availability_observed_on end) observed_on,
          (case when o.price_basis is null then coalesce(o.availability_source,o.source) else o.availability_source end) source,o.availability,coalesce(o.price_observed_on,o.observed_on) price_on,
          coalesce(o.price_basis,'total') basis,o.measurement_basis,coalesce(o.reported_price,o.asking_price) reported_price,
          coalesce(o.price_source,o.source) price_source from propit_ops.unit_observations o
          where o.unit_id=u.id order by o.observed_on desc,o.id desc limit 1) latest on true
        cross join lateral (select
          case when latest.observed_on is null then 'missing'
            when latest.observed_on < (now() at time zone 'Asia/Kolkata')::date-30 then 'stale'
            else 'current' end freshness,
          case when latest.observed_on >= (now() at time zone 'Asia/Kolkata')::date-30 then latest.availability
            else 'unconfirmed' end availability) effective
        cross join lateral (select case measurement when 'carpet' then u.carpet_sqft when 'built_up' then u.built_up_sqft
          when 'saleable' then u.saleable_sqft when 'super_built_up' then u.super_built_up_sqft when 'plot' then u.plot_sqft end area) measure
        cross join lateral (select count(*) from propit_ops.developer_submissions s
          join propit_ops.developer_submission_versions v on v.submission_id=s.id and v.revision=s.revision
          where s.organization_id=org_id and s.target_id=project_key and s.status in ('submitted','under_review','changes_requested')
            and (v.payload->>'unitId'=u.id::text or (s.submission_type='bulk_inventory' and exists (
              select 1 from jsonb_array_elements(v.payload->'rows') r where r->>'unitId'=u.id::text)))) pending
        left join lateral (select jsonb_agg(to_jsonb(h) order by h.observed_on desc,h.id desc) observations from (
          select o.id,o.asking_price,o.observed_on,o.source,o.availability
          from propit_ops.unit_observations o where o.unit_id=u.id order by o.observed_on desc,o.id desc limit 5
        ) h) history on true
        where u.project_id=project_key
          and (query='' or strpos(lower(u.unit_number),query)>0 or strpos(lower(u.configuration),query)>0)
          and (availability_filter is null or effective.availability=availability_filter)
          and (freshness_filter is null or effective.freshness=freshness_filter)
          and (tower_filter is null or t.name=tower_filter)
          and (floor_filter is null or f.floor_number=floor_filter)
          and (minimum_price is null or latest.asking_price>=minimum_price)
          and (maximum_price is null or latest.asking_price<=maximum_price)
          and (minimum_area is null or measure.area>=minimum_area)
          and (maximum_area is null or measure.area<=maximum_area)
          and (pending_filter is null or (pending_filter='yes')=(pending.count>0))
        order by f.floor_number desc nulls last,u.unit_number,u.id limit result_limit offset offset_rows
      ) row_data),'[]'));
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
      left join lateral (select (case when o.price_basis is null then coalesce(o.availability_observed_on,o.observed_on) else o.availability_observed_on end) observed_on,o.availability from propit_ops.unit_observations o where o.unit_id=u.id order by o.observed_on desc,o.id desc limit 1) current on true
      left join lateral (select jsonb_agg(to_jsonb(o) order by o.observed_on desc,o.id desc) history from (
        select id,observed_on,availability,asking_price,source from propit_ops.unit_observations where unit_id=u.id order by observed_on desc,id desc limit 10) o) recent on true
    ) u),'[]'));
end;
$$;

create or replace function propit_ops.proposal_quality_rules(actor uuid,project_key uuid,unit_keys uuid[],property_key uuid,full_scan boolean)
returns integer language plpgsql security definer set search_path='' as $$
declare count_issues integer:=0;
declare rows_changed integer:=0;
begin
  insert into propit_ops.data_quality_issues(issue_key,rule_id,category,severity,entity_type,record_id,title,evidence)
    select 'project-missing-rera:'||p.id,'project.missing_regulatory_reference', 'completeness','low','project',p.id,'Project has no regulatory reference',jsonb_build_object('project',p.name,'locality',p.locality)
    from propit_ops.projects p where (full_scan or p.id=project_key) and p.status<>'archived' and nullif(btrim(p.regulatory_reference),'') is null
    on conflict(issue_key) do update set last_detected_at=now(),status=case when propit_ops.data_quality_issues.status in ('resolved','dismissed') then 'reopened' else propit_ops.data_quality_issues.status end,evidence=excluded.evidence,updated_at=now();
  get diagnostics rows_changed=row_count; count_issues:=count_issues+rows_changed;
  insert into propit_ops.data_quality_issues(issue_key,rule_id,category,severity,entity_type,record_id,title,evidence)
    select 'unit-stale:'||u.id,'unit.stale_observation','freshness','medium','unit',u.id,'Unit inventory has no observation in the last 30 days',jsonb_build_object('unitNumber',u.unit_number,'projectId',u.project_id)
    from propit_ops.project_units u where (full_scan or u.id=any(unit_keys)) and not exists(select 1 from propit_ops.unit_observations o where o.unit_id=u.id and (case when o.price_basis is null then coalesce(o.availability_observed_on,o.observed_on) else o.availability_observed_on end) >= (now() at time zone 'Asia/Kolkata')::date-30)
    on conflict(issue_key) do update set last_detected_at=now(),status=case when propit_ops.data_quality_issues.status in ('resolved','dismissed') then 'reopened' else propit_ops.data_quality_issues.status end,evidence=excluded.evidence,updated_at=now();
  get diagnostics rows_changed=row_count; count_issues:=count_issues+rows_changed;
  insert into propit_ops.data_quality_issues(issue_key,rule_id,category,severity,entity_type,record_id,title,evidence)
    select 'property-unit-project:'||p.id,'property.unit_project_mismatch','consistency','high','property',p.id,'Property unit is associated with a different project',jsonb_build_object('propertyProject',p.project_id,'unitProject',u.project_id)
    from propit_ops.properties p join propit_ops.project_units u on u.id=p.unit_id where (full_scan or p.id=property_key) and p.unit_id is not null and p.project_id<>u.project_id
    on conflict(issue_key) do update set last_detected_at=now(),status=case when propit_ops.data_quality_issues.status in ('resolved','dismissed') then 'reopened' else propit_ops.data_quality_issues.status end,evidence=excluded.evidence,updated_at=now();
  get diagnostics rows_changed=row_count; count_issues:=count_issues+rows_changed;
  insert into propit_ops.data_quality_issues(issue_key,rule_id,category,severity,entity_type,record_id,title,evidence)
    select 'property-missing-approved-cover:'||p.id,'property.missing_approved_cover','completeness','high','property',p.id,'Property has no approved public cover image',jsonb_build_object('status',p.status)
    from propit_ops.properties p where (full_scan or p.id=property_key) and p.status in ('approved','published') and not exists(select 1 from propit_ops.media_links l join propit_ops.media_assets a on a.id=l.asset_id where l.target_type='property' and l.target_id=p.id and l.role='cover' and a.review_status='approved' and a.publication_status='published')
    on conflict(issue_key) do update set last_detected_at=now(),status=case when propit_ops.data_quality_issues.status in ('resolved','dismissed') then 'reopened' else propit_ops.data_quality_issues.status end,evidence=excluded.evidence,updated_at=now();
  get diagnostics rows_changed=row_count; count_issues:=count_issues+rows_changed;
  update propit_ops.data_quality_issues q set status='resolved',resolution_notes='Condition cleared during the latest database scan.',resolved_at=now(),updated_by=actor,updated_at=now()
    where (full_scan or (q.entity_type='project' and q.record_id=project_key)
      or (q.entity_type='unit' and q.record_id=any(unit_keys)) or (q.entity_type='property' and q.record_id=property_key))
      and q.status in ('open','under_review','assigned','reopened') and (
      (q.rule_id='project.missing_regulatory_reference' and exists(select 1 from propit_ops.projects p where p.id=q.record_id and (p.status='archived' or nullif(btrim(p.regulatory_reference),'') is not null))) or
      (q.rule_id='unit.stale_observation' and exists(select 1 from propit_ops.project_units u where u.id=q.record_id and exists(select 1 from propit_ops.unit_observations o where o.unit_id=u.id and (case when o.price_basis is null then coalesce(o.availability_observed_on,o.observed_on) else o.availability_observed_on end) >= (now() at time zone 'Asia/Kolkata')::date-30))) or
      (q.rule_id='property.unit_project_mismatch' and not exists(select 1 from propit_ops.properties p join propit_ops.project_units u on u.id=p.unit_id where p.id=q.record_id and p.project_id<>u.project_id)) or
      (q.rule_id='property.missing_approved_cover' and exists(select 1 from propit_ops.properties p where p.id=q.record_id and (p.status not in ('approved','published') or exists(select 1 from propit_ops.media_links l join propit_ops.media_assets a on a.id=l.asset_id where l.target_type='property' and l.target_id=p.id and l.role='cover' and a.review_status='approved' and a.publication_status='published'))))
    );
  return count_issues;
end;
$$;

create table propit_ops.proposal_quality_scan_events (
  id bigint generated always as identity primary key,
  project_id uuid not null references propit_ops.projects(id),
  actor_id uuid not null references auth.users(id),
  units_checked integer not null,
  findings integer not null,
  scanned_at timestamptz not null default now()
);
alter table propit_ops.proposal_quality_scan_events enable row level security;
revoke all on propit_ops.proposal_quality_scan_events from public,anon,authenticated,service_role;

create function propit_ops.proposal_quality_scan(actor uuid,project_key uuid,unit_keys uuid[],property_key uuid)
returns void language plpgsql set search_path='' as $$
declare issue_count integer;
begin
  issue_count:=propit_ops.proposal_quality_rules(actor,project_key,unit_keys,property_key,false);
  insert into propit_ops.proposal_quality_scan_events(actor_id,project_id,units_checked,findings)
    values(actor,project_key,coalesce(cardinality(unit_keys),0),issue_count);
end;
$$;
create or replace function propit_ops.data_quality_scan()
returns integer language sql security definer set search_path='' as $$
  select propit_ops.proposal_quality_rules(propit_ops.require_permission('quality.resolve'),null,null,null,true);
$$;
revoke all on function propit_ops.proposal_quality_rules(uuid,uuid,uuid[],uuid,boolean),
  propit_ops.proposal_quality_scan(uuid,uuid,uuid[],uuid) from public,anon,authenticated,service_role;

commit;
