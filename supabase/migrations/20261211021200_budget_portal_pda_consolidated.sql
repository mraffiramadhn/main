-- RamaSpace Treasury PDA / Budget Portal
-- Consolidated, additive schema source. Live project was applied in incremental
-- migrations budget_portal_pda_v1, policy_fix, role_scope and hardening.
create sequence if not exists public.budget_document_seq start 1;
create sequence if not exists public.budget_approval_seq start 1;

create table if not exists public.budget_user_roles(
 user_id uuid primary key references auth.users(id) on delete cascade,
 role text not null check(role in('chairman','treasurer')),
 assigned_by uuid references auth.users(id),
 created_at timestamptz not null default now()
);
create table if not exists public.budget_requests(
 id uuid primary key default gen_random_uuid(),
 document_number text not null unique,
 applicant_id uuid not null references auth.users(id),
 project_name text not null check(char_length(trim(project_name)) between 2 and 160),
 person_in_charge text not null check(char_length(trim(person_in_charge)) between 2 and 120),
 requested_amount bigint not null check(requested_amount>0),
 final_amount bigint not null default 0 check(final_amount>=0),
 disbursement_date date not null,
 disbursement_method text not null check(disbursement_method in('cash','bank')),
 current_revision integer not null default 0 check(current_revision>=0),
 status text not null default 'draft' check(status in('draft','submitted','treasurer_review','applicant_revision_review','chairman_review','approved','rejected','revision_rejected','cancelled','partially_disbursed','disbursed')),
 workflow_note text not null default '',
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create table if not exists public.budget_request_items(
 id uuid primary key default gen_random_uuid(),
 request_id uuid not null references public.budget_requests(id) on delete restrict,
 revision_number integer not null default 0 check(revision_number>=0),
 line_no integer not null check(line_no>0),
 description text not null check(char_length(trim(description)) between 2 and 240),
 quantity numeric(12,2) not null default 1 check(quantity>0),
 unit text not null default 'unit' check(char_length(trim(unit)) between 1 and 30),
 unit_price bigint not null check(unit_price>=0),
 subtotal bigint not null check(subtotal>=0),
 created_at timestamptz not null default now(),
 unique(request_id,revision_number,line_no)
);
create table if not exists public.budget_revisions(
 id uuid primary key default gen_random_uuid(),
 request_id uuid not null references public.budget_requests(id) on delete restrict,
 revision_number integer not null check(revision_number>=0),
 requested_amount bigint not null check(requested_amount>0),
 final_amount bigint not null check(final_amount>=0),
 snapshot jsonb not null,
 revision_reason text not null default '',
 created_by uuid references auth.users(id),
 created_at timestamptz not null default now(),
 unique(request_id,revision_number)
);
create table if not exists public.budget_approvals(
 id uuid primary key default gen_random_uuid(),
 request_id uuid not null references public.budget_requests(id) on delete restrict,
 revision_number integer not null,
 approval_stage text not null check(approval_stage in('treasurer','chairman')),
 decision text not null check(decision in('approved','rejected')),
 approval_number text not null unique,
 approver_id uuid references auth.users(id),
 notes text not null default '',
 decided_at timestamptz not null default now()
);
create table if not exists public.budget_disbursements(
 id uuid primary key default gen_random_uuid(),
 request_id uuid not null references public.budget_requests(id) on delete restrict,
 idempotency_key uuid not null,
 amount bigint not null check(amount>0),
 disbursement_date date not null,
 disbursement_method text not null check(disbursement_method in('cash','bank')),
 treasury_transaction_id text not null unique,
 notes text not null default '',
 confirmed_by uuid references auth.users(id),
 confirmed_at timestamptz not null default now(),
 unique(request_id,idempotency_key)
);
create table if not exists public.budget_documents(
 id uuid primary key default gen_random_uuid(),
 request_id uuid not null references public.budget_requests(id) on delete restrict,
 revision_number integer not null default 0,
 document_type text not null check(document_type in('generated_pdf','signed_pdf','supporting_file')),
 storage_path text not null unique,
 file_name text not null,
 uploaded_by uuid references auth.users(id),
 created_at timestamptz not null default now()
);
create table if not exists public.budget_audit_log(
 id bigint generated always as identity primary key,
 actor_id uuid, actor_email text, actor_role text not null default 'system',
 action text not null, entity_type text not null, entity_id text,
 details jsonb not null default '{}'::jsonb, created_at timestamptz not null default now()
);
create index if not exists budget_requests_applicant_idx on public.budget_requests(applicant_id,created_at desc);
create index if not exists budget_requests_status_idx on public.budget_requests(status,created_at desc);
create index if not exists budget_items_request_revision_idx on public.budget_request_items(request_id,revision_number,line_no);
create index if not exists budget_approvals_request_idx on public.budget_approvals(request_id,decided_at);
create index if not exists budget_disbursements_request_idx on public.budget_disbursements(request_id,confirmed_at);

create or replace function public.budget_has_role(p_role text)
returns boolean language sql stable security invoker set search_path=public,pg_catalog as $$
 select case
  when p_role in('superadmin','treasurer') then exists(select 1 from public.treasury_roles r where r.user_id=(select auth.uid()) and r.role='superadmin')
  when p_role='chairman' then exists(select 1 from public.budget_user_roles b where b.user_id=(select auth.uid()) and b.role='chairman')
  else false end;
$$;

create or replace function public.budget_assign_role(p_user_id uuid,p_role text)
returns boolean language plpgsql security invoker set search_path=public,pg_catalog as $$
begin
 if auth.uid() is null or not public.treasury_session_valid() or not public.budget_has_role('superadmin') then raise exception 'Superadmin Treasury diperlukan'; end if;
 if p_role<>'chairman' then raise exception 'Hanya role Ketua Kelas yang dapat ditetapkan dari PDA'; end if;
 insert into public.budget_user_roles(user_id,role,assigned_by) values(p_user_id,p_role,auth.uid())
 on conflict(user_id) do update set role=excluded.role,assigned_by=excluded.assigned_by,created_at=now();
 return true;
end; $$;

create or replace function public.budget_set_document_number()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_now timestamptz:=now(); v_seq bigint;
begin
 if auth.uid() is null then raise exception 'Login diperlukan'; end if;
 v_seq:=nextval('public.budget_document_seq');
 new.applicant_id:=auth.uid(); new.status:='draft'; new.current_revision:=0;
 new.final_amount:=coalesce(new.final_amount,0); new.created_at:=v_now; new.updated_at:=v_now;
 new.document_number:='KBH/RDA/X1/'||to_char(v_now at time zone 'Asia/Jakarta','YYYY')||'/'||
  to_char(v_now at time zone 'Asia/Jakarta','DDMMYY')||'/'||lpad(v_seq::text,3,'0');
 return new;
end; $$;
revoke all on function public.budget_set_document_number() from public,anon,authenticated;
drop trigger if exists budget_requests_number_before_insert on public.budget_requests;
create trigger budget_requests_number_before_insert before insert on public.budget_requests for each row execute function public.budget_set_document_number();

create or replace function public.budget_guard_request_update()
returns trigger language plpgsql security invoker set search_path=public,pg_catalog as $$
begin
 new.updated_at:=now();
 if old.status='draft' and old.applicant_id=auth.uid() and new.status='submitted'
  and (to_jsonb(new)-'status'-'updated_at'-'workflow_note')=(to_jsonb(old)-'status'-'updated_at'-'workflow_note') then return new; end if;
 if old.status='applicant_revision_review' and old.applicant_id=auth.uid() and new.status in('chairman_review','revision_rejected')
  and (to_jsonb(new)-'status'-'updated_at'-'workflow_note')=(to_jsonb(old)-'status'-'updated_at'-'workflow_note') then return new; end if;
 if old.status in('submitted','treasurer_review') and public.budget_has_role('treasurer')
  and new.status in('chairman_review','applicant_revision_review','rejected')
  and new.applicant_id=old.applicant_id and new.document_number=old.document_number
  and new.project_name=old.project_name and new.person_in_charge=old.person_in_charge
  and new.requested_amount=old.requested_amount and new.disbursement_date=old.disbursement_date
  and new.disbursement_method=old.disbursement_method and new.created_at=old.created_at
  and new.current_revision>=old.current_revision and new.final_amount>=0 then return new; end if;
 if old.status='chairman_review' and public.budget_has_role('chairman') and new.status in('approved','rejected')
  and (to_jsonb(new)-'status'-'updated_at'-'workflow_note')=(to_jsonb(old)-'status'-'updated_at'-'workflow_note') then return new; end if;
 if old.status in('approved','partially_disbursed') and public.budget_has_role('treasurer')
  and new.status in('partially_disbursed','disbursed')
  and (to_jsonb(new)-'status'-'updated_at'-'workflow_note')=(to_jsonb(old)-'status'-'updated_at'-'workflow_note') then return new; end if;
 raise exception 'Perubahan status atau data pengajuan tidak diizinkan pada tahap ini';
end; $$;
drop trigger if exists budget_requests_guard_before_update on public.budget_requests;
create trigger budget_requests_guard_before_update before update on public.budget_requests for each row execute function public.budget_guard_request_update();

create or replace function public.budget_audit_request_event()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_role text:='applicant'; v_stage text; v_decision text; v_seq bigint; v_prefix text; v_now timestamptz:=now();
begin
 if exists(select 1 from public.treasury_roles r where r.user_id=auth.uid() and r.role='superadmin') then v_role:='treasurer';
 elsif exists(select 1 from public.budget_user_roles r where r.user_id=auth.uid() and r.role='chairman') then v_role:='chairman'; end if;
 if tg_op='UPDATE' and old.status is distinct from new.status then
  if old.status in('submitted','treasurer_review') and new.status in('chairman_review','applicant_revision_review','rejected') then
   v_stage:='treasurer'; v_decision:=case when new.status='rejected' then 'rejected' else 'approved' end; v_prefix:='APP-TR';
  elsif old.status='chairman_review' and new.status in('approved','rejected') then
   v_stage:='chairman'; v_decision:=case when new.status='rejected' then 'rejected' else 'approved' end; v_prefix:='APP-KT';
  end if;
  if v_stage is not null then
   v_seq:=nextval('public.budget_approval_seq');
   insert into public.budget_approvals(request_id,revision_number,approval_stage,decision,approval_number,approver_id,notes,decided_at)
   values(new.id,new.current_revision,v_stage,v_decision,
    'KBH/'||v_prefix||'/X1/'||to_char(v_now at time zone 'Asia/Jakarta','YYYY')||'/'||
    to_char(v_now at time zone 'Asia/Jakarta','DDMMYY')||'/'||lpad(v_seq::text,3,'0'),
    auth.uid(),coalesce(new.workflow_note,''),v_now);
  end if;
 end if;
 insert into public.budget_audit_log(actor_id,actor_email,actor_role,action,entity_type,entity_id,details)
 values(auth.uid(),auth.jwt()->>'email',v_role,case when tg_op='INSERT' then 'request_created' else 'request_updated' end,
  'budget_request',new.id::text,jsonb_build_object('document_number',new.document_number,
  'old_status',case when tg_op='UPDATE' then old.status else null end,'new_status',new.status,
  'revision',new.current_revision,'requested_amount',new.requested_amount,'final_amount',new.final_amount,'workflow_note',new.workflow_note));
 return new;
end; $$;
revoke all on function public.budget_audit_request_event() from public,anon,authenticated;
drop trigger if exists budget_requests_audit_after_change on public.budget_requests;
create trigger budget_requests_audit_after_change after insert or update on public.budget_requests for each row execute function public.budget_audit_request_event();

create or replace function public.budget_audit_child_event()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_row jsonb; v_role text:='applicant';
begin
 v_row:=case when tg_op='DELETE' then to_jsonb(old) else to_jsonb(new) end;
 if exists(select 1 from public.treasury_roles r where r.user_id=auth.uid() and r.role='superadmin') then v_role:='treasurer';
 elsif exists(select 1 from public.budget_user_roles r where r.user_id=auth.uid() and r.role='chairman') then v_role:='chairman'; end if;
 insert into public.budget_audit_log(actor_id,actor_email,actor_role,action,entity_type,entity_id,details)
 values(auth.uid(),auth.jwt()->>'email',v_role,tg_table_name||'_'||lower(tg_op),tg_table_name,
  coalesce(v_row->>'id',v_row->>'storage_path'),jsonb_build_object('request_id',v_row->>'request_id','row',v_row));
 if tg_op='DELETE' then return old; else return new; end if;
end; $$;
revoke all on function public.budget_audit_child_event() from public,anon,authenticated;

create or replace function public.budget_create_request(p_project_name text,p_person_in_charge text,p_requested_amount bigint,p_disbursement_date date,p_disbursement_method text,p_items jsonb)
returns uuid language plpgsql security invoker set search_path=public,pg_catalog as $$
declare v_id uuid; v_item jsonb; v_line integer:=0; v_qty numeric; v_price bigint; v_subtotal bigint; v_total bigint:=0; v_snapshot jsonb;
begin
 if auth.uid() is null or not public.treasury_session_valid() then raise exception 'Sesi Treasury tidak valid atau telah berakhir'; end if;
 if char_length(trim(coalesce(p_project_name,'')))<2 or char_length(trim(coalesce(p_person_in_charge,'')))<2 then raise exception 'Nama proyek dan penanggung jawab wajib diisi'; end if;
 if p_requested_amount<=0 or p_disbursement_date is null or p_disbursement_date<(now() at time zone 'Asia/Jakarta')::date then raise exception 'Nominal atau tanggal pencairan tidak valid'; end if;
 if p_disbursement_method not in('cash','bank') then raise exception 'Metode pencairan tidak valid'; end if;
 if jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)<1 or jsonb_array_length(p_items)>30 then raise exception 'Rincian anggaran harus berisi 1 sampai 30 baris'; end if;
 insert into public.budget_requests(project_name,person_in_charge,requested_amount,final_amount,disbursement_date,disbursement_method,applicant_id,status)
 values(trim(p_project_name),trim(p_person_in_charge),p_requested_amount,0,p_disbursement_date,p_disbursement_method,auth.uid(),'draft') returning id into v_id;
 for v_item in select value from jsonb_array_elements(p_items) loop
  v_line:=v_line+1; v_qty:=coalesce(nullif(v_item->>'quantity','')::numeric,1); v_price:=coalesce(nullif(v_item->>'unit_price','')::bigint,0);
  if v_qty<=0 or v_price<0 or char_length(trim(coalesce(v_item->>'description','')))<2 then raise exception 'Rincian anggaran tidak valid'; end if;
  v_subtotal:=round(v_qty*v_price)::bigint; v_total:=v_total+v_subtotal;
  insert into public.budget_request_items(request_id,revision_number,line_no,description,quantity,unit,unit_price,subtotal)
  values(v_id,0,v_line,trim(v_item->>'description'),v_qty,coalesce(nullif(trim(v_item->>'unit'),''),'unit'),v_price,v_subtotal);
 end loop;
 if v_total<>p_requested_amount then raise exception 'Total rincian harus sama dengan nominal pengajuan'; end if;
 select jsonb_build_object('revision_number',0,'project_name',p_project_name,'person_in_charge',p_person_in_charge,'requested_amount',p_requested_amount,
  'final_amount',p_requested_amount,'items',coalesce(jsonb_agg(jsonb_build_object('description',i.description,'quantity',i.quantity,'unit',i.unit,'unit_price',i.unit_price,'subtotal',i.subtotal) order by i.line_no),'[]'::jsonb))
 into v_snapshot from public.budget_request_items i where i.request_id=v_id and i.revision_number=0;
 insert into public.budget_revisions(request_id,revision_number,requested_amount,final_amount,snapshot,created_by) values(v_id,0,p_requested_amount,p_requested_amount,v_snapshot,auth.uid());
 update public.budget_requests set status='submitted',workflow_note='Pengajuan dikirim' where id=v_id;
 return v_id;
