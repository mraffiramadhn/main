alter table public.budget_approvals
  add column if not exists esignature_code text;

alter table public.budget_approvals
  drop constraint if exists budget_approvals_esignature_code_format;

alter table public.budget_approvals
  add constraint budget_approvals_esignature_code_format
  check (
    esignature_code is null
    or (char_length(esignature_code) = 20 and esignature_code ~ '^[A-Z0-9]{20}$')
  );

create unique index if not exists budget_approvals_esignature_code_uidx
  on public.budget_approvals (esignature_code)
  where esignature_code is not null;

create or replace function public.budget_audit_request_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := 'applicant';
  v_stage text;
  v_decision text;
  v_seq bigint;
  v_prefix text;
  v_now timestamptz := now();
  v_esignature_code text;
begin
  if exists (
    select 1 from public.treasury_roles r
    where r.user_id = auth.uid() and r.role = 'superadmin'
  ) then
    v_role := 'treasurer';
  elsif exists (
    select 1 from public.budget_user_roles r
    where r.user_id = auth.uid() and r.role = 'treasurer'
  ) then
    v_role := 'treasurer';
  elsif exists (
    select 1 from public.budget_user_roles r
    where r.user_id = auth.uid() and r.role = 'chairman'
  ) then
    v_role := 'chairman';
  end if;

  if tg_op = 'UPDATE' and old.status is distinct from new.status then
    if old.status in ('submitted','treasurer_review')
       and new.status in ('chairman_review','applicant_revision_review','rejected') then
      v_stage := 'treasurer';
      v_decision := case when new.status = 'rejected' then 'rejected' else 'approved' end;
      v_prefix := 'APP-TR';
    elsif old.status = 'chairman_review' and new.status in ('approved','rejected') then
      v_stage := 'chairman';
      v_decision := case when new.status = 'rejected' then 'rejected' else 'approved' end;
      v_prefix := 'APP-KT';
    end if;

    if v_stage is not null then
      v_seq := nextval('public.budget_approval_seq');

      if v_decision = 'approved' then
        loop
          v_esignature_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 20));
          exit when not exists (
            select 1 from public.budget_approvals a
            where a.esignature_code = v_esignature_code
          );
        end loop;
      else
        v_esignature_code := null;
      end if;

      insert into public.budget_approvals(
        request_id, revision_number, approval_stage, decision,
        approval_number, esignature_code, approver_id, notes, decided_at
      ) values (
        new.id, new.current_revision, v_stage, v_decision,
        'KBH/' || v_prefix || '/X1/' ||
        to_char(v_now at time zone 'Asia/Jakarta','YYYY') || '/' ||
        to_char(v_now at time zone 'Asia/Jakarta','DDMMYY') || '/' ||
        lpad(v_seq::text, 3, '0'),
        v_esignature_code, auth.uid(), coalesce(new.workflow_note,''), v_now
      );
    end if;
  end if;

  insert into public.budget_audit_log(
    actor_id, actor_email, actor_role, action, entity_type, entity_id, details
  ) values (
    auth.uid(), auth.jwt()->>'email', v_role,
    case when tg_op = 'INSERT' then 'request_created' else 'request_updated' end,
    'budget_request', new.id::text,
    jsonb_build_object(
      'document_number', new.document_number,
      'old_status', case when tg_op = 'UPDATE' then old.status else null end,
      'new_status', new.status,
      'revision', new.current_revision,
      'requested_amount', new.requested_amount,
      'final_amount', new.final_amount,
      'workflow_note', new.workflow_note
    )
  );
  return new;
end;
$function$;

revoke all on function public.budget_audit_request_event() from public, anon, authenticated;
