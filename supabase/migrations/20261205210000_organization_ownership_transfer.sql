begin;

create table propit_ops.organization_ownership_transfers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references propit_ops.organizations(id),
  previous_owner uuid not null references auth.users(id),
  recipient uuid not null references auth.users(id),
  owner_revision integer not null,
  recipient_revision integer not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now()+interval '24 hours'),
  status text not null default 'pending' check(status in ('pending','completed','cancelled','expired')),
  accepted_at timestamptz,
  completed_at timestamptz,
  check(previous_owner<>recipient),
  check(expires_at>created_at)
);
create unique index organization_one_pending_transfer
  on propit_ops.organization_ownership_transfers(organization_id) where status='pending';
alter table propit_ops.organization_ownership_transfers enable row level security;
revoke all on propit_ops.organization_ownership_transfers from public,anon,authenticated,service_role;

create function propit_ops.recent_ownership_mfa()
returns boolean language sql stable set search_path='' as $$
  select coalesce(auth.jwt()->>'aal'='aal2',false) and exists (
    select 1 from jsonb_array_elements(case when jsonb_typeof(auth.jwt()->'amr')='array'
      then auth.jwt()->'amr' else '[]'::jsonb end) step
    where step->>'method'='totp' and case when jsonb_typeof(step->'timestamp')='number'
      then (step->>'timestamp')::numeric between extract(epoch from now())-600 and extract(epoch from now())+30
      else false end
  );
$$;

