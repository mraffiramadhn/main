alter table public.budget_requests
 add column if not exists account_provider_type text,
 add column if not exists account_provider text,
 add column if not exists account_provider_other text,
 add column if not exists account_number text,
 add column if not exists account_holder text;

drop function if exists public.budget_create_request(text,text,bigint,date,text,jsonb);

create function public.budget_create_request(
 p_project_name text,
 p_person_in_charge text,
 p_requested_amount bigint,
 p_disbursement_date date,
 p_disbursement_method text,
 p_items jsonb,
 p_payment_details jsonb default null
)
returns uuid
language plpgsql
security invoker
set search_path=public,pg_catalog
as $$
declare
 v_id uuid;
 v_item jsonb;
 v_line integer:=0;
 v_qty numeric;
 v_price bigint;
 v_subtotal bigint;
 v_total bigint:=0;
 v_snapshot jsonb;
 v_type text;
 v_provider text;
 v_other text;
 v_account_number text;
 v_account_holder text;
begin
 if auth.uid() is null or not public.treasury_session_valid() then
  raise exception 'Sesi Treasury tidak valid atau telah berakhir';
 end if;
 if char_length(trim(coalesce(p_project_name,'')))<2 or char_length(trim(coalesce(p_person_in_charge,'')))<2 then
  raise exception 'Nama proyek dan penanggung jawab wajib diisi';
 end if;
 if p_requested_amount<=0 or p_disbursement_date is null or p_disbursement_date<(now() at time zone 'Asia/Jakarta')::date then
  raise exception 'Nominal atau tanggal pencairan tidak valid';
 end if;
 if p_disbursement_method not in('cash','bank') then
  raise exception 'Metode pencairan tidak valid';
 end if;

 if p_disbursement_method='bank' then
  if jsonb_typeof(p_payment_details)<>'object' then
   raise exception 'Informasi rekening tujuan wajib diisi';
  end if;
  v_type:=p_payment_details->>'provider_type';
  v_provider:=p_payment_details->>'provider';
  v_other:=nullif(trim(p_payment_details->>'provider_other'),'');
  v_account_number:=nullif(trim(p_payment_details->>'account_number'),'');
  v_account_holder:=nullif(trim(p_payment_details->>'account_holder'),'');
  if v_type not in('bank','ewallet') then raise exception 'Jenis layanan rekening tidak valid'; end if;
  if v_type='bank' and v_provider not in('BCA','BNI','BRI','Bank Mandiri','other') then raise exception 'Pilihan bank tidak valid'; end if;
  if v_type='ewallet' and v_provider not in('DANA','GoPay','ShopeePay','OVO','other') then raise exception 'Pilihan e-wallet tidak valid'; end if;
  if v_provider='other' and v_other is null then raise exception 'Nama bank atau e-wallet lainnya wajib diisi'; end if;
  if v_account_number is null or v_account_holder is null then raise exception 'Nomor rekening dan nama pemilik rekening wajib diisi'; end if;
 else
  v_type:=null;v_provider:=null;v_other:=null;v_account_number:=null;v_account_holder:=null;
 end if;

 if jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)<1 or jsonb_array_length(p_items)>30 then
  raise exception 'Rincian anggaran harus berisi 1 sampai 30 baris';
 end if;
 insert into public.budget_requests(
  project_name,person_in_charge,requested_amount,final_amount,disbursement_date,disbursement_method,
  account_provider_type,account_provider,account_provider_other,account_number,account_holder,applicant_id,status
 )
 values(
  trim(p_project_name),trim(p_person_in_charge),p_requested_amount,0,p_disbursement_date,p_disbursement_method,
  v_type,v_provider,v_other,v_account_number,v_account_holder,auth.uid(),'draft'
 ) returning id into v_id;

 for v_item in select value from jsonb_array_elements(p_items) loop
  v_line:=v_line+1;
  v_qty:=coalesce(nullif(v_item->>'quantity','')::numeric,1);
  v_price:=coalesce(nullif(v_item->>'unit_price','')::bigint,0);
  if v_qty<=0 or v_price<0 or char_length(trim(coalesce(v_item->>'description','')))<2 then
   raise exception 'Rincian anggaran tidak valid';
  end if;
  v_subtotal:=round(v_qty*v_price)::bigint;
  v_total:=v_total+v_subtotal;
  insert into public.budget_request_items(request_id,revision_number,line_no,description,quantity,unit,unit_price,subtotal)
  values(v_id,0,v_line,trim(v_item->>'description'),v_qty,coalesce(nullif(trim(v_item->>'unit'),''),'unit'),v_price,v_subtotal);
 end loop;
 if v_total<>p_requested_amount then raise exception 'Total rincian harus sama dengan nominal pengajuan'; end if;

 select jsonb_build_object(
  'revision_number',0,'project_name',p_project_name,'person_in_charge',p_person_in_charge,
  'requested_amount',p_requested_amount,'final_amount',p_requested_amount,
  'payment_details',case when p_disbursement_method='bank' then jsonb_build_object(
   'provider_type',v_type,'provider',v_provider,'provider_other',v_other,
   'account_number',v_account_number,'account_holder',v_account_holder
  ) else null end,
  'items',coalesce(jsonb_agg(jsonb_build_object('description',i.description,'quantity',i.quantity,'unit',i.unit,'unit_price',i.unit_price,'subtotal',i.subtotal) order by i.line_no),'[]'::jsonb)
 )
 into v_snapshot
 from public.budget_request_items i
 where i.request_id=v_id and i.revision_number=0;

 insert into public.budget_revisions(request_id,revision_number,requested_amount,final_amount,snapshot,created_by)
 values(v_id,0,p_requested_amount,p_requested_amount,v_snapshot,auth.uid());
 update public.budget_requests set status='submitted',workflow_note='Pengajuan dikirim' where id=v_id;
 return v_id;
end;
$$;

grant execute on function public.budget_create_request(text,text,bigint,date,text,jsonb,jsonb) to authenticated;
revoke all on function public.budget_create_request(text,text,bigint,date,text,jsonb,jsonb) from public,anon;