end; $$;

create or replace function public.budget_treasurer_action(p_request_id uuid,p_action text,p_notes text default '',p_items jsonb default null)
returns jsonb language plpgsql security invoker set search_path=public,pg_catalog as $$
declare v_req public.budget_requests%rowtype; v_item jsonb; v_line integer:=0; v_qty numeric; v_price bigint; v_subtotal bigint; v_total bigint:=0; v_revision integer; v_snapshot jsonb;
begin
 if auth.uid() is null or not public.treasury_session_valid() or not public.budget_has_role('treasurer') then raise exception 'Akses Bendahara 1 diperlukan'; end if;
 select * into v_req from public.budget_requests where id=p_request_id for update;
 if not found or v_req.status not in('submitted','treasurer_review') then raise exception 'Pengajuan tidak tersedia untuk pemeriksaan Bendahara'; end if;
 if p_action='reject' then update public.budget_requests set status='rejected',workflow_note=coalesce(p_notes,'Ditolak Bendahara') where id=p_request_id; return jsonb_build_object('ok',true,'status','rejected'); end if;
 if p_action='approve' then update public.budget_requests set status='chairman_review',final_amount=requested_amount,workflow_note=coalesce(p_notes,'Disetujui Bendahara') where id=p_request_id; return jsonb_build_object('ok',true,'status','chairman_review'); end if;
 if p_action<>'revise' or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)<1 or jsonb_array_length(p_items)>30 then raise exception 'Aksi atau rincian revisi tidak valid'; end if;
 v_revision:=v_req.current_revision+1;
 for v_item in select value from jsonb_array_elements(p_items) loop
  v_line:=v_line+1; v_qty:=coalesce(nullif(v_item->>'quantity','')::numeric,1); v_price:=coalesce(nullif(v_item->>'unit_price','')::bigint,0);
  if v_qty<=0 or v_price<0 or char_length(trim(coalesce(v_item->>'description','')))<2 then raise exception 'Rincian revisi tidak valid'; end if;
  v_subtotal:=round(v_qty*v_price)::bigint; v_total:=v_total+v_subtotal;
  insert into public.budget_request_items(request_id,revision_number,line_no,description,quantity,unit,unit_price,subtotal)
  values(p_request_id,v_revision,v_line,trim(v_item->>'description'),v_qty,coalesce(nullif(trim(v_item->>'unit'),''),'unit'),v_price,v_subtotal);
 end loop;
 if v_total<=0 then raise exception 'Total revisi harus lebih dari nol'; end if;
 select jsonb_build_object('revision_number',v_revision,'requested_amount',v_req.requested_amount,'final_amount',v_total,
  'items',coalesce(jsonb_agg(jsonb_build_object('description',i.description,'quantity',i.quantity,'unit',i.unit,'unit_price',i.unit_price,'subtotal',i.subtotal) order by i.line_no),'[]'::jsonb))
 into v_snapshot from public.budget_request_items i where i.request_id=p_request_id and i.revision_number=v_revision;
 insert into public.budget_revisions(request_id,revision_number,requested_amount,final_amount,snapshot,revision_reason,created_by)
 values(p_request_id,v_revision,v_req.requested_amount,v_total,v_snapshot,coalesce(p_notes,'Revisi Bendahara'),auth.uid());
 update public.budget_requests set status='applicant_revision_review',current_revision=v_revision,final_amount=v_total,workflow_note=coalesce(p_notes,'Bendahara mengajukan revisi. Mohon tinjau kembali.') where id=p_request_id;
 return jsonb_build_object('ok',true,'status','applicant_revision_review','revision_number',v_revision,'final_amount',v_total);
