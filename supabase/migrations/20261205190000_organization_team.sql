begin;

alter table propit_ops.organization_members
  add column revoked_at timestamptz,
  add column invited_by uuid references auth.users(id) on delete set null,
  add column project_ids uuid[],
  add column revision integer not null default 1;

create table propit_ops.organization_invitations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references propit_ops.organizations(id),
  email text not null,
  role text not null,
  project_ids uuid[],
  invited_by uuid not null references auth.users(id),
  token_hash bytea not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null check (expires_at > created_at),
  closed_at timestamptz,
  outcome text check (outcome in ('accepted','declined','revoked')),
  check ((closed_at is null) = (outcome is null))
);
create index organization_invite_history on propit_ops.organization_invitations(organization_id,created_at desc);
create index organization_invite_budget on propit_ops.organization_invitations(invited_by,created_at desc);

create table propit_ops.organization_membership_events (
  id bigint generated always as identity primary key,
  organization_id uuid not null references propit_ops.organizations(id),
  actor_id uuid not null,
  target_id uuid not null,
  action text not null,
  details jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index organization_membership_history on propit_ops.organization_membership_events(organization_id,id desc);

create table propit_ops.organization_invitation_budget (
  user_id uuid primary key references auth.users(id) on delete cascade,
  window_start timestamptz not null,
  attempts integer not null
);
alter table propit_ops.organization_invitations enable row level security;
alter table propit_ops.organization_membership_events enable row level security;
alter table propit_ops.organization_invitation_budget enable row level security;
revoke all on propit_ops.organization_invitations, propit_ops.organization_membership_events,
  propit_ops.organization_invitation_budget from public, anon, authenticated, service_role;

create or replace function propit_ops.developer_has_permission(org_id uuid, requested_permission text)
returns boolean language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from propit_ops.organization_members m
    join propit_ops.organizations o on o.id=m.organization_id
    join propit_ops.developers d on d.id=o.developer_id and d.status='approved'
    where m.organization_id=org_id and m.user_id=auth.uid() and m.suspended_at is null and m.revoked_at is null
      and requested_permission=any(propit_ops.developer_role_permissions(m.role))
  );
$$;

-- NULL means all projects. An empty assignment gives access to no projects.
create function propit_ops.developer_project_scope(org_id uuid, project_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from propit_ops.organization_members m
    join propit_ops.organizations o on o.id=m.organization_id
    join propit_ops.developers d on d.id=o.developer_id and d.status='approved'
    where m.organization_id=org_id and m.user_id=auth.uid() and m.suspended_at is null and m.revoked_at is null
      and (m.project_ids is null or project_id=any(m.project_ids))
      and (project_id is null or exists (
        select 1 from propit_ops.projects p where p.id=project_id and p.developer_id=o.developer_id
      ))
  );
$$;

create function propit_ops.team_may_assign(org_id uuid, actor uuid, candidate text)
returns boolean language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from propit_ops.organization_members m
    join propit_ops.organizations o on o.id=m.organization_id
    join propit_ops.developers d on d.id=o.developer_id and d.status='approved'
    where m.organization_id=org_id and m.user_id=actor and m.suspended_at is null and m.revoked_at is null
      and m.project_ids is null and m.role in ('organization_owner','organization_administrator')
      and candidate <> 'organization_owner'
      and (candidate <> 'organization_administrator' or m.role='organization_owner')
      and cardinality(propit_ops.developer_role_permissions(candidate))>0
      and propit_ops.developer_role_permissions(candidate)<@propit_ops.developer_role_permissions(m.role)
  );
$$;

create function propit_ops.team_validate_projects(org_id uuid, projects uuid[])
returns void language plpgsql stable set search_path='' as $$
begin
  if cardinality(projects)>200 or exists (
    select 1 from unnest(projects) as selected(id)
    where not exists (
      select 1 from propit_ops.organizations o
      join propit_ops.projects p on p.developer_id=o.developer_id
      where o.id=org_id and p.id=selected.id
    )
  ) then raise insufficient_privilege; end if;
