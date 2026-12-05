begin;

alter table propit_ops.staff_assignments add column suspended_at timestamptz;
alter table propit_ops.staff_assignments drop constraint staff_assignments_role_check;
alter table propit_ops.role_permissions drop constraint role_permissions_role_check;
alter table propit_ops.role_permissions drop constraint role_permissions_permission_check;

alter table propit_ops.staff_assignments add check
  (role in ('operations_administrator', 'property_manager', 'data_analyst', 'verification_officer', 'super_administrator'));
alter table propit_ops.role_permissions add check
  (role in ('operations_administrator', 'property_manager', 'data_analyst', 'verification_officer', 'super_administrator'));
alter table propit_ops.role_permissions add check
  (permission in ('listings.read', 'listings.review', 'sources.read', 'audit.read',
                  'catalog.read', 'catalog.write', 'catalog.review'));

insert into propit_ops.role_permissions values
  ('operations_administrator', 'catalog.read'),
  ('operations_administrator', 'catalog.write'),
  ('operations_administrator', 'catalog.review'),
  ('property_manager', 'catalog.read'),
  ('property_manager', 'catalog.write'),
  ('verification_officer', 'catalog.read'),
  ('verification_officer', 'catalog.review');
insert into propit_ops.role_permissions (role, permission)
  select 'super_administrator', permission from propit_ops.role_permissions
  where role = 'operations_administrator';

create or replace function propit_ops.capabilities()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce((
    select jsonb_build_object(
      'role', staff.role,
      'requiresMfa', coalesce(auth.jwt()->>'aal', '') <> 'aal2',
      'permissions', case when auth.jwt()->>'aal' = 'aal2'
        then coalesce((select jsonb_agg(p.permission order by p.permission)
                       from propit_ops.role_permissions p where p.role = staff.role), '[]'::jsonb)
        else '[]'::jsonb end
    )
    from propit_ops.staff_assignments staff
    where staff.user_id = auth.uid() and staff.suspended_at is null
  ), 'null'::jsonb);
$$;

create or replace function propit_ops.require_permission(required_permission text)
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
begin
  if actor is null or coalesce(auth.jwt()->>'aal', '') <> 'aal2' or not exists (
    select 1 from propit_ops.staff_assignments staff
    join propit_ops.role_permissions permission on permission.role = staff.role
    where staff.user_id = actor and staff.suspended_at is null and permission.permission = required_permission
  ) then
    raise insufficient_privilege using message = 'Active staff permission and second-factor verification are required';
  end if;
  return actor;
end;
$$;

create table propit_ops.developers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 2 and 160),
  legal_name text not null check (length(btrim(legal_name)) between 2 and 240),
  website text check (length(website) <= 500 and website ~ '^https://[^[:space:]]+$'),
  description text not null default '' check (length(description) <= 2000),
  status text not null default 'draft' check (status in ('draft', 'submitted', 'approved', 'changes_requested', 'rejected', 'archived')),
  revision integer not null default 1 check (revision > 0),
  updated_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index developer_legal_name_unique on propit_ops.developers (lower(legal_name));