end; $$;

create or replace function public.budget_applicant_revision_response(p_request_id uuid,p_accept boolean,p_notes text default '')
returns jsonb language plpgsql security invoker set search_path=public,pg_catalog as $$
declare v_req public.budget_requests%rowtype;
begin
 if auth.uid() is null or not public.treasury_session_valid() then raise exception 'Sesi Treasury tidak valid'; end if;
 select * into v_req from public.budget_requests where id=p_request_id for update;
 if not found or v_req.applicant_id<>auth.uid() or v_req.status<>'applicant_revision_review' then raise exception 'Revisi tidak tersedia untuk akun ini'; end if;
 update public.budget_requests set status=case when p_accept then 'chairman_review' else 'revision_rejected' end,
  workflow_note=coalesce(nullif(p_notes,''),case when p_accept then 'Pemohon menerima revisi Bendahara' else 'Pemohon menolak revisi Bendahara' end)
 where id=p_request_id;
 return jsonb_build_object('ok',true,'status',case when p_accept then 'chairman_review' else 'revision_rejected' end);
end; $$;

create or replace function public.budget_chairman_action(p_request_id uuid,p_decision text,p_notes text default '')
returns jsonb language plpgsql security invoker set search_path=public,pg_catalog as $$
declare v_req public.budget_requests%rowtype;
begin
 if auth.uid() is null or not public.treasury_session_valid() or not public.budget_has_role('chairman') then raise exception 'Akses Ketua Kelas diperlukan'; end if;
 if p_decision not in('approve','reject') then raise exception 'Keputusan Ketua tidak valid'; end if;
 select * into v_req from public.budget_requests where id=p_request_id for update;
 if not found or v_req.status<>'chairman_review' then raise exception 'Pengajuan tidak tersedia untuk persetujuan Ketua'; end if;
 update public.budget_requests set status=case when p_decision='approve' then 'approved' else 'rejected' end,
  workflow_note=coalesce(nullif(p_notes,''),case when p_decision='approve' then 'Disetujui Ketua Kelas' else 'Ditolak Ketua Kelas' end)
 where id=p_request_id;
 return jsonb_build_object('ok',true,'status',case when p_decision='approve' then 'approved' else 'rejected' end);