create function propit_ops.ownership_transfer(org_id uuid, operation text, target uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid();
  request propit_ops.organization_ownership_transfers;
  old_owner propit_ops.organization_members;
  new_owner propit_ops.organization_members;
  event_name text;
begin
  if actor is null or operation is null or operation not in ('initiate','accept','cancel') or target is null then raise insufficient_privilege; end if;
  perform 1 from propit_ops.organizations o join propit_ops.developers d on d.id=o.developer_id
    where o.id=org_id and d.status='approved' for update of o for share of d;
  if not found then raise insufficient_privilege; end if;
  if operation in ('initiate','accept') and not propit_ops.recent_ownership_mfa() then
    raise insufficient_privilege using message='Verify a fresh authenticator code first';
  end if;

  if operation='initiate' then
    select * into old_owner from propit_ops.organization_members where organization_id=org_id and user_id=actor;
    select * into new_owner from propit_ops.organization_members where organization_id=org_id and user_id=target;
  else
    select * into request from propit_ops.organization_ownership_transfers where id=target and organization_id=org_id for update;
    if not found or (operation='accept' and actor<>request.recipient)
      or (operation='cancel' and actor not in (request.previous_owner,request.recipient)) then raise insufficient_privilege; end if;
    if request.status<>'pending' then return jsonb_build_object('status',request.status); end if;
    if request.expires_at<=clock_timestamp() then
      update propit_ops.organization_ownership_transfers set status='expired' where id=request.id;
      return jsonb_build_object('status','expired');
    end if;
    if operation='cancel' then
      if not propit_ops.developer_has_permission(org_id,'organization.read') then raise insufficient_privilege; end if;
      update propit_ops.organization_ownership_transfers set status='cancelled' where id=request.id returning * into request;
      event_name:='ownership_transfer_cancelled';
    else
      select * into old_owner from propit_ops.organization_members where organization_id=org_id and user_id=request.previous_owner;
      select * into new_owner from propit_ops.organization_members where organization_id=org_id and user_id=request.recipient;
      if old_owner.revision is distinct from request.owner_revision or new_owner.revision is distinct from request.recipient_revision
        then raise sqlstate 'P0004'; end if;
    end if;
  end if;

  if operation in ('initiate','accept') then
    if old_owner.role is distinct from 'organization_owner' or old_owner.suspended_at is not null
      or old_owner.revoked_at is not null or old_owner.project_ids is not null
      or new_owner.role is distinct from 'organization_administrator' or new_owner.suspended_at is not null
      or new_owner.revoked_at is not null or new_owner.project_ids is not null or new_owner.user_id=old_owner.user_id
      or not exists(select 1 from auth.users u where u.id=new_owner.user_id and u.email_confirmed_at is not null)
      then raise insufficient_privilege; end if;
    if operation='initiate' then
      update propit_ops.organization_ownership_transfers set status='expired'
        where organization_id=org_id and status='pending' and expires_at<=clock_timestamp();
      insert into propit_ops.organization_ownership_transfers(organization_id,previous_owner,recipient,owner_revision,recipient_revision)
        values(org_id,old_owner.user_id,new_owner.user_id,old_owner.revision,new_owner.revision) returning * into request;
      event_name:='ownership_transfer_requested';
    else
      update propit_ops.organization_members set role=case when user_id=new_owner.user_id then 'organization_owner'
        else 'organization_administrator' end,revision=revision+1
        where organization_id=org_id and user_id in (old_owner.user_id,new_owner.user_id);
      with closed as (
        update propit_ops.organization_invitations set closed_at=now(),outcome='revoked'
          where organization_id=org_id and invited_by=old_owner.user_id and role='organization_administrator' and outcome is null
          returning id
      ) insert into propit_ops.organization_membership_events(organization_id,actor_id,target_id,action)
          select org_id,actor,id,'invitation_revoked' from closed;
      update propit_ops.organization_ownership_transfers set status='completed',accepted_at=now(),completed_at=now()
        where id=request.id returning * into request;
      insert into propit_ops.organization_membership_events(organization_id,actor_id,target_id,action)
        values(org_id,actor,request.id,'ownership_transfer_accepted');
      event_name:='ownership_transfer_completed';
    end if;
  end if;

  insert into propit_ops.organization_membership_events(organization_id,actor_id,target_id,action,details)
    values(org_id,actor,request.id,event_name,jsonb_build_object('previousOwner',request.previous_owner,'recipient',request.recipient,
      'previousOwnerRoleAfter','organization_administrator','recipientRoleAfter','organization_owner'));
  insert into propit_ops.developer_notifications(recipient,organization_id,event)
    select participant,org_id,event_name from unnest(array[request.previous_owner,request.recipient]) participant;
  return jsonb_build_object('id',request.id,'status',request.status);
end;
$$;

create function propit_ops.ownership_security(org_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  actor uuid:=auth.uid();
  owner_access boolean;
begin
  if not propit_ops.developer_has_permission(org_id,'organization.read') then raise insufficient_privilege; end if;
  select exists(select 1 from propit_ops.organization_members m where m.organization_id=org_id and m.user_id=actor
    and m.role='organization_owner' and m.project_ids is null) into owner_access;
  return jsonb_build_object('organizationName',(select d.name from propit_ops.organizations o
    join propit_ops.developers d on d.id=o.developer_id where o.id=org_id),
    'owner',owner_access,'freshMfa',propit_ops.recent_ownership_mfa(),
    'eligible',case when owner_access then coalesce((
      select jsonb_agg(jsonb_build_object('id',m.user_id,'email',u.email) order by u.email,m.user_id)
      from propit_ops.organization_members m join auth.users u on u.id=m.user_id
      where m.organization_id=org_id and m.role='organization_administrator' and m.project_ids is null
        and m.suspended_at is null and m.revoked_at is null and u.email_confirmed_at is not null
    ),'[]') else '[]' end,
    'transfers',coalesce((select jsonb_agg(to_jsonb(entry) order by entry.created_at desc) from (
      select t.id,t.previous_owner,t.recipient,t.created_at,t.expires_at,t.completed_at,
        sender.email previous_owner_email, recipient_account.email recipient_email,
        case when t.status='pending' and t.expires_at<=now() then 'expired' else t.status end status,
        t.recipient=actor and t.status='pending' and t.expires_at>now() can_accept,
        t.status='pending' and t.expires_at>now() can_cancel
      from propit_ops.organization_ownership_transfers t
      join auth.users sender on sender.id=t.previous_owner join auth.users recipient_account on recipient_account.id=t.recipient
      where t.organization_id=org_id and actor in (t.previous_owner,t.recipient)
      order by t.created_at desc limit 30
    ) entry),'[]'));
end;
$$;

create function public.ownership_transfer(org_id uuid,operation text,target uuid)
returns jsonb language sql security invoker set search_path='' as $$
  select propit_ops.ownership_transfer(org_id,operation,target);
$$;
create function public.ownership_security(org_id uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
  select propit_ops.ownership_security(org_id);
$$;
revoke all on function propit_ops.recent_ownership_mfa(),propit_ops.ownership_transfer(uuid,text,uuid),
  propit_ops.ownership_security(uuid),public.ownership_transfer(uuid,text,uuid),public.ownership_security(uuid)
  from public,anon,authenticated,service_role;
grant execute on function propit_ops.ownership_transfer(uuid,text,uuid),propit_ops.ownership_security(uuid),
  public.ownership_transfer(uuid,text,uuid),public.ownership_security(uuid) to authenticated;

commit;
