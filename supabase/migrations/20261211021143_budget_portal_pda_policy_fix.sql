create or replace function public.budget_assign_role(p_user_id uuid,p_role text)
returns boolean language plpgsql security invoker set search_path=public,pg_catalog as $$
begin
 if auth.uid() is null or not public.treasury_session_valid() or not public.budget_has_role('superadmin') then raise exception 'Superadmin Treasury diperlukan untuk mengatur role PDA'; end if;
 if p_role not in('chairman','treasurer') then raise exception 'Role PDA tidak valid'; end if;
 insert into public.budget_user_roles(user_id,role,assigned_by) values(p_user_id,p_role,auth.uid())
 on conflict(user_id) do update set role=excluded.role,assigned_by=excluded.assigned_by,created_at=now();
 return true;
end; $$;
drop policy if exists budget_revisions_insert on public.budget_revisions;
create policy budget_revisions_insert on public.budget_revisions for insert to authenticated
with check(public.treasury_session_valid() and (
 (public.budget_has_role('treasurer') and created_by=(select auth.uid()))
 or exists(select 1 from public.budget_requests r where r.id=request_id and r.applicant_id=(select auth.uid()) and r.status='draft' and created_by=(select auth.uid()))
));