end; $$;

create or replace function public.budget_disburse(p_request_id uuid,p_amount bigint,p_disbursement_date date,p_disbursement_method text,p_notes text default '',p_idempotency_key uuid default gen_random_uuid())
returns jsonb language plpgsql security invoker set search_path=public,pg_catalog as $$
declare v_req public.budget_requests%rowtype; v_existing public.budget_disbursements%rowtype; v_payload jsonb; v_new_payload jsonb; v_tx jsonb;
 v_seq bigint; v_max bigint; v_cash bigint; v_bank bigint; v_already bigint; v_remaining bigint; v_txid text; v_tx_uuid uuid:=gen_random_uuid(); v_now timestamptz:=now();
begin
 if auth.uid() is null or not public.treasury_session_valid() or not public.budget_has_role('treasurer') then raise exception 'Akses Bendahara 1 diperlukan'; end if;
 select * into v_existing from public.budget_disbursements where request_id=p_request_id and idempotency_key=p_idempotency_key;
 if found then return jsonb_build_object('ok',true,'duplicate',true,'transaction_id',v_existing.treasury_transaction_id,'amount',v_existing.amount); end if;
 select * into v_req from public.budget_requests where id=p_request_id for update;
 if not found or v_req.status not in('approved','partially_disbursed') then raise exception 'Pengajuan belum disetujui atau sudah selesai dicairkan'; end if;
 if p_amount is null or p_amount<=0 or p_disbursement_date is null then raise exception 'Nominal atau tanggal pencairan tidak valid'; end if;
 if p_disbursement_method not in('cash','bank') or p_disbursement_method<>v_req.disbursement_method then raise exception 'Metode pencairan harus sesuai dengan pengajuan'; end if;
 select coalesce(sum(amount),0) into v_already from public.budget_disbursements where request_id=p_request_id;
 v_remaining:=v_req.final_amount-v_already;
 if p_amount>v_remaining then raise exception 'Nominal pencairan melebihi sisa anggaran yang disetujui'; end if;
 select payload into v_payload from public.treasury_state where id=true for update;
 if v_payload is null then raise exception 'Data Treasury tidak ditemukan'; end if;
 v_cash:=coalesce(nullif(v_payload->>'cash','')::bigint,0); v_bank:=coalesce(nullif(v_payload->>'bank','')::bigint,0);
 if p_disbursement_method='cash' and p_amount>v_cash then raise exception 'Saldo tunai Treasury tidak mencukupi'; end if;
 if p_disbursement_method='bank' and p_amount>v_bank then raise exception 'Saldo rekening Treasury tidak mencukupi'; end if;
 select coalesce(max(((regexp_match(t->>'transactionId','/([0-9]+)$'))[1])::bigint),0) into v_max
 from jsonb_array_elements(coalesce(v_payload->'transactions','[]'::jsonb)) t;
 v_seq:=greatest(coalesce(nullif(v_payload->>'nextTransactionSequence','')::bigint,1),v_max+1);
 v_txid:='CR-'||to_char(p_disbursement_date,'DDMMYY')||'/'||lpad(v_seq::text,3,'0');
 v_tx:=jsonb_build_object('id',v_tx_uuid::text,'transactionId',v_txid,'date',p_disbursement_date,'time',v_now,'type','expense',
  'adminEmail',coalesce(auth.jwt()->>'email',''),'category','Pengadaan Anggaran','amount',p_amount,'account',p_disbursement_method,
  'note',v_req.document_number||' — '||v_req.project_name||case when trim(coalesce(p_notes,''))<>'' then ' — '||trim(p_notes) else '' end);
 v_new_payload:=v_payload||jsonb_build_object('cash',case when p_disbursement_method='cash' then v_cash-p_amount else v_cash end,
  'bank',case when p_disbursement_method='bank' then v_bank-p_amount else v_bank end,'nextTransactionSequence',v_seq+1,
  'transactions',coalesce(v_payload->'transactions','[]'::jsonb)||jsonb_build_array(v_tx));
 update public.treasury_state set payload=v_new_payload,updated_at=v_now where id=true;
 insert into public.budget_disbursements(request_id,idempotency_key,amount,disbursement_date,disbursement_method,treasury_transaction_id,notes,confirmed_by)
 values(p_request_id,p_idempotency_key,p_amount,p_disbursement_date,p_disbursement_method,v_txid,coalesce(p_notes,''),auth.uid());
 update public.budget_requests set status=case when p_amount=v_remaining then 'disbursed' else 'partially_disbursed' end,
  workflow_note='Pencairan Treasury tercatat: '||v_txid where id=p_request_id;
 return jsonb_build_object('ok',true,'duplicate',false,'transaction_id',v_txid,'amount',p_amount,'remaining',v_remaining-p_amount,
  'status',case when p_amount=v_remaining then 'disbursed' else 'partially_disbursed' end);