end;
$$;

create function propit_ops.team_invite(org_id uuid, email_address text, member_role text, projects uuid[], valid_hours integer, replace_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  secret text;
  invite propit_ops.organization_invitations;
begin
  if actor is null then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text, 942));
  perform 1 from propit_ops.organizations where id=org_id for update;
  if replace_id is not null then
    select * into invite from propit_ops.organization_invitations
      where id=replace_id and organization_id=org_id and outcome is null for update;
    if not found then raise insufficient_privilege; end if;
    email_address := invite.email;
    member_role := invite.role;
    projects := invite.project_ids;
  end if;
  if not propit_ops.team_may_assign(org_id,actor,member_role)
    or (member_role='organization_administrator' and projects is not null) then raise insufficient_privilege; end if;
  perform propit_ops.team_validate_projects(org_id,projects);
  email_address := lower(btrim(email_address));
  if email_address is null or length(email_address)>254 or email_address !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
     or valid_hours is null or valid_hours not between 1 and 168 then raise invalid_parameter_value; end if;
  if (select count(*) from propit_ops.organization_invitations where invited_by=actor and created_at>now()-interval '1 hour')>=20
    then raise sqlstate 'P0004' using message='Invitation creation limit reached'; end if;
  if exists (
    select 1 from propit_ops.organization_members m join auth.users u on u.id=m.user_id
    where m.organization_id=org_id and lower(u.email)=email_address
  ) then raise unique_violation; end if;
  if replace_id is not null then
    update propit_ops.organization_invitations set closed_at=now(),outcome='revoked' where id=replace_id;
    insert into propit_ops.organization_membership_events(organization_id,actor_id,target_id,action)
      values(org_id,actor,replace_id,'invitation_rotated');
  end if;
  if exists (select 1 from propit_ops.organization_invitations i
    where i.organization_id=org_id and i.email=email_address and i.outcome is null and i.expires_at>now())
    then raise unique_violation; end if;
  secret := replace(gen_random_uuid()::text || gen_random_uuid()::text,'-','');
  insert into propit_ops.organization_invitations(organization_id,email,role,project_ids,invited_by,token_hash,expires_at)
    values(org_id,email_address,member_role,projects,actor,sha256(convert_to(secret,'UTF8')),now()+make_interval(hours=>valid_hours))
    returning * into invite;
  insert into propit_ops.organization_membership_events(organization_id,actor_id,target_id,action,details)
    values(org_id,actor,invite.id,'invitation_created',jsonb_build_object('role',member_role,'projectIds',projects));
  return jsonb_build_object('token',secret,'expiresAt',invite.expires_at);
end;
$$;

