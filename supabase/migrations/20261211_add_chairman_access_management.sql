-- Adds a separately managed PDA chairman role to Treasury access management.
-- The chairman role never grants Treasury transaction-editing privileges.

create or replace function public.admin_list_treasury_roles()
returns table(user_email text, role text, created_at timestamptz)
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if auth.uid() is null or not exists (
    select 1 from public.treasury_roles r
    where r.user_id = auth.uid() and r.role = 'superadmin'
  ) then
    raise exception 'Only the superadmin can view access management';
  end if;

  return query
  select q.user_email, q.role, q.created_at
  from (
    select u.email::text as user_email, r.role, r.created_at
    from public.treasury_roles r
    join auth.users u on u.id = r.user_id
    union all
    select u.email::text as user_email, 'chairman_pda'::text as role, b.created_at
    from public.budget_user_roles b
    join auth.users u on u.id = b.user_id
    where b.role = 'chairman'
  ) q
  order by case q.role
    when 'superadmin' then 0
    when 'admin' then 1
    when 'viewer' then 2
    when 'cashier' then 3
    when 'chairman_pda' then 4
    else 5
  end, q.user_email;
end;
$function$;

create or replace function public.admin_grant_budget_role(target_email text, target_role text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  target_id uuid;
  clean_email text := lower(trim(target_email));
begin
  if auth.uid() is null or not exists (
    select 1 from public.treasury_roles r
    where r.user_id = auth.uid() and r.role = 'superadmin'
  ) then
    raise exception 'Only the superadmin can manage budget access';
  end if;
  if target_role <> 'chairman_pda' then
    raise exception 'Role must be chairman_pda';
  end if;
  if clean_email is null or clean_email = '' then
    raise exception 'Email is required';
  end if;

  select u.id into target_id
  from auth.users u
  where lower(u.email) = clean_email
  limit 1;

  if target_id is null then
    raise exception 'No registered account found for this email. Ask the user to create an account first.';
  end if;
  if target_id = auth.uid() then
    raise exception 'You cannot change your own role here';
  end if;

  insert into public.budget_user_roles(user_id, role, assigned_by)
  values (target_id, 'chairman', auth.uid())
  on conflict (user_id) do update
    set role = 'chairman', assigned_by = auth.uid(), created_at = now();

  insert into public.budget_audit_log(actor_id, actor_email, actor_role, action, entity_type, entity_id, details)
  values (
    auth.uid(),
    (select u.email from auth.users u where u.id = auth.uid()),
    'superadmin',
    'budget_role_granted',
    'user',
    target_id::text,
    jsonb_build_object('target_email', clean_email, 'target_user_id', target_id, 'role', 'chairman')
  );

  insert into public.treasury_audit_log(actor_id, actor_email, actor_role, action, details)
  values (
    auth.uid(),
    (select u.email from auth.users u where u.id = auth.uid()),
    'superadmin',
    'budget_role_granted',
    jsonb_build_object('target_email', clean_email, 'target_user_id', target_id, 'role', 'chairman')
  );

  return jsonb_build_object('success', true, 'email', clean_email, 'role', 'chairman_pda');
end;
$function$;

create or replace function public.admin_revoke_budget_role(target_email text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  target_id uuid;
  clean_email text := lower(trim(target_email));
begin
  if auth.uid() is null or not exists (
    select 1 from public.treasury_roles r
    where r.user_id = auth.uid() and r.role = 'superadmin'
  ) then
    raise exception 'Only the superadmin can manage budget access';
  end if;

  select u.id into target_id
  from auth.users u
  where lower(u.email) = clean_email
  limit 1;

  if target_id is null then
    raise exception 'No registered account found for this email';
  end if;
  if target_id = auth.uid() then
    raise exception 'You cannot revoke your own role here';
  end if;

  delete from public.budget_user_roles
  where user_id = target_id and role = 'chairman';

  insert into public.budget_audit_log(actor_id, actor_email, actor_role, action, entity_type, entity_id, details)
  values (
    auth.uid(),
    (select u.email from auth.users u where u.id = auth.uid()),
    'superadmin',
    'budget_role_revoked',
    'user',
    target_id::text,
    jsonb_build_object('target_email', clean_email, 'target_user_id', target_id, 'role', 'chairman')
  );

  insert into public.treasury_audit_log(actor_id, actor_email, actor_role, action, details)
  values (
    auth.uid(),
    (select u.email from auth.users u where u.id = auth.uid()),
    'superadmin',
    'budget_role_revoked',
    jsonb_build_object('target_email', clean_email, 'target_user_id', target_id, 'role', 'chairman')
  );

  return jsonb_build_object('success', true, 'email', clean_email);
end;
$function$;

grant execute on function public.admin_grant_budget_role(text, text) to authenticated;
grant execute on function public.admin_revoke_budget_role(text) to authenticated;