end; $$;

alter table public.budget_user_roles enable row level security;
alter table public.budget_requests enable row level security;
alter table public.budget_request_items enable row level security;
alter table public.budget_revisions enable row level security;
alter table public.budget_approvals enable row level security;
alter table public.budget_disbursements enable row level security;
alter table public.budget_documents enable row level security;
alter table public.budget_audit_log enable row level security;

drop policy if exists budget_roles_select on public.budget_user_roles;
create policy budget_roles_select on public.budget_user_roles for select to authenticated using(user_id=(select auth.uid()) or public.budget_has_role('superadmin'));
drop policy if exists budget_roles_insert on public.budget_user_roles;
create policy budget_roles_insert on public.budget_user_roles for insert to authenticated with check(public.treasury_session_valid() and public.budget_has_role('superadmin') and assigned_by=(select auth.uid()));
drop policy if exists budget_roles_update on public.budget_user_roles;
create policy budget_roles_update on public.budget_user_roles for update to authenticated using(public.treasury_session_valid() and public.budget_has_role('superadmin')) with check(public.treasury_session_valid() and public.budget_has_role('superadmin'));
drop policy if exists budget_roles_delete on public.budget_user_roles;
create policy budget_roles_delete on public.budget_user_roles for delete to authenticated using(public.treasury_session_valid() and public.budget_has_role('superadmin'));