create function propit_ops.team_invitation(secret text, operation text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  invite propit_ops.organization_invitations;
  verified_email text;
  org_name text;
  attempt_count integer;
begin
  if actor is null or operation is null or operation not in ('inspect','accept','decline')
    or secret is null or secret !~ '^[a-f0-9]{64}$' then return jsonb_build_object('status','unavailable'); end if;
  insert into propit_ops.organization_invitation_budget(user_id,window_start,attempts)
    values(actor,now(),1)
    on conflict (user_id) do update set
      attempts=case when organization_invitation_budget.window_start<=now()-interval '10 minutes' then 1
        else least(organization_invitation_budget.attempts+1,31) end,
      window_start=case when organization_invitation_budget.window_start<=now()-interval '10 minutes' then now()
        else organization_invitation_budget.window_start end
    returning attempts into attempt_count;
  if attempt_count>30 then return jsonb_build_object('status','rate_limited'); end if;
  select * into invite from propit_ops.organization_invitations where token_hash=sha256(convert_to(secret,'UTF8'));
  if not found then return jsonb_build_object('status','unavailable'); end if;
  perform 1 from propit_ops.organizations where id=invite.organization_id for update;
  select * into invite from propit_ops.organization_invitations where id=invite.id for update;
  select lower(u.email) into verified_email from auth.users u where u.id=actor and u.email_confirmed_at is not null;
  if verified_email is distinct from invite.email then return jsonb_build_object('status','account_mismatch'); end if;
  if invite.outcome is not null then return jsonb_build_object('status',case when invite.outcome='accepted' then 'already_accepted' else invite.outcome end); end if;
  if invite.expires_at<=clock_timestamp() then return jsonb_build_object('status','expired'); end if;
  if not propit_ops.team_may_assign(invite.organization_id,invite.invited_by,invite.role)
    or not exists(select 1 from propit_ops.organizations o join propit_ops.developers d on d.id=o.developer_id
      where o.id=invite.organization_id and d.status='approved')
    then return jsonb_build_object('status','unavailable'); end if;
  perform propit_ops.team_validate_projects(invite.organization_id,invite.project_ids);
  select d.name into org_name from propit_ops.organizations o join propit_ops.developers d on d.id=o.developer_id
    where o.id=invite.organization_id;
  if operation='inspect' then
    return jsonb_build_object('status','pending','organization',org_name,'role',invite.role,'expiresAt',invite.expires_at,
      'projects',case when invite.project_ids is null then null else coalesce(
        (select jsonb_agg(p.name order by p.name) from propit_ops.projects p where p.id=any(invite.project_ids)),'[]') end);
  end if;
  if operation='accept' then
    insert into propit_ops.organization_members(organization_id,user_id,role,project_ids,invited_by)
      values(invite.organization_id,actor,invite.role,invite.project_ids,invite.invited_by) on conflict do nothing;
    if not found then return jsonb_build_object('status','existing_membership'); end if;
  end if;
  update propit_ops.organization_invitations set closed_at=now(),outcome=case when operation='accept' then 'accepted' else 'declined' end
    where id=invite.id returning * into invite;
  insert into propit_ops.organization_membership_events(organization_id,actor_id,target_id,action,details)
    values(invite.organization_id,actor,invite.id,'invitation_'||invite.outcome,'{}');
  if operation='accept' then
    insert into propit_ops.organization_membership_events(organization_id,actor_id,target_id,action,details)
      values(invite.organization_id,actor,actor,'membership_activated',jsonb_build_object('role',invite.role,'projectIds',invite.project_ids));
  end if;
  return jsonb_build_object('status',invite.outcome,'organizationId',invite.organization_id);
end;
$$;

create function propit_ops.team_change(org_id uuid, target uuid, operation text, member_role text, projects uuid[], expected_revision integer)
returns void language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  previous propit_ops.organization_members;
  updated propit_ops.organization_members;
  invite propit_ops.organization_invitations;
begin
  perform 1 from propit_ops.organizations where id=org_id for update;
  if operation='revoke_invitation' then
    select * into invite from propit_ops.organization_invitations where id=target and organization_id=org_id and outcome is null for update;
    if not found or not propit_ops.team_may_assign(org_id,actor,invite.role) then raise insufficient_privilege; end if;
    update propit_ops.organization_invitations set closed_at=now(),outcome='revoked' where id=target;
    insert into propit_ops.organization_membership_events(organization_id,actor_id,target_id,action)
      values(org_id,actor,target,'invitation_revoked');
    return;
  end if;
  select * into previous from propit_ops.organization_members where organization_id=org_id and user_id=target for update;
  if not found or target=actor or not propit_ops.team_may_assign(org_id,actor,previous.role) then raise insufficient_privilege; end if;
  if previous.revision is distinct from expected_revision or previous.revoked_at is not null then raise sqlstate 'P0004'; end if;
  case operation
    when 'update' then
      if not propit_ops.team_may_assign(org_id,actor,member_role)
        or (member_role='organization_administrator' and projects is not null) then raise insufficient_privilege; end if;
      perform propit_ops.team_validate_projects(org_id,projects);
      update propit_ops.organization_members set role=member_role,project_ids=projects,revision=revision+1
        where organization_id=org_id and user_id=target returning * into updated;
    when 'suspend' then
      if previous.suspended_at is not null then raise sqlstate 'P0004'; end if;
      update propit_ops.organization_members set suspended_at=now(),revision=revision+1
        where organization_id=org_id and user_id=target returning * into updated;
    when 'restore' then
      if previous.suspended_at is null then raise sqlstate 'P0004'; end if;
      update propit_ops.organization_members set suspended_at=null,revision=revision+1
        where organization_id=org_id and user_id=target returning * into updated;
    when 'revoke' then
      -- Existing access checks also treat revoked members as suspended.
      update propit_ops.organization_members set revoked_at=now(),suspended_at=coalesce(suspended_at,now()),revision=revision+1
        where organization_id=org_id and user_id=target returning * into updated;
    else raise invalid_parameter_value;
  end case;
  -- Pending invitations must not regain authority when a former manager is restored.
  if operation in ('suspend','revoke') or (operation='update' and updated.role<>previous.role) then
    with closed as (
      update propit_ops.organization_invitations set closed_at=now(),outcome='revoked'
      where organization_id=org_id and invited_by=target and outcome is null returning id
    )
    insert into propit_ops.organization_membership_events(organization_id,actor_id,target_id,action)
      select org_id,actor,id,'invitation_revoked' from closed;
  end if;
  insert into propit_ops.organization_membership_events(organization_id,actor_id,target_id,action,details)
    values(org_id,actor,target,'membership_'||operation,
      jsonb_build_object('before',jsonb_build_object('role',previous.role,'projectIds',previous.project_ids,'suspended',previous.suspended_at is not null),
        'after',jsonb_build_object('role',updated.role,'projectIds',updated.project_ids,'suspended',updated.suspended_at is not null,'revoked',updated.revoked_at is not null)));
end;
$$;

create function propit_ops.team_read(org_id uuid, filters jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  actor_role text;
  developer_key uuid;
  query text := left(btrim(coalesce(filters->>'q','')),100);
  role_filter text := nullif(filters->>'role','');
  status_filter text := nullif(filters->>'status','');
  project_filter uuid := nullif(filters->>'project','')::uuid;
  offset_rows integer := coalesce((filters->>'offset')::integer,0);
begin
  if not propit_ops.developer_has_permission(org_id,'organization.members.manage')
    or not propit_ops.developer_project_scope(org_id,null) then raise insufficient_privilege; end if;
  if offset_rows not between 0 and 100000 then raise invalid_parameter_value; end if;
  select m.role,o.developer_id into strict actor_role,developer_key
  from propit_ops.organization_members m join propit_ops.organizations o on o.id=m.organization_id
  where m.organization_id=org_id and m.user_id=auth.uid();
  perform propit_ops.team_validate_projects(org_id,array_remove(array[project_filter],null));
  return jsonb_build_object(
    'role',actor_role,
    'permissions',(select jsonb_object_agg(r,propit_ops.developer_role_permissions(r)) from
      unnest(array['organization_owner','organization_administrator','project_manager','inventory_manager','sales_manager',
        'sales_representative','marketing_manager','document_manager','read_only_analyst','representative']) r),
    'projects',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name) order by p.name,p.id)
      from propit_ops.projects p where p.developer_id=developer_key),'[]'),
    'members',coalesce((select jsonb_agg(to_jsonb(entry) order by entry.position) from (
      select m.user_id id,u.email,coalesce(nullif(to_jsonb(u)->'raw_user_meta_data'->>'full_name',''),u.email) name,
        m.role,m.project_ids,m.created_at,m.invited_by,m.revision,member_state.status,
        propit_ops.team_may_assign(org_id,auth.uid(),m.role) and m.user_id<>auth.uid() and m.revoked_at is null manageable,
        row_number() over (order by
          case when filters->>'sort'='newest' then m.created_at end desc,
          lower(u.email),m.user_id) position
      from propit_ops.organization_members m join auth.users u on u.id=m.user_id
      cross join lateral (select case when m.revoked_at is not null then 'revoked'
        when m.suspended_at is not null then 'suspended' else 'active' end status) member_state
      where m.organization_id=org_id and (role_filter is null or m.role=role_filter)
        and (status_filter is null or member_state.status=status_filter)
        and (project_filter is null or m.project_ids is null or project_filter=any(m.project_ids))
        and (query='' or strpos(lower(u.email),lower(query))>0 or
          strpos(lower(coalesce(to_jsonb(u)->'raw_user_meta_data'->>'full_name','')),lower(query))>0)
      order by position limit 26 offset offset_rows
    ) entry),'[]'),
    'invitations',coalesce((select jsonb_agg(to_jsonb(entry) order by entry.created_at desc,entry.id) from (
      select i.id,i.email,i.role,i.project_ids,i.invited_by,i.created_at,i.expires_at,
        case when i.outcome is not null then i.outcome when i.expires_at<=now() then 'expired' else 'pending' end status,
        propit_ops.team_may_assign(org_id,auth.uid(),i.role) and i.outcome is null manageable
      from propit_ops.organization_invitations i where i.organization_id=org_id
      order by i.created_at desc,i.id limit 50
    ) entry),'[]'),
    'events',case when actor_role='organization_owner' then coalesce((select jsonb_agg(to_jsonb(e) order by e.id desc) from (
      select id,actor_id,target_id,action,details,created_at from propit_ops.organization_membership_events
      where organization_id=org_id order by id desc limit 50
    ) e),'[]') else '[]' end);
