create or replace function public.budget_has_role(p_role text)
returns boolean language sql stable security invoker set search_path=public,pg_catalog as $$
 select case
  when p_role in('superadmin','treasurer') then exists(select 1 from public.treasury_roles r where r.user_id=(select auth.uid()) and r.role='superadmin')
  when p_role='chairman' then exists(select 1 from public.budget_user_roles b where b.user_id=(select auth.uid()) and b.role='chairman')
  else false end;
$$;
drop policy if exists budget_treasury_state_select on public.treasury_state;
drop policy if exists budget_treasury_state_update on public.treasury_state;