drop policy if exists budget_requests_select on public.budget_requests;
create policy budget_requests_select on public.budget_requests for select to authenticated using(public.treasury_session_valid() and (applicant_id=(select auth.uid()) or public.budget_has_role('treasurer') or public.budget_has_role('chairman')));
drop policy if exists budget_requests_insert on public.budget_requests;
create policy budget_requests_insert on public.budget_requests for insert to authenticated with check(public.treasury_session_valid() and applicant_id=(select auth.uid()) and status='draft');
drop policy if exists budget_requests_update on public.budget_requests;
create policy budget_requests_update on public.budget_requests for update to authenticated using(public.treasury_session_valid() and (applicant_id=(select auth.uid()) or public.budget_has_role('treasurer') or public.budget_has_role('chairman'))) with check(public.treasury_session_valid() and (applicant_id=(select auth.uid()) or public.budget_has_role('treasurer') or public.budget_has_role('chairman')));

drop policy if exists budget_items_select on public.budget_request_items;
create policy budget_items_select on public.budget_request_items for select to authenticated using(public.treasury_session_valid() and exists(select 1 from public.budget_requests r where r.id=request_id));
drop policy if exists budget_items_insert on public.budget_request_items;
create policy budget_items_insert on public.budget_request_items for insert to authenticated with check(public.treasury_session_valid() and exists(select 1 from public.budget_requests r where r.id=request_id and ((r.applicant_id=(select auth.uid()) and r.status='draft') or (public.budget_has_role('treasurer') and r.status in('submitted','treasurer_review')))));

