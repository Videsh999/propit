begin;

create schema propit_ops;
revoke all on schema propit_ops from public, anon, authenticated, service_role;
-- Allows invoker wrappers to resolve the private functions. The schema is not on the Data API allowlist.
grant usage on schema propit_ops to authenticated;

create table propit_ops.staff_assignments (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('operations_administrator', 'property_manager', 'data_analyst'))
);

create table propit_ops.role_permissions (
  role text not null check (role in ('operations_administrator', 'property_manager', 'data_analyst')),
  permission text not null check (permission in ('listings.read', 'listings.review', 'sources.read', 'audit.read')),
  primary key (role, permission)
);

insert into propit_ops.role_permissions (role, permission) values
  ('operations_administrator', 'listings.read'),
  ('operations_administrator', 'listings.review'),
  ('operations_administrator', 'sources.read'),
  ('operations_administrator', 'audit.read'),
  ('property_manager', 'listings.read'),
  ('property_manager', 'listings.review'),
  ('data_analyst', 'sources.read');

create table propit_ops.listing_review_events (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null,
  listing_id uuid not null,
  from_status text not null check (from_status = 'pending'),
  to_status text not null check (to_status in ('approved', 'rejected')),
  reason text not null,
  created_at timestamptz not null default now(),
  unique (listing_id),
  check ((to_status = 'approved' and reason = 'intake_complete') or
         (to_status = 'rejected' and reason in ('duplicate', 'incomplete', 'inconsistent')))
);

alter table propit_ops.staff_assignments enable row level security;
alter table propit_ops.role_permissions enable row level security;
alter table propit_ops.listing_review_events enable row level security;
revoke all on all tables in schema propit_ops from public, anon, authenticated, service_role;

create index listing_submissions_staff_queue on public.listing_submissions (status, created_at desc, id desc);
create index listing_review_events_timeline on propit_ops.listing_review_events (created_at desc, id desc);

create function propit_ops.capabilities()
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
    where staff.user_id = auth.uid()
  ), 'null'::jsonb);
$$;

create function propit_ops.require_permission(required_permission text)
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
begin
  if actor is null or coalesce(auth.jwt()->>'aal', '') <> 'aal2' or not exists (
    select 1 from propit_ops.staff_assignments staff
    join propit_ops.role_permissions permission on permission.role = staff.role
    where staff.user_id = actor and permission.permission = required_permission
  ) then
    raise insufficient_privilege using message = 'Staff permission and second-factor verification are required';
  end if;
  return actor;
end;
$$;

create function propit_ops.read_workspace(
  workspace_view text, queue_status text, before_at timestamptz, before_id uuid
)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  items jsonb;
  totals jsonb;
begin
  if (before_at is null) <> (before_id is null) then raise invalid_parameter_value; end if;

  if workspace_view = 'sources' then
    perform propit_ops.require_permission('sources.read');
    return coalesce((
      select jsonb_build_object(
        'source', snapshot.source_name, 'recordedAt', snapshot.created_at,
        'listings', jsonb_array_length(snapshot.payload->'properties'),
        'projects', jsonb_array_length(snapshot.payload->'projects'),
        'developers', jsonb_array_length(snapshot.payload->'developers')
      )
      from public.catalog_snapshots snapshot where snapshot.city_slug = 'hyderabad' and snapshot.published
    ), 'null'::jsonb);
  end if;

  if workspace_view = 'audit' then
    perform propit_ops.require_permission('audit.read');
    select coalesce(jsonb_agg(to_jsonb(event) order by event.created_at desc, event.id desc), '[]'::jsonb)
    into items from (
      select id, actor_id, listing_id, from_status, to_status, reason, created_at
      from propit_ops.listing_review_events
      where before_at is null or (created_at, id) < (before_at, before_id)
      order by created_at desc, id desc limit 26
    ) event;
    return jsonb_build_object('items', items);
  end if;

  if workspace_view is distinct from 'listings' or queue_status is null
      or queue_status not in ('pending', 'approved', 'rejected') then
    raise invalid_parameter_value;
  end if;
  perform propit_ops.require_permission('listings.read');

  select coalesce(jsonb_agg(to_jsonb(listing) order by listing.created_at desc, listing.id desc), '[]'::jsonb)
  into items from (
    select id, status, created_at, payload->>'title' as title, payload->>'localitySlug' as locality,
      payload->>'listingType' as listing_type, payload->>'propertyType' as property_type,
      payload->>'areaSqft' as area_sqft, payload->>'price' as asking_price
    from public.listing_submissions
    where status = queue_status and (before_at is null or (created_at, id) < (before_at, before_id))
    order by created_at desc, id desc limit 26
  ) listing;

  select jsonb_build_object(
    'pending', count(*) filter (where status = 'pending'),
    'approved', count(*) filter (where status = 'approved'),
    'rejected', count(*) filter (where status = 'rejected')
  ) into totals from public.listing_submissions;
  return jsonb_build_object('items', items, 'totals', totals);
end;
$$;

create function propit_ops.review_listing(submission_id uuid, decision text, reason_code text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := propit_ops.require_permission('listings.review');
  current_status text;
begin
  if submission_id is null or decision is null or reason_code is null or not (
    (decision = 'approved' and reason_code = 'intake_complete') or
    (decision = 'rejected' and reason_code in ('duplicate', 'incomplete', 'inconsistent'))
  ) then raise invalid_parameter_value; end if;

  select status into current_status
  from public.listing_submissions where id = submission_id for update;
  if not found then raise no_data_found; end if;
  if current_status <> 'pending' then
    raise sqlstate 'P0004' using message = 'Submission already reviewed';
  end if;

  update public.listing_submissions set status = decision where id = submission_id;
  insert into propit_ops.listing_review_events (actor_id, listing_id, from_status, to_status, reason)
  values (actor, submission_id, current_status, decision, reason_code);
end;
$$;

revoke all on all functions in schema propit_ops from public, anon, authenticated, service_role;
grant execute on function propit_ops.capabilities(),
  propit_ops.read_workspace(text, text, timestamptz, uuid),
  propit_ops.review_listing(uuid, text, text) to authenticated;

create function public.admin_capabilities()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select propit_ops.capabilities();
$$;

create function public.admin_read_workspace(
  workspace_view text, queue_status text default 'pending',
  before_at timestamptz default null, before_id uuid default null
)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select propit_ops.read_workspace(workspace_view, queue_status, before_at, before_id);
$$;

create function public.admin_review_listing(submission_id uuid, decision text, reason_code text)
returns void language sql security invoker set search_path = '' as $$
  select propit_ops.review_listing(submission_id, decision, reason_code);
$$;

revoke all on function public.admin_capabilities(),
  public.admin_read_workspace(text, text, timestamptz, uuid),
  public.admin_review_listing(uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.admin_capabilities(),
  public.admin_read_workspace(text, text, timestamptz, uuid),
  public.admin_review_listing(uuid, text, text) to authenticated;

commit;