create table propit_ops.projects (
  id uuid primary key default gen_random_uuid(),
  developer_id uuid not null references propit_ops.developers(id),
  name text not null check (length(btrim(name)) between 2 and 160),
  locality text not null check (length(btrim(locality)) between 2 and 160),
  regulatory_reference text check (length(regulatory_reference) <= 120),
  description text not null default '' check (length(description) <= 2000),
  status text not null default 'draft' check (status in ('draft', 'submitted', 'approved', 'changes_requested', 'rejected', 'archived')),
  revision integer not null default 1 check (revision > 0),
  updated_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index project_developer_name_unique on propit_ops.projects (developer_id, lower(name));

create table propit_ops.catalog_events (
  id bigint generated always as identity primary key,
  actor_id uuid not null,
  developer_id uuid references propit_ops.developers(id),
  project_id uuid references propit_ops.projects(id),
  action text not null check (action in ('create', 'edit', 'submit', 'approve', 'request_changes', 'reject', 'archive', 'restore')),
  details jsonb not null,
  created_at timestamptz not null default now(),
  check (num_nonnulls(developer_id, project_id) = 1)
);
create index developer_event_history on propit_ops.catalog_events (developer_id, id desc) where developer_id is not null;
create index project_event_history on propit_ops.catalog_events (project_id, id desc) where project_id is not null;

alter table propit_ops.developers enable row level security;
alter table propit_ops.projects enable row level security;
alter table propit_ops.catalog_events enable row level security;
revoke all on propit_ops.developers, propit_ops.projects, propit_ops.catalog_events from public, anon, authenticated, service_role;

create function propit_ops.catalog_read(kind text, record_id uuid, page_offset integer)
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
             p.description, p.status, p.revision, p.updated_at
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

create function propit_ops.catalog_write(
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
     or operation not in ('create', 'edit', 'submit', 'approve', 'request_changes', 'reject', 'archive', 'restore') then
    raise invalid_parameter_value;
  end if;
  actor := propit_ops.require_permission(case when operation in ('approve', 'request_changes', 'reject', 'archive', 'restore')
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
    when operation = 'approve' and previous_status = 'submitted' then 'approved'
    when operation = 'request_changes' and previous_status = 'submitted' then 'changes_requested'
    when operation = 'reject' and previous_status = 'submitted' then 'rejected'
    when operation = 'archive' and previous_status in ('approved', 'draft', 'rejected', 'changes_requested') then 'archived'
    when operation = 'restore' and previous_status = 'archived' then 'draft'
  end;
  if next_status is null then raise sqlstate 'P0004' using message = 'This change is unavailable in the current status'; end if;
  if operation in ('approve', 'request_changes', 'reject') and actor = previous_editor then
    raise insufficient_privilege using message = 'A different staff member must review this submission';
  end if;

  if operation in ('create', 'edit') and jsonb_typeof(fields) is distinct from 'object' then
    raise invalid_parameter_value;
  end if;
  if kind = 'project' and operation in ('create', 'edit', 'submit', 'approve') then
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
    insert into propit_ops.projects (developer_id, name, locality, regulatory_reference, description, updated_by)
    values (linked_developer, btrim(fields->>'name'), btrim(fields->>'locality'),
            nullif(btrim(fields->>'regulatoryReference'), ''), coalesce(btrim(fields->>'description'), ''), actor)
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
      status = next_status, revision = revision + 1, updated_by = actor, updated_at = now()
    where id = saved_id;
  end if;

  insert into propit_ops.catalog_events (actor_id, developer_id, project_id, action, details)
  values (actor, case when kind = 'developer' then saved_id end, case when kind = 'project' then saved_id end,
          operation, jsonb_build_object('from', previous_status, 'to', next_status, 'previousRevision', previous_revision));
  return saved_id;
end;
$$;

create function public.admin_catalog_read(kind text, record_id uuid, page_offset integer)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select propit_ops.catalog_read(kind, record_id, page_offset);
$$;
create function public.admin_catalog_write(kind text, operation text, record_id uuid, expected_revision integer, fields jsonb)
returns uuid language sql security invoker set search_path = '' as $$
  select propit_ops.catalog_write(kind, operation, record_id, expected_revision, fields);
$$;

revoke all on function propit_ops.catalog_read(text, uuid, integer),
  propit_ops.catalog_write(text, text, uuid, integer, jsonb),
  public.admin_catalog_read(text, uuid, integer),
  public.admin_catalog_write(text, text, uuid, integer, jsonb) from public, anon, authenticated, service_role;
grant execute on function propit_ops.catalog_read(text, uuid, integer),
  propit_ops.catalog_write(text, text, uuid, integer, jsonb),
  public.admin_catalog_read(text, uuid, integer),
  public.admin_catalog_write(text, text, uuid, integer, jsonb) to authenticated;


create table propit_ops.project_towers (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references propit_ops.projects(id),
  name text not null check (length(btrim(name)) between 1 and 100),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  unique (project_id, id)
);
create unique index project_tower_name_unique on propit_ops.project_towers (project_id, lower(name));

create table propit_ops.project_floors (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  tower_id uuid not null,
  floor_number integer not null check (floor_number between -20 and 300),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  foreign key (project_id, tower_id) references propit_ops.project_towers(project_id, id),
  unique (tower_id, floor_number),
  unique (project_id, id)
);

create table propit_ops.project_units (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references propit_ops.projects(id),
  floor_id uuid,
  unit_number text not null check (length(btrim(unit_number)) between 1 and 80),
  configuration text not null check (length(btrim(configuration)) between 1 and 100),
  carpet_sqft numeric(10,2) not null check (carpet_sqft between 0.01 and 1000000),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  foreign key (project_id, floor_id) references propit_ops.project_floors(project_id, id)
);
create unique index project_unit_number_unique on propit_ops.project_units
  (project_id, floor_id, lower(unit_number)) nulls not distinct;

create table propit_ops.unit_observations (
  id bigint generated always as identity primary key,
  unit_id uuid not null references propit_ops.project_units(id),
  asking_price numeric(14,2) not null check (asking_price between 0.01 and 100000000000),
  availability text not null check (availability in ('available', 'reserved', 'sold', 'blocked', 'under_negotiation', 'unconfirmed')),
  source text not null check (length(btrim(source)) between 2 and 240),
  observed_on date not null,
  recorded_at timestamptz not null default now(),
  recorded_by uuid not null
);
create index unit_observations_recent on propit_ops.unit_observations (unit_id, observed_on desc, id desc);

alter table propit_ops.project_towers enable row level security;
alter table propit_ops.project_floors enable row level security;
alter table propit_ops.project_units enable row level security;
alter table propit_ops.unit_observations enable row level security;
revoke all on propit_ops.project_towers, propit_ops.project_floors, propit_ops.project_units, propit_ops.unit_observations
  from public, anon, authenticated, service_role;

create function propit_ops.inventory_read(project uuid, page_offset integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform propit_ops.require_permission('catalog.read');
  if project is null or page_offset is null or page_offset not between 0 and 100000 then raise invalid_parameter_value; end if;
  if not exists (select 1 from propit_ops.projects p where p.id = project) then raise no_data_found; end if;
  return jsonb_build_object(
    'towers', coalesce((
      select jsonb_agg(to_jsonb(t) order by t.name, t.id) from (
        select id, name from propit_ops.project_towers where project_id = project order by name, id limit 400
      ) t
    ), '[]'),
    'floors', coalesce((
      select jsonb_agg(to_jsonb(f) order by f.tower_name, f.floor_number, f.id) from (
        select f.id, t.name as tower_name, f.floor_number
        from propit_ops.project_floors f join propit_ops.project_towers t on t.id = f.tower_id
        where f.project_id = project order by t.name, f.floor_number, f.id limit 1000
      ) f
    ), '[]'),
    'units', coalesce((
      select jsonb_agg(to_jsonb(u) order by u.unit_number, u.id) from (
        select u.id, u.unit_number, u.configuration, u.carpet_sqft, f.floor_number, t.name as tower_name,
          case when current.observed_on < (now() at time zone 'Asia/Kolkata')::date - 30
               then 'unconfirmed' else coalesce(current.availability, 'unconfirmed') end as availability,
          coalesce(current.observed_on < (now() at time zone 'Asia/Kolkata')::date - 30, false) as stale,
          coalesce(recent.history, '[]') as history
        from (
          select * from propit_ops.project_units where project_id = project
          order by unit_number, id limit 26 offset page_offset
        ) u
        left join propit_ops.project_floors f on f.id = u.floor_id
        left join propit_ops.project_towers t on t.id = f.tower_id
        left join lateral (
          select o.observed_on, o.availability from propit_ops.unit_observations o
          where o.unit_id = u.id order by o.observed_on desc, o.id desc limit 1
        ) current on true
        left join lateral (
          select jsonb_agg(to_jsonb(o) order by o.observed_on desc, o.id desc) as history from (
            select id, observed_on, availability, asking_price, source
            from propit_ops.unit_observations where unit_id = u.id
            order by observed_on desc, id desc limit 10
          ) o
        ) recent on true
      ) u
    ), '[]')
  );
end;
$$;

create function propit_ops.inventory_write(project uuid, operation text, fields jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := propit_ops.require_permission('catalog.write');
  unit_key uuid;
  observation_date date;
begin
  if jsonb_typeof(fields) is distinct from 'object' or operation is null
    or operation not in ('tower', 'floor', 'unit', 'observation') then raise invalid_parameter_value; end if;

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
    when 'observation' then
      observation_date := (fields->>'observedOn')::date;
      if observation_date is null or not isfinite(observation_date)
        or observation_date > (now() at time zone 'Asia/Kolkata')::date then raise invalid_parameter_value; end if;
      select id into strict unit_key from propit_ops.project_units
        where project_id = project and id = (fields->>'unitId')::uuid for update;
      insert into propit_ops.unit_observations (unit_id, asking_price, availability, source, observed_on, recorded_by)
      select unit_key, (fields->>'askingPrice')::numeric, fields->>'availability',
             btrim(fields->>'source'), observation_date, actor
      where not exists (
        select 1 from propit_ops.unit_observations o where o.id = (
          select recent.id from propit_ops.unit_observations recent where recent.unit_id = unit_key order by recent.id desc limit 1
        ) and o.observed_on = observation_date and o.asking_price = (fields->>'askingPrice')::numeric
          and o.availability = fields->>'availability' and o.source = btrim(fields->>'source')
      );
  end case;
end;
$$;

create function public.admin_inventory_read(project uuid, page_offset integer)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select propit_ops.inventory_read(project, page_offset);
$$;
create function public.admin_inventory_write(project uuid, operation text, fields jsonb)
returns void language sql security invoker set search_path = '' as $$
  select propit_ops.inventory_write(project, operation, fields);
$$;
revoke all on function propit_ops.inventory_read(uuid, integer), propit_ops.inventory_write(uuid, text, jsonb),
  public.admin_inventory_read(uuid, integer), public.admin_inventory_write(uuid, text, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function propit_ops.inventory_read(uuid, integer), propit_ops.inventory_write(uuid, text, jsonb),
  public.admin_inventory_read(uuid, integer), public.admin_inventory_write(uuid, text, jsonb)
  to authenticated;


create table propit_ops.organizations (
  id uuid primary key default gen_random_uuid(),
  developer_id uuid not null unique references propit_ops.developers(id),
  created_at timestamptz not null default now()
);
create table propit_ops.organization_members (
  organization_id uuid not null references propit_ops.organizations(id),
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('representative', 'organization_administrator')),
  created_at timestamptz not null default now(),
  suspended_at timestamptz,
  primary key (organization_id, user_id)
);
create index organization_members_active_user on propit_ops.organization_members (user_id, organization_id) where suspended_at is null;

alter table propit_ops.organizations enable row level security;
alter table propit_ops.organization_members enable row level security;
revoke all on propit_ops.organizations, propit_ops.organization_members from public, anon, authenticated, service_role;

create function propit_ops.create_developer_organization()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  insert into propit_ops.organizations (developer_id) values (new.id);
  return new;
end;
$$;
revoke all on function propit_ops.create_developer_organization() from public, anon, authenticated, service_role;
create trigger create_developer_organization after insert on propit_ops.developers
  for each row execute function propit_ops.create_developer_organization();

create function propit_ops.developer_portal(organization uuid, page_offset integer)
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
    where m.user_id = actor and m.suspended_at is null
  ) membership;
  if organization is not null then
    select o.developer_id into selected_developer
    from propit_ops.organization_members m
    join propit_ops.organizations o on o.id = m.organization_id
    join propit_ops.developers d on d.id = o.developer_id and d.status = 'approved'
    where m.user_id = actor and m.suspended_at is null and o.id = organization;
    if not found then raise insufficient_privilege; end if;
    select jsonb_agg(to_jsonb(project) order by project.name, project.id) into projects from (
      select id, name, locality, status from propit_ops.projects
      where developer_id = selected_developer and status = 'approved'
      order by name, id limit 26 offset page_offset
    ) project;
  end if;
  return jsonb_build_object('organizations', coalesce(organizations, '[]'), 'projects', coalesce(projects, '[]'));
end;
$$;
create function public.developer_portal(organization uuid, page_offset integer)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select propit_ops.developer_portal(organization, page_offset);
$$;
revoke all on function propit_ops.developer_portal(uuid, integer), public.developer_portal(uuid, integer)
  from public, anon, authenticated, service_role;
grant execute on function propit_ops.developer_portal(uuid, integer), public.developer_portal(uuid, integer) to authenticated;

commit;