drop policy if exists budget_revisions_select on public.budget_revisions;
create policy budget_revisions_select on public.budget_revisions for select to authenticated using(public.treasury_session_valid() and exists(select 1 from public.budget_requests r where r.id=request_id));
drop policy if exists budget_revisions_insert on public.budget_revisions;
create policy budget_revisions_insert on public.budget_revisions for insert to authenticated with check(public.treasury_session_valid() and ((public.budget_has_role('treasurer') and created_by=(select auth.uid())) or exists(select 1 from public.budget_requests r where r.id=request_id and r.applicant_id=(select auth.uid()) and r.status='draft' and created_by=(select auth.uid()))));

drop policy if exists budget_approvals_select on public.budget_approvals;
create policy budget_approvals_select on public.budget_approvals for select to authenticated using(public.treasury_session_valid() and exists(select 1 from public.budget_requests r where r.id=request_id));
drop policy if exists budget_disbursements_select on public.budget_disbursements;
create policy budget_disbursements_select on public.budget_disbursements for select to authenticated using(public.treasury_session_valid() and exists(select 1 from public.budget_requests r where r.id=request_id));
drop policy if exists budget_disbursements_insert on public.budget_disbursements;
create policy budget_disbursements_insert on public.budget_disbursements for insert to authenticated with check(public.treasury_session_valid() and public.budget_has_role('treasurer') and confirmed_by=(select auth.uid()) and exists(select 1 from public.treasury_state ts where ts.id=true and exists(select 1 from jsonb_array_elements(coalesce(ts.payload->'transactions','[]'::jsonb)) t where t->>'transactionId'=treasury_transaction_id and t->>'type'='expense')));

