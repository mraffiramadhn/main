-- PDA document uploads are available to the applicant, Bendahara 1, and Ketua Kelas.
drop policy if exists budget_documents_insert on public.budget_documents;
create policy budget_documents_insert on public.budget_documents for insert to authenticated
with check (public.treasury_session_valid() and uploaded_by=(select auth.uid()) and exists(
  select 1 from public.budget_requests r where r.id=request_id
  and (r.applicant_id=(select auth.uid()) or public.budget_has_role('treasurer') or public.budget_has_role('chairman'))
));
drop policy if exists budget_documents_storage_insert on storage.objects;
create policy budget_documents_storage_insert on storage.objects for insert to authenticated
with check (bucket_id='budget-documents' and public.treasury_session_valid() and exists(
  select 1 from public.budget_requests r
  where r.id::text=split_part(name,'/',1)
    and (r.applicant_id=(select auth.uid()) or public.budget_has_role('treasurer') or public.budget_has_role('chairman'))
));
drop trigger if exists budget_roles_audit_after_change on public.budget_user_roles;
create trigger budget_roles_audit_after_change
after insert or update or delete on public.budget_user_roles
for each row execute function public.budget_audit_child_event();