end;
$$;

create function propit_ops.developer_project_workspace(org_id uuid, project_key uuid)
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
        join lateral (select ob.availability,ob.observed_on from propit_ops.unit_observations ob where ob.unit_id=u.id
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

revoke all on function propit_ops.developer_project_scope(uuid,uuid),
  propit_ops.team_may_assign(uuid,uuid,text),propit_ops.team_validate_projects(uuid,uuid[])
  from public,anon,authenticated,service_role;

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
        left join lateral (select o.availability,o.observed_on from propit_ops.unit_observations o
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

create or replace function propit_ops.developer_submission_write(org_id uuid, submission_id uuid, expected_revision integer, kind text, payload jsonb, operation text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare actor uuid:=auth.uid(); item propit_ops.developer_submissions; next_revision integer; digest text; project_key uuid;
begin
  if actor is null or not propit_ops.developer_has_permission(org_id,case when kind='company_profile' then 'organization.update' when kind in ('project','project_revision') then 'projects.submit' when kind in ('price_observation') then 'pricing.submit' when kind in ('availability_observation') then 'availability.submit' when kind in ('media') then 'media.submit' when kind in ('document') then 'documents.submit' when kind in ('import') then 'inventory.submit' else 'inventory.submit' end)
    or jsonb_typeof(payload) is distinct from 'object' or operation is null or operation not in ('save','submit','cancel') then raise insufficient_privilege; end if;
  if kind not in ('company_profile','project','project_revision','unit','inventory_revision','price_observation','availability_observation','property_draft','media','document','import') then raise invalid_parameter_value; end if;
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

create or replace function propit_ops.developer_submission_read(org_id uuid, page_offset integer) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if page_offset not between 0 and 100000 or not propit_ops.developer_has_permission(org_id,'organization.read') then raise insufficient_privilege; end if;
  return jsonb_build_object('organizationId',org_id,'submissions',coalesce((select jsonb_agg(jsonb_build_object(
    'id',s.id,'projectId',s.target_id,'submittedAt',s.submitted_at,'type',s.submission_type,'status',s.status,'revision',s.revision,'submittedBy',s.submitted_by,
    'feedback',s.feedback,'updatedAt',s.updated_at,'payload',v.payload,'events',coalesce(e.events,'[]'::jsonb)) order by s.updated_at desc)
    from (select * from propit_ops.developer_submissions where organization_id=org_id and propit_ops.developer_project_scope(org_id,target_id) order by updated_at desc limit 51 offset page_offset) s
    left join propit_ops.developer_submission_versions v on v.submission_id=s.id and v.revision=s.revision
    left join lateral (select jsonb_agg(jsonb_build_object('action',x.action,'revision',x.revision,'details',x.details,'createdAt',x.created_at) order by x.id desc) events
      from (select * from propit_ops.developer_submission_events where submission_id=s.id order by id desc limit 20) x) e on true
    ),'[]'));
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
    'units',jsonb_build_object('total',count(distinct u.id),'available',count(distinct u.id) filter(where current.availability='available' and not coalesce(current.stale,false)),
      'reserved',count(distinct u.id) filter(where current.availability='reserved' and not coalesce(current.stale,false)),'sold',count(distinct u.id) filter(where current.availability='sold' and not coalesce(current.stale,false)),
      'unconfirmed',count(distinct u.id) filter(where current.availability is null or current.availability='unconfirmed' or current.stale),
      'stale',count(distinct u.id) filter(where current.stale)),
    'pendingSubmissions',(select count(*) from propit_ops.developer_submissions s where s.organization_id=org_id and propit_ops.developer_project_scope(org_id,s.target_id) and s.status in ('submitted','under_review','changes_requested')),
    'recentActivity',coalesce((select jsonb_agg(jsonb_build_object('type',s.submission_type,'status',s.status,'updatedAt',s.updated_at) order by s.updated_at desc)
      from (select submission_type,status,updated_at from propit_ops.developer_submissions where organization_id=org_id and propit_ops.developer_project_scope(org_id,target_id) order by updated_at desc limit 8) s),'[]'),
    'customerEnquiriesAvailable',false,'analyticsAvailable',false)
  into result from propit_ops.developers d
  left join propit_ops.projects p on p.developer_id=d.id and propit_ops.developer_project_scope(org_id,p.id)
  left join propit_ops.project_units u on u.project_id=p.id and propit_ops.developer_has_permission(org_id,'inventory.read')
  left join lateral (select o.availability,(o.observed_on < (now() at time zone 'Asia/Kolkata')::date-30) stale
    from propit_ops.unit_observations o where o.unit_id=u.id order by o.observed_on desc,o.id desc limit 1) current on true
  where d.id=developer_key group by d.id,d.name;
  return result;
end;
$$;

create function public.team_invite(org_id uuid, email_address text, member_role text, projects uuid[], valid_hours integer, replace_id uuid)
returns jsonb language sql security invoker set search_path='' as $$
  select propit_ops.team_invite(org_id, email_address, member_role, projects, valid_hours, replace_id);
$$;
revoke all on function public.team_invite(uuid, text, text, uuid[], integer, uuid), propit_ops.team_invite(uuid, text, text, uuid[], integer, uuid) from public,anon,authenticated,service_role;
grant execute on function public.team_invite(uuid, text, text, uuid[], integer, uuid), propit_ops.team_invite(uuid, text, text, uuid[], integer, uuid) to authenticated;

create function public.team_invitation(secret text, operation text)
returns jsonb language sql security invoker set search_path='' as $$
  select propit_ops.team_invitation(secret, operation);
$$;
revoke all on function public.team_invitation(text, text), propit_ops.team_invitation(text, text) from public,anon,authenticated,service_role;
grant execute on function public.team_invitation(text, text), propit_ops.team_invitation(text, text) to authenticated;

create function public.team_change(org_id uuid, target uuid, operation text, member_role text, projects uuid[], expected_revision integer)
returns void language sql security invoker set search_path='' as $$
  select propit_ops.team_change(org_id, target, operation, member_role, projects, expected_revision);
$$;
revoke all on function public.team_change(uuid, uuid, text, text, uuid[], integer), propit_ops.team_change(uuid, uuid, text, text, uuid[], integer) from public,anon,authenticated,service_role;
grant execute on function public.team_change(uuid, uuid, text, text, uuid[], integer), propit_ops.team_change(uuid, uuid, text, text, uuid[], integer) to authenticated;

create function public.team_read(org_id uuid, filters jsonb)
returns jsonb language sql security invoker set search_path='' as $$
  select propit_ops.team_read(org_id, filters);
$$;
revoke all on function public.team_read(uuid, jsonb), propit_ops.team_read(uuid, jsonb) from public,anon,authenticated,service_role;
grant execute on function public.team_read(uuid, jsonb), propit_ops.team_read(uuid, jsonb) to authenticated;

create function public.developer_project_workspace(org_id uuid, project_key uuid)
returns jsonb language sql security invoker set search_path='' as $$
  select propit_ops.developer_project_workspace(org_id, project_key);
$$;
revoke all on function public.developer_project_workspace(uuid, uuid), propit_ops.developer_project_workspace(uuid, uuid) from public,anon,authenticated,service_role;
grant execute on function public.developer_project_workspace(uuid, uuid), propit_ops.developer_project_workspace(uuid, uuid) to authenticated;

create function propit_ops.developer_inventory(org_id uuid, project_key uuid, filters jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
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
    'canPrice',propit_ops.developer_has_permission(org_id,'pricing.submit'),
    'canAvailability',propit_ops.developer_has_permission(org_id,'availability.submit'),
    'towers',coalesce((select jsonb_agg(t.name order by t.name) from propit_ops.project_towers t where t.project_id=project_key),'[]'),
    'units',coalesce((select jsonb_agg(to_jsonb(row_data) order by row_data.floor_number desc nulls last,row_data.unit_number,row_data.id)
      from (
        select u.id,u.unit_number,u.configuration,u.carpet_sqft,u.built_up_sqft,u.saleable_sqft,
          f.floor_number,t.name as tower,latest.asking_price,latest.observed_on,latest.source,
          effective.availability,effective.freshness,
          pending.count as pending,coalesce(history.observations,'[]') as history
        from propit_ops.project_units u
        left join propit_ops.project_floors f on f.id=u.floor_id
        left join propit_ops.project_towers t on t.id=f.tower_id
        left join lateral (select o.asking_price,o.observed_on,o.source,o.availability from propit_ops.unit_observations o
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
            and jsonb_extract_path_text(v.payload,'unitId')=u.id::text) pending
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
        order by f.floor_number desc nulls last,u.unit_number,u.id limit 26 offset offset_rows
      ) row_data),'[]'));
end;
$$;
create index developer_submissions_project_status on propit_ops.developer_submissions(organization_id,target_id,status);
create function public.developer_inventory(org_id uuid, project_key uuid, filters jsonb)
returns jsonb language sql security invoker set search_path='' as $$
  select propit_ops.developer_inventory(org_id,project_key,filters);
$$;
revoke all on function public.developer_inventory(uuid,uuid,jsonb),propit_ops.developer_inventory(uuid,uuid,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.developer_inventory(uuid,uuid,jsonb),propit_ops.developer_inventory(uuid,uuid,jsonb) to authenticated;


create or replace function propit_ops.admin_developer_submission_read(status_filter text, page_offset integer) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform propit_ops.require_permission('catalog.review');
  if page_offset not between 0 and 100000 or status_filter not in ('all','submitted','under_review','changes_requested','approved','rejected') then raise invalid_parameter_value; end if;
  return jsonb_build_object('submissions',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'organizationId',s.organization_id,'developerName',d.name,
    'projectId',s.target_id,'memberRole',m.role,'memberProjects',m.project_ids,
    'currentProject',case when p.id is not null then jsonb_build_object('name',p.name,'locality',p.locality,
      'description',p.description,'regulatoryReference',p.regulatory_reference,'status',p.status) end,
    'history',coalesce(events.history,'[]'),'type',s.submission_type,'status',s.status,'revision',s.revision,'submittedBy',s.submitted_by,'feedback',s.feedback,
    'payload',v.payload,'checksum',v.checksum,'createdAt',s.created_at,'updatedAt',s.updated_at) order by s.created_at desc)
    from (select * from propit_ops.developer_submissions where status not in ('draft','cancelled') and (status_filter='all' or status=status_filter)
      order by created_at desc limit 51 offset page_offset) s
    join propit_ops.organizations o on o.id=s.organization_id join propit_ops.developers d on d.id=o.developer_id
    join propit_ops.developer_submission_versions v on v.submission_id=s.id and v.revision=s.revision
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

create or replace function propit_ops.admin_developer_submission_review(submission_id uuid, expected_revision integer, decision text, note text, expected_checksum text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare reviewer uuid:=propit_ops.require_permission('catalog.review'); item propit_ops.developer_submissions; digest text;
begin
  if decision is null or decision not in ('under_review','changes_requested','approved','rejected') or length(coalesce(note,''))<4 then raise invalid_parameter_value; end if;
  select * into item from propit_ops.developer_submissions where id=submission_id for update;
  if not found or item.revision is distinct from expected_revision or item.status not in ('submitted','under_review') then raise sqlstate 'P0004'; end if;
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
    values(item.id,item.organization_id,reviewer,decision,item.revision,jsonb_build_object('note',note,'checksum',digest));
  return jsonb_build_object('id',item.id,'status',item.status,'revision',item.revision);
end;
$$;

create table propit_ops.developer_notifications (
  id bigint generated always as identity primary key,
  recipient uuid not null references auth.users(id) on delete cascade,
  organization_id uuid not null references propit_ops.organizations(id),
  submission_id uuid references propit_ops.developer_submissions(id),
  event text not null,
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index developer_notifications_recipient on propit_ops.developer_notifications(recipient,organization_id,id desc);
alter table propit_ops.developer_notifications enable row level security;
revoke all on propit_ops.developer_notifications from public,anon,authenticated,service_role;

create function propit_ops.notify_developer_event()
returns trigger language plpgsql set search_path='' as $$
declare
  notification_recipient uuid;
  submission uuid;
begin
  if tg_table_name='developer_submission_events' then
    if new.action not in ('submitted','changes_requested','approved','rejected','published') then return new; end if;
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
revoke all on function propit_ops.notify_developer_event() from public,anon,authenticated,service_role;
create trigger developer_submission_notification after insert on propit_ops.developer_submission_events
  for each row execute function propit_ops.notify_developer_event();
create trigger organization_membership_notification after insert on propit_ops.organization_membership_events
  for each row execute function propit_ops.notify_developer_event();

create function propit_ops.developer_notification_list(org_id uuid, mark_id bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if not propit_ops.developer_has_permission(org_id,'organization.read') then raise insufficient_privilege; end if;
  if mark_id is not null then
    update propit_ops.developer_notifications n set read_at=coalesce(n.read_at,now())
      where n.id=mark_id and n.organization_id=org_id and n.recipient=auth.uid()
        and (n.submission_id is null or exists(select 1 from propit_ops.developer_submissions s
          where s.id=n.submission_id and propit_ops.developer_project_scope(org_id,s.target_id)));
  end if;
  return (select coalesce(jsonb_agg(to_jsonb(entry) order by entry.id desc),'[]') from (
    select n.id,n.event,n.created_at,n.read_at,n.submission_id
    from propit_ops.developer_notifications n
    where n.organization_id=org_id and n.recipient=auth.uid()
      and (n.submission_id is null or exists(select 1 from propit_ops.developer_submissions s
        where s.id=n.submission_id and propit_ops.developer_project_scope(org_id,s.target_id)))
    order by n.id desc limit 50
  ) entry);
end;
$$;
create function public.developer_notification_list(org_id uuid, mark_id bigint)
returns jsonb language sql security invoker set search_path='' as $$
  select propit_ops.developer_notification_list(org_id,mark_id);
$$;
revoke all on function public.developer_notification_list(uuid,bigint),propit_ops.developer_notification_list(uuid,bigint)
  from public,anon,authenticated,service_role;
grant execute on function public.developer_notification_list(uuid,bigint),propit_ops.developer_notification_list(uuid,bigint)
  to authenticated;

commit;