drop policy if exists budget_documents_select on public.budget_documents;
create policy budget_documents_select on public.budget_documents for select to authenticated using(public.treasury_session_valid() and exists(select 1 from public.budget_requests r where r.id=request_id));
drop policy if exists budget_documents_insert on public.budget_documents;
create policy budget_documents_insert on public.budget_documents for insert to authenticated with check(public.treasury_session_valid() and uploaded_by=(select auth.uid()) and exists(select 1 from public.budget_requests r where r.id=request_id and (r.applicant_id=(select auth.uid()) or public.budget_has_role('treasurer'))));
drop policy if exists budget_audit_select on public.budget_audit_log;
create policy budget_audit_select on public.budget_audit_log for select to authenticated using(public.treasury_session_valid() and public.budget_has_role('superadmin'));

drop trigger if exists budget_requests_guard_before_update on public.budget_requests;
create trigger budget_requests_guard_before_update before update on public.budget_requests for each row execute function public.budget_guard_request_update();
drop trigger if exists budget_requests_audit_after_change on public.budget_requests;
create trigger budget_requests_audit_after_change after insert or update on public.budget_requests for each row execute function public.budget_audit_request_event();
drop trigger if exists budget_items_audit_after_insert on public.budget_request_items;
create trigger budget_items_audit_after_insert after insert on public.budget_request_items for each row execute function public.budget_audit_child_event();
drop trigger if exists budget_revisions_audit_after_insert on public.budget_revisions;
create trigger budget_revisions_audit_after_insert after insert on public.budget_revisions for each row execute function public.budget_audit_child_event();
drop trigger if exists budget_disbursements_audit_after_insert on public.budget_disbursements;
create trigger budget_disbursements_audit_after_insert after insert on public.budget_disbursements for each row execute function public.budget_audit_child_event();
drop trigger if exists budget_documents_audit_after_insert on public.budget_documents;
create trigger budget_documents_audit_after_insert after insert on public.budget_documents for each row execute function public.budget_audit_child_event();

grant select,insert,update,delete on public.budget_user_roles to authenticated;
grant select,insert,update on public.budget_requests to authenticated;
grant select,insert on public.budget_request_items,public.budget_revisions to authenticated;
grant select on public.budget_approvals to authenticated;
grant select,insert on public.budget_disbursements,public.budget_documents to authenticated;
grant select on public.budget_audit_log to authenticated;
grant execute on function public.budget_has_role(text) to authenticated;
grant execute on function public.budget_assign_role(uuid,text) to authenticated;
grant execute on function public.budget_create_request(text,text,bigint,date,text,jsonb) to authenticated;
grant execute on function public.budget_treasurer_action(uuid,text,text,jsonb) to authenticated;
grant execute on function public.budget_applicant_revision_response(uuid,boolean,text) to authenticated;
grant execute on function public.budget_chairman_action(uuid,text,text) to authenticated;
grant execute on function public.budget_disburse(uuid,bigint,date,text,text,uuid) to authenticated;
revoke all on function public.budget_has_role(text) from public,anon;
revoke all on function public.budget_assign_role(uuid,text) from public,anon;
revoke all on function public.budget_create_request(text,text,bigint,date,text,jsonb) from public,anon;
revoke all on function public.budget_treasurer_action(uuid,text,text,jsonb) from public,anon;
revoke all on function public.budget_applicant_revision_response(uuid,boolean,text) from public,anon;
revoke all on function public.budget_chairman_action(uuid,text,text) from public,anon;
revoke all on function public.budget_disburse(uuid,bigint,date,text,text,uuid) from public,anon;

insert into storage.buckets(id,name,public) values('budget-documents','budget-documents',false) on conflict(id) do nothing;
drop policy if exists budget_documents_storage_select on storage.objects;
create policy budget_documents_storage_select on storage.objects for select to authenticated using(bucket_id='budget-documents' and exists(select 1 from public.budget_documents d where d.storage_path=name));
drop policy if exists budget_documents_storage_insert on storage.objects;
create policy budget_documents_storage_insert on storage.objects for insert to authenticated with check(bucket_id='budget-documents' and public.treasury_session_valid() and exists(select 1 from public.budget_requests r where r.id::text=split_part(name,'/',1) and (r.applicant_id=(select auth.uid()) or public.budget_has_role('treasurer'))));
