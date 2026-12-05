begin;

-- Keep password-only access limited to a single explicitly assigned staff user.
alter table propit_ops.staff_assignments
  add column allow_password_sign_in boolean not null default false;

create unique index staff_single_password_sign_in
  on propit_ops.staff_assignments (allow_password_sign_in)
  where allow_password_sign_in;

create function propit_ops.has_staff_assurance(allow_password_sign_in boolean)
returns boolean language sql stable set search_path = '' as $$
  select coalesce(
    auth.jwt()->>'aal' = 'aal2'
    or (allow_password_sign_in
      and auth.jwt()->>'aal' = 'aal1'
      and (auth.jwt()->'amr') @> '[{"method":"password"}]'::jsonb),
    false
  );
$$;

revoke all on function propit_ops.has_staff_assurance(boolean)
  from public, anon, authenticated, service_role;

create or replace function propit_ops.capabilities()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce((
    select jsonb_build_object(
      'role', staff.role,
      'requiresMfa', not propit_ops.has_staff_assurance(staff.allow_password_sign_in),
      'permissions', case when propit_ops.has_staff_assurance(staff.allow_password_sign_in)
        then coalesce((select jsonb_agg(permission.permission order by permission.permission)
                       from propit_ops.role_permissions permission where permission.role = staff.role), '[]'::jsonb)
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
  if actor is null or not exists (
    select 1 from propit_ops.staff_assignments staff
    join propit_ops.role_permissions permission on permission.role = staff.role
    where staff.user_id = actor
      and staff.suspended_at is null
      and permission.permission = required_permission
      and propit_ops.has_staff_assurance(staff.allow_password_sign_in)
  ) then
    raise insufficient_privilege using message = 'Active staff permission and verified sign-in are required';
  end if;
  return actor;
end;
$$;

commit;
