create or replace function public.budget_has_role(p_role text)
returns boolean
language sql
stable
security invoker
set search_path = public, pg_catalog
as $function$
  select case
    when p_role = 'superadmin' then exists (
      select 1 from public.treasury_roles r
      where r.user_id = (select auth.uid()) and r.role = 'superadmin'
    )
    when p_role = 'treasurer' then (
      exists (
        select 1 from public.treasury_roles r
        where r.user_id = (select auth.uid()) and r.role = 'superadmin'
      )
      or exists (
        select 1 from public.budget_user_roles b
        where b.user_id = (select auth.uid()) and b.role = 'treasurer'
      )
    )
    when p_role = 'chairman' then exists (
      select 1 from public.budget_user_roles b
      where b.user_id = (select auth.uid()) and b.role = 'chairman'
    )
    else false
  end;
$function$;
revoke all on function public.budget_has_role(text) from public, anon;
grant execute on function public.budget_has_role(text) to authenticated;
