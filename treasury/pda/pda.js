(async()=>{
'use strict';
const $=id=>document.getElementById(id);
const setHidden=(id,value)=>{const el=$(id);if(el)el.hidden=!!value;};
const status=(id,msg)=>{const el=$(id);if(el)el.textContent=msg||''};
// Delegasi event dipasang sebelum proses bootstrap asinkron agar tombol tetap terhubung.
document.addEventListener('click',event=>{
 const button=event.target?.closest?.('#requestForm button[type="submit"],#requestForm input[type="submit"]');
 if(!button)return;
 event.preventDefault();
 event.stopImmediatePropagation();
 const form=$('requestForm');
 if(!form)return;
 if(!form.reportValidity()){
  status('requestStatus','Periksa kembali kolom wajib yang belum valid.');
  return;
 }
 status('requestStatus','Klik Kirim Pengajuan diterima. Memvalidasi formulir…');
 Promise.resolve(createRequest({preventDefault(){}})).catch(error=>{
  const message=error?.message||String(error);
  status('requestStatus','Pengajuan gagal diproses: '+message);
  console.error('PDA submit button handler failed',error);
 });
},true);
document.addEventListener('submit',event=>{
 if(event.target?.id!=='requestForm')return;
 event.preventDefault();
 status('requestStatus','Klik Kirim Pengajuan diterima. Memvalidasi formulir…');
 Promise.resolve(createRequest(event)).catch(error=>{
  const message=error?.message||String(error);
  status('requestStatus','Pengajuan gagal diproses: '+message);
  console.error('PDA submit handler failed',error);
 });
},true);
document.addEventListener('click',event=>{
 const back=event.target?.closest?.('#backToRealizationDetail');
 if(!back)return;
 event.preventDefault();
 const id=activeRequest?.id||requests.find(r=>r.document_number===$('realizationPageNumber')?.textContent?.split(' · ')[0])?.id;
 if(id){showPage('disbursement');openDetail(id,'disbursement');}
},true);
document.addEventListener('click',event=>{
 const button=event.target?.closest?.('#confirmDisbursement');
 if(!button)return;
 event.preventDefault();
 event.stopImmediatePropagation();
 status('globalStatus','Klik Konfirmasi Pencairan diterima. Memvalidasi pencairan…');
 Promise.resolve(disburse(button.dataset.requestId||'' )).catch(error=>{
  const message=error?.message||String(error);
  status('globalStatus','Pencairan gagal diproses: '+message);
  console.error('PDA disbursement click handler failed',error);
 });
},true);
const loginButton=$('loginButton');
const initialLoginLabel=loginButton?.textContent||'Masuk';
let loginHandler=null;
if(loginButton)loginButton.addEventListener('click',()=>{
 if(loginHandler)loginHandler();
 else status('loginStatus','Layanan autentikasi masih disiapkan. Tunggu beberapa saat lalu coba lagi.');
});
status('loginStatus','Menghubungkan layanan autentikasi…');
let ready=false;
try{
 ready=await Promise.race([
  Promise.resolve(window.__pdaSdkReady),
  new Promise((_,reject)=>setTimeout(()=>reject(new Error('Waktu tunggu SDK Supabase habis.')),18000))
 ]);
}catch(e){
 status('loginStatus','Autentikasi belum siap: '+(e.message||String(e)));
 if(loginButton){loginButton.disabled=true;loginButton.textContent='Belum siap'}
 return;
}
if(!ready||!window.supabase?.createClient){
 status('loginStatus','SDK Supabase gagal dimuat. Periksa koneksi/CDN lalu muat ulang.');
 if(loginButton){loginButton.disabled=true;loginButton.textContent='Belum siap'}
 return;
}
const SUPABASE_URL='https://ynrdhuhykzsuxsbauvkd.supabase.co';
const SUPABASE_PUBLISHABLE_KEY='sb_publishable_zrvPiE6yzvsfmoHt6hEFFg_Qv82LoKA';
const sb=window.supabase.createClient(SUPABASE_URL,SUPABASE_PUBLISHABLE_KEY);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=v=>'Rp'+Number(v||0).toLocaleString('id-ID');
const dateLabel=v=>v?new Date(v+'T00:00:00').toLocaleDateString('id-ID',{day:'2-digit',month:'short',year:'numeric'}):'—';
const timeLabel=v=>v?new Date(v).toLocaleString('id-ID'):'—';
const statusLabels={draft:'Draft',submitted:'Menunggu Bendahara',treasurer_review:'Diperiksa Bendahara',applicant_revision_review:'Menunggu respons pemohon',chairman_review:'Menunggu Ketua',approved:'Disetujui',rejected:'Ditolak',revision_rejected:'Revisi ditolak pemohon',cancelled:'Dibatalkan',partially_disbursed:'Sebagian direalisasikan',disbursed:'Sudah direalisasikan'};
const statusClass=s=>['approved','disbursed'].includes(s)?'good':['rejected','revision_rejected','cancelled'].includes(s)?'bad':'wait';
function activeDisbursement(req){
 return disbursements.filter(d=>d.request_id===req.id&&['pending','linked'].includes(d.status))
  .sort((a,b)=>String(b.confirmed_at||'').localeCompare(String(a.confirmed_at||'')))[0]||null;
}
function applicationRevisionTotal(req){
 return currentItems(req).reduce((n,x)=>n+Number(x.subtotal??Math.round(Number(x.quantity||0)*Number(x.unit_price||0))),0);
}
function requestStatusLabel(req){
 if(['approved','partially_disbursed','disbursed'].includes(req.status)){
  const active=activeDisbursement(req);
  if(active?.status==='linked')return 'Realisasi tercatat di Treasury';
  if(active?.realization_finalized_at)return 'Realisasi final · menunggu pencatatan Treasury';
  if(active?.is_provisional)return 'Kode aktif · menunggu nota transaksi';
  const previous=disbursements.filter(d=>d.request_id===req.id).sort((a,b)=>String(b.confirmed_at||'').localeCompare(String(a.confirmed_at||'')))[0];
  if(previous?.status==='cancelled')return 'Disetujui · kode realisasi dibatalkan';
  return 'Disetujui · belum ada kode realisasi';
 }
 return statusLabels[req.status]||req.status;
}
let currentUser=null,treasuryRole=null,budgetRole=null,isTreasurer=false,isChairman=false,isSuperadmin=false;
let requests=[],items=[],realizationItems=[],approvals=[],disbursements=[],documents=[],auditRows=[],activeRequest=null,guardTimer=null,guardBusy=false;
const today=()=>new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Jakarta'});
const CHAIRMAN_NAME='Mochammad Zhafarani Azzhauhar';
function showLogin(message){setHidden('loginCard',false);setHidden('appShell',true);if(message)status('loginStatus',message)}
function showApp(){setHidden('loginCard',true);setHidden('appShell',false)}
function setRoleUI(){
 const label=isSuperadmin?'Bendahara 1 · Superadmin':isTreasurer?'Bendahara 1':isChairman?'Ketua Kelas · '+CHAIRMAN_NAME:'Pemohon';
 $('roleLabel').textContent=label;
 document.querySelectorAll('[data-role="treasurer"]').forEach(el=>el.hidden=!isTreasurer);
 document.querySelectorAll('[data-role="chairman"]').forEach(el=>el.hidden=!isChairman);
 document.querySelectorAll('[data-role="superadmin"]').forEach(el=>el.hidden=!isSuperadmin);
 document.querySelectorAll('[data-role-page]').forEach(el=>{const r=el.dataset.rolePage;el.hidden=!(r==='treasurer'?isTreasurer:r==='chairman'?isChairman:isSuperadmin)});
}
async function registerSession(){
 const {data,error}=await sb.rpc('treasury_register_session');
 if(error||data!==true)throw error||new Error('Sesi perangkat gagal didaftarkan');
 const valid=await sb.rpc('treasury_session_valid');
 if(valid.error||valid.data!==true)throw valid.error||new Error('Sesi tidak valid');
}
function startGuard(){if(guardTimer)clearInterval(guardTimer);guardTimer=setInterval(checkSession,30000)}
async function checkSession(){
 if(!currentUser||guardBusy)return;
 guardBusy=true;
 try{const {data,error}=await sb.rpc('treasury_session_valid');if(error||data!==true){await logoutLocal('Sesi berakhir atau akun digunakan di perangkat lain. Silakan login kembali.')}}catch(e){await logoutLocal('Sesi tidak dapat diverifikasi. Silakan login kembali.')}
 finally{guardBusy=false}
}
async function logoutLocal(msg){
 if(guardTimer)clearInterval(guardTimer);guardTimer=null;
 try{await sb.auth.signOut({scope:'local'})}catch(e){}
 currentUser=null;showLogin(msg||'Kamu sudah keluar.');
}
async function loadRoles(){
 const [t,b]=await Promise.all([
  sb.from('treasury_roles').select('role').eq('user_id',currentUser.id).maybeSingle(),
  sb.from('budget_user_roles').select('role').eq('user_id',currentUser.id).maybeSingle()
 ]);
 if(t.error)throw t.error;if(b.error)throw b.error;
 treasuryRole=t.data?.role||null;budgetRole=b.data?.role||null;
 isSuperadmin=treasuryRole==='superadmin';
 isTreasurer=isSuperadmin||budgetRole==='treasurer';
 isChairman=budgetRole==='chairman';
 setRoleUI();
}
async function enterApp(){
 await registerSession();
 await loadRoles();
 showApp();startGuard();
 $('sessionLabel').textContent='Login: '+(currentUser.email||'akun aktif')+' · sesi maksimal 12 jam';
 await loadData();
}
async function login(){
 const btn=$('loginButton');if(!btn||btn.disabled)return;
 const email=$('loginEmail')?.value.trim()||'',password=$('loginPassword')?.value||'';
 if(!email||!password){status('loginStatus','Isi email dan password terlebih dahulu.');return}
 btn.disabled=true;btn.textContent='Memproses…';status('loginStatus','Memverifikasi CAPTCHA dan akun…');
 try{
  if(!window.ramaTurnstile?.getToken)throw new Error('Layanan verifikasi Cloudflare belum siap. Muat ulang halaman.');
  const token=await window.ramaTurnstile.getToken();
  status('loginStatus','CAPTCHA berhasil. Memeriksa akun Supabase…');
  const {data,error}=await sb.auth.signInWithPassword({email,password,options:{captchaToken:token}});
  try{window.ramaTurnstile.reset()}catch(_){}
  if(error)throw error;
  if(!data?.user)throw new Error('Autentikasi tidak mengembalikan data pengguna.');
  currentUser=data.user;
  status('loginStatus','Akun berhasil diverifikasi. Menyiapkan dashboard…');
  await enterApp();
  status('globalStatus','Login berhasil.');
 }catch(e){
  currentUser=null;
  try{await sb.auth.signOut({scope:'local'})}catch(_){}
  showLogin('Login gagal: '+(e?.message||String(e)));
  try{window.ramaTurnstile?.reset()}catch(_){}
 }finally{
  btn.disabled=false;btn.textContent=initialLoginLabel;
 }
}
async function loadData(){
 status('globalStatus','Memuat data PDA…');
 const {data,error}=await sb.from('budget_requests').select('*').order('created_at',{ascending:false});
 if(error)throw error;
 requests=data||[];
 const ids=requests.map(r=>r.id);
 items=[];realizationItems=[];approvals=[];disbursements=[];documents=[];auditRows=[];
 if(ids.length){
  const [i,ri,a,d,docs]=await Promise.all([
   sb.from('budget_request_items').select('*').in('request_id',ids).order('revision_number').order('line_no'),
   sb.from('budget_realization_items').select('*').in('request_id',ids).order('line_no'),
   sb.from('budget_approvals').select('*').in('request_id',ids).order('decided_at'),
   sb.from('budget_disbursements').select('*').in('request_id',ids).order('confirmed_at'),
   sb.from('budget_documents').select('*').in('request_id',ids).order('created_at')
  ]);
  for(const r of [i,ri,a,d,docs])if(r.error)throw r.error;
  items=i.data||[];realizationItems=ri.data||[];approvals=a.data||[];disbursements=d.data||[];documents=docs.data||[];
 }
 if(isSuperadmin){const {data,error:aErr}=await sb.from('budget_audit_log').select('*').order('created_at',{ascending:false}).limit(100);if(aErr)throw aErr;auditRows=data||[]}
 renderAll();status('globalStatus','Data diperbarui '+new Date().toLocaleTimeString('id-ID'));
}
function currentItems(req){return items.filter(x=>x.request_id===req.id&&x.revision_number===req.current_revision).sort((a,b)=>a.line_no-b.line_no)}
function approvalsFor(req){return approvals.filter(x=>x.request_id===req.id)}
function finalApprovalDecisionsFor(req){
 const current=approvalsFor(req).filter(a=>Number(a.revision_number)===Number(req.current_revision));
 const pick=stage=>[...current].reverse().find(a=>a.approval_stage===stage&&['approved','rejected'].includes(a.decision)&&/^[A-Z0-9]{20}$/.test(a.esignature_code||''));
 const treasurer=pick('treasurer');
 if(!treasurer)return null;
 if(treasurer.decision==='rejected')return {treasurer,chairman:null};
 const chairman=pick('chairman');
 return chairman?{treasurer,chairman}:null;
}
function paidFor(req){return disbursements.filter(x=>x.request_id===req.id&&x.status==='linked').reduce((n,x)=>n+Number(x.amount||0),0)}
function reservedFor(req){return disbursements.filter(x=>x.request_id===req.id&&x.status!=='cancelled').reduce((n,x)=>n+Number(x.amount||0),0)}
function finalPdfReady(req){
 const decisions=finalApprovalDecisionsFor(req);
 if(!decisions||decisions.treasurer.decision!=='approved'||decisions.chairman?.decision!=='approved')return false;
 const active=activeDisbursement(req);
 if(!active||active.is_provisional||!active.realization_finalized_at||! /^[A-Z0-9]{20}$/.test(active.realization_esignature_code||'')||Number(active.amount||0)<=0)return false;
 const total=sumItems(realizationItems.filter(x=>x.request_id===req.id));
 return total===Number(active.amount||0);
}
function card(req,mode){
 const current=Number(req.final_amount||applicationRevisionTotal(req));
 return '<article class="request-card"><div><h3>'+esc(req.project_name)+'</h3><p>'+esc(req.document_number)+'</p><p>PJ: '+esc(req.person_in_charge)+' · Anggaran final '+money(current)+'</p><div class="request-meta"><span class="status-tag '+statusClass(req.status)+'">'+esc(requestStatusLabel(req))+'</span><span class="status-tag">REV-'+String(req.current_revision).padStart(2,'0')+'</span><span class="status-tag">'+dateLabel(req.disbursement_date)+'</span></div></div><button type="button" data-open="'+req.id+'">Detail</button></article>';
}
function empty(msg){return '<div class="empty-state">'+esc(msg)+'</div>'}
function renderList(id,list,mode,emptyText){
 const el=$(id);if(!el)return;
 el.innerHTML=list.length?list.map(r=>card(r,mode)).join(''):empty(emptyText);
 el.querySelectorAll('[data-open]').forEach(b=>b.addEventListener('click',()=>openDetail(b.dataset.open,mode)));
}
function renderAll(){
 const visible=requests;
 const total=visible.length,waiting=visible.filter(r=>['submitted','treasurer_review','applicant_revision_review','chairman_review'].includes(r.status)).length;
 const approved=visible.filter(r=>['approved','partially_disbursed','disbursed'].includes(r.status)).length;
 const realized=disbursements.filter(d=>d.status==='linked').reduce((n,d)=>n+Number(d.amount||0),0);
 $('stats').innerHTML=[
  ['Total pengajuan',total],['Menunggu proses',waiting],['Disetujui',approved],['Realisasi pencairan',money(realized)]
 ].map(([a,b])=>'<div class="pda-stat"><span>'+a+'</span><strong>'+b+'</strong></div>').join('');
 renderList('recentRequests',visible.slice(0,5),'recent','Belum ada pengajuan anggaran.');
 renderList('myRequests',visible.filter(r=>r.applicant_id===currentUser.id),'mine','Kamu belum mengirim pengajuan.');
 renderList('treasurerRequests',isTreasurer?visible.filter(r=>['submitted','treasurer_review'].includes(r.status)):[],'treasurer','Tidak ada pengajuan yang menunggu Bendahara.');
 renderList('chairmanRequests',isChairman?visible.filter(r=>r.status==='chairman_review'):[],'chairman','Tidak ada pengajuan yang menunggu Ketua.');
 renderList('disbursementRequests',isTreasurer?visible.filter(r=>['approved','partially_disbursed'].includes(r.status)):[],'disbursement','Belum ada anggaran yang menunggu pencairan.');
 renderList('archiveRequests',visible,'archive','Belum ada arsip dokumen.');
 if(isSuperadmin)$('auditRows').innerHTML=auditRows.length?auditRows.map(a=>'<div class="audit-item"><strong>'+esc(a.action)+'</strong><br>'+esc(a.actor_email||'Sistem')+' · '+timeLabel(a.created_at)+'<br>'+esc(JSON.stringify(a.details||{}))+'</div>').join(''):empty('Belum ada aktivitas.');
}
function addItemRow(containerId='requestItems',item={}){
 const box=$(containerId);const row=document.createElement('div');row.className='item-row';
 row.innerHTML='<label class="wide">Kebutuhan / keterangan<input data-item-description maxlength="240" placeholder="Contoh: Konsumsi peserta" value="'+esc(item.description||'')+'"></label>'+
 '<label>Jumlah<input data-item-qty type="number" min="0.01" step="0.01" value="'+esc(item.quantity??1)+'"></label>'+
 '<label>Satuan<input data-item-unit maxlength="30" value="'+esc(item.unit||'pcs')+'"></label>'+
 '<label>Harga satuan<input data-item-price type="number" min="0" step="1" value="'+esc(item.unit_price??0)+'"></label>'+
 '<button class="remove-item" type="button" aria-label="Hapus rincian">×</button>';
 row.querySelector('.remove-item').onclick=()=>{row.remove();updateFormTotal(containerId)};
 row.querySelectorAll('input').forEach(i=>i.addEventListener('input',()=>updateFormTotal(containerId)));
 box.appendChild(row);updateFormTotal(containerId);
}
function readItems(containerId){
 return [...$(containerId).querySelectorAll('.item-row')].map(row=>({
  description:row.querySelector('[data-item-description]').value.trim(),
  quantity:Number(row.querySelector('[data-item-qty]').value||0),
  unit:row.querySelector('[data-item-unit]').value.trim()||'pcs',
  unit_price:Number(row.querySelector('[data-item-price]').value||0)
 })).filter(x=>x.description&&x.quantity>0&&x.unit_price>=0);
}
function sumItems(rows){return rows.reduce((n,x)=>n+Math.round(x.quantity*x.unit_price),0)}
function updateFormTotal(containerId='requestItems'){
 const rows=readItems(containerId),sum=sumItems(rows);
 if(containerId==='requestItems')$('requestTotal').textContent=money(sum);
 const total=$('revisionTotal');if(total&&containerId==='revisionItems')total.textContent=money(sum);
 const realizationTotal=$('realizationTotal');if(realizationTotal&&containerId==='realizationItemsEditor')realizationTotal.textContent=money(sum);
 const comparison=$('realizationComparison');
 if(comparison&&containerId==='realizationItemsEditor'){
  const approved=Number(activeRequest?.final_amount||0),delta=sum-approved;
  const conclusion=delta>0?'MELEBIHI ANGGARAN FINAL '+money(delta):delta<0?'DI BAWAH ANGGARAN FINAL · SISA '+money(Math.abs(delta)):'SESUAI ANGGARAN FINAL';
  comparison.textContent='Perhitungan sementara nota: '+money(sum)+' dibanding anggaran final '+money(approved)+' · '+conclusion+'. Belum dikunci.';
 }
}
function showPage(name){
 const nav=document.querySelector('.pda-nav');
 const target=$('page-'+name);
 const trigger=nav?.querySelector('button[data-page="'+CSS.escape(name)+'"]');
 if(!target||!trigger||(trigger.hidden&&name!=='realization'))return false;
 document.querySelectorAll('#appShell .page').forEach(section=>{
  section.classList.remove('active');section.hidden=true;section.setAttribute('aria-hidden','true');
 });
 document.querySelectorAll('.pda-nav button[data-page]').forEach(button=>{
  const active=button===trigger;
  button.classList.toggle('active',active);
  button.setAttribute('aria-current',active?'page':'false');
 });
 target.hidden=false;target.classList.add('active');target.setAttribute('aria-hidden','false');
 const detail=$('detailPanel');if(detail)detail.hidden=true;
 activeRequest=null;
 return true;
}
function detailCell(label,value){return '<div class="detail-cell"><span>'+label+'</span><strong>'+value+'</strong></div>'}
function itemTable(rows){
 return '<div class="tablewrap"><table class="detail-table"><thead><tr><th>No.</th><th>Uraian</th><th>Volume</th><th>Harga</th><th>Subtotal</th></tr></thead><tbody>'+
 rows.map((x,i)=>'<tr><td>'+(i+1)+'</td><td>'+esc(x.description)+'</td><td>'+esc(x.quantity)+' '+esc(x.unit)+'</td><td>'+money(x.unit_price)+'</td><td>'+money(x.subtotal)+'</td></tr>').join('')+
 '</tbody></table></div>';
}
async function openDetail(id,mode){
 const req=requests.find(r=>r.id===id);if(!req)return;
 activeRequest=req;
 const rows=currentItems(req),reqApprovals=approvalsFor(req);
 const reqDis=disbursements.filter(d=>d.request_id===req.id).sort((a,b)=>String(a.confirmed_at||'').localeCompare(String(b.confirmed_at||'')));
 const active=activeDisbursement(req);
 const canIssue=isTreasurer&&['approved','partially_disbursed'].includes(req.status)&&!active;
 const canEdit=isTreasurer&&active?.status==='pending'&&active.is_provisional===true&&!active.realization_finalized_at;
 const realizationLocked=!!active&&(!active.is_provisional||!!active.realization_finalized_at||active.status==='linked');
 const existingRealization=realizationItems.filter(x=>x.request_id===req.id).sort((a,b)=>a.line_no-b.line_no);
 const approvedRevisionTotal=applicationRevisionTotal(req);
 $('detailTitle').textContent=req.project_name;
 $('detailNumber').textContent=req.document_number;
 let html='<div class="detail-grid">'+
 detailCell('Penanggung jawab',esc(req.person_in_charge))+
 detailCell('Status','<span class="status-tag '+statusClass(req.status)+'">'+esc(requestStatusLabel(req))+'</span>')+
 detailCell('Nominal diajukan · revisi final',money(approvedRevisionTotal))+
 detailCell('Anggaran final disetujui',money(req.final_amount))+
 (reqDis.length?detailCell('Nominal realisasi final',active?(active.is_provisional?'Belum difinalisasi':money(active.amount)):'Belum ada kode aktif'):'')+
 detailCell('Tanggal pencairan',dateLabel(req.disbursement_date))+
 detailCell('Metode pencairan',req.disbursement_method==='bank'?'Rekening':'Tunai')+
 (req.disbursement_method==='bank'?detailCell('Bank / E-Wallet',esc(req.account_provider_type==='bank'?'Bank':'E-Wallet')+' · '+esc(req.account_provider==='other'?req.account_provider_other:(req.account_provider_label||req.account_provider)))+detailCell('No. Rekening',esc(req.account_number||'—'))+detailCell('Nama Pemilik Rekening',esc(req.account_holder||'—')):'')+
 detailCell('Tanggal pengajuan',timeLabel(req.created_at))+
 detailCell('Revisi aktif','REV-'+String(req.current_revision).padStart(2,'0'))+
 '</div><h3>Rincian penggunaan yang disetujui</h3>'+itemTable(rows);
 if(canEdit){
  html+='<h3>Rincian nota transaksi / realisasi</h3><p class="muted small">Kode realisasi sudah aktif. Buka halaman khusus untuk memasukkan rincian sesuai nota transaksi.</p><button id="openRealizationPage" type="button" class="primary">Buka halaman rincian nota</button>';
 }
 html+='<h3>Persetujuan final</h3>';
 html+=reqApprovals.length?'<div class="audit-list">'+reqApprovals.map(a=>'<div class="audit-item"><strong>'+esc(a.approval_stage==='treasurer'?'Bendahara 1':CHAIRMAN_NAME)+' · '+esc(a.decision==='approved'?'Disetujui':'Ditolak')+'</strong><br>'+esc(a.approval_number)+(a.esignature_code?'<br><strong>E-Signature Code: '+esc(a.esignature_code)+'</strong>':'')+'<br>'+timeLabel(a.decided_at)+'<br>'+esc(a.notes||'—')+'</div>').join('')+'</div>':empty('Belum ada keputusan persetujuan.');
 html+='<h3>Riwayat kode realisasi</h3>';
 html+=reqDis.length?'<div class="audit-list">'+reqDis.map(d=>{
  const label=d.status==='linked'?'Sudah masuk Treasury':d.status==='cancelled'?'Dibatalkan':d.is_provisional?'Aktif · menunggu nota transaksi':'Final · menunggu pencatatan Treasury';
  const amountLabel=d.status==='cancelled'?'Nominal kode dibatalkan':d.is_provisional?'Nominal sementara':'Nominal final';
  return '<div class="audit-item"><strong>'+amountLabel+': '+money(d.amount)+'</strong> · '+dateLabel(d.disbursement_date)+'<br><span class="status-tag '+(d.status==='linked'?'good':d.status==='cancelled'?'bad':'wait')+'">'+label+'</span><br><strong>Kode: '+esc(d.document_code||'—')+'</strong>'+(d.status==='linked'?'<br>ID transaksi: '+esc(d.treasury_transaction_id||'—'):'')+'<br><button type="button" data-copy-disbursement="'+esc(d.document_code||'')+'">Salin kode dokumen</button></div>';
 }).join('')+'</div>':empty('Belum ada kode realisasi.'); 
 const reqDocs=documents.filter(d=>d.request_id===req.id);
 html+='<h3>Dokumen terarsip</h3>';
 html+=reqDocs.length?'<div class="audit-list">'+reqDocs.map(d=>'<div class="audit-item"><strong>'+esc(d.document_type==='signed_pdf'?'PDF bertanda tangan':d.document_type==='generated_pdf'?'PDF pengajuan':'Dokumen pendukung')+'</strong><br>'+esc(d.file_name)+' · REV-'+String(d.revision_number).padStart(2,'0')+'<br><button type="button" data-doc-open="'+d.id+'">Buka dokumen</button></div>').join('')+'</div>':empty('Belum ada PDF yang diunggah.');
 if(isTreasurer&&['submitted','treasurer_review'].includes(req.status)){
  html+='<h3>Editor revisi Bendahara</h3><p class="muted small">Rincian revisi tetap terpisah dan dikirim kembali ke pemohon.</p><div id="revisionItems" class="item-editor"></div><div class="total-row"><span>Total revisi</span><strong id="revisionTotal">'+money(sumItems(rows))+'</strong></div><button id="addRevisionItem" type="button">＋ Tambah rincian</button>';
 }
 html+='<p class="muted small">Catatan persetujuan terakhir: '+esc(req.workflow_note||'—')+'</p>';
 if(realizationLocked&&!finalPdfReady(req)){
  html+='<p class="muted small">Rincian realisasi telah dikunci. PDF belum dapat diunduh karena jumlah rincian dan nominal final belum cocok.</p>';
 }
 $('detailContent').innerHTML=html;
 const actions=$('detailActions');actions.innerHTML='';
 if(isTreasurer&&['submitted','treasurer_review'].includes(req.status)){
  actions.innerHTML='<button class="primary" id="approveTreasurer">Setujui ke Ketua</button><button id="reviseTreasurer">Kirim revisi ke pemohon</button><button class="danger" id="rejectTreasurer">Tolak pengajuan</button>';
  rows.forEach(x=>addItemRow('revisionItems',x));
  $('addRevisionItem').onclick=()=>addItemRow('revisionItems');
  $('approveTreasurer').addEventListener('click',event=>{event.preventDefault();treasurerAction(req.id,'approve')});
  $('reviseTreasurer').onclick=()=>treasurerAction(req.id,'revise');
  $('rejectTreasurer').onclick=()=>treasurerAction(req.id,'reject');
 }else if(req.applicant_id===currentUser.id&&req.status==='applicant_revision_review'){
  actions.innerHTML='<button class="primary" id="acceptRevision">Terima revisi</button><button class="danger" id="rejectRevision">Tolak revisi</button>';
  $('acceptRevision').onclick=()=>applicantRespond(req.id,true);$('rejectRevision').onclick=()=>applicantRespond(req.id,false);
 }else if(isChairman&&req.status==='chairman_review'){
  actions.innerHTML='<button class="primary" id="approveChairman">Setujui anggaran</button><button class="danger" id="rejectChairman">Tolak pengajuan</button>';
  $('approveChairman').onclick=()=>chairmanAction(req.id,'approve');$('rejectChairman').onclick=()=>chairmanAction(req.id,'reject');
 }else if(canIssue){
  actions.innerHTML='<div class="disburse-form"><p class="muted small">Dokumen pengajuan dan e-signature tetap final. Kode baru hanya membuka tahap pencatatan nota; nominal awal '+money(req.final_amount)+' bersifat sementara dan belum dianggap sebagai realisasi.</p><label>Tanggal transaksi sesuai nota<input id="disburseDate" type="date" value="'+today()+'"></label><label>Metode pencairan<input type="text" value="'+(req.disbursement_method==='bank'?'Rekening':'Tunai')+'" readonly></label><label>Disalurkan oleh<select id="disburseCashier" required><option value="">Pilih bendahara</option><option value="Muhammad Raffi Ramadhan">Bendahara 1 — Muhammad Raffi Ramadhan</option><option value="Kinandra Radianty Maharani">Bendahara 2 — Kinandra Radianty Maharani</option></select></label><button class="primary" id="confirmDisbursement" type="button">Terbitkan kode realisasi baru</button></div>';
  $('confirmDisbursement').dataset.requestId=req.id;
 }else if(canEdit){
  actions.innerHTML='<button class="primary" id="openRealizationPageAction" type="button">Buka halaman rincian nota</button><p class="muted small">Rincian nota disunting pada halaman terpisah dan tidak mengubah dokumen pengajuan final.</p>';
  $('openRealizationPageAction').onclick=()=>openRealizationPage(req.id);
  $('openRealizationPage')?.addEventListener('click',()=>openRealizationPage(req.id));
 }else if(active?.status==='pending'&&active.realization_finalized_at){
  actions.innerHTML='<p class="muted small">Realisasi sudah difinalisasi dan dikunci. Nominal final: '+money(active.amount)+'.</p>';
 }else if(active?.status==='linked'){
  actions.innerHTML='<p class="muted small">Realisasi final telah tercatat di Treasury.</p>';
 }
 if(finalPdfReady(req)){
  actions.innerHTML+='<button class="primary" id="downloadPdf" type="button">Unduh PDF Pengajuan &amp; Realisasi</button>';
  $('downloadPdf').addEventListener('click',()=>downloadPdf(req));
 }
 $('detailContent').querySelectorAll('[data-doc-open]').forEach(b=>b.onclick=()=>{const d=documents.find(x=>x.id===b.dataset.docOpen);if(d)openDocument(d)});
 $('detailContent').querySelectorAll('[data-copy-disbursement]').forEach(b=>b.onclick=async()=>{
  const code=b.dataset.copyDisbursement||'';if(!code)return;
  try{await navigator.clipboard.writeText(code);b.textContent='Kode berhasil disalin';status('globalStatus','Kode dokumen '+code+' berhasil disalin.')}
  catch(e){status('globalStatus','Clipboard tidak tersedia. Salin kode secara manual: '+code);}
 });
 const detailPanel=$('detailPanel');if(detailPanel){detailPanel.hidden=false;detailPanel.scrollIntoView({behavior:'smooth',block:'start'});}
}
async function treasurerAction(id,action){
 const button=$(action==='approve'?'approveTreasurer':action==='revise'?'reviseTreasurer':'rejectTreasurer');
 if(button?.disabled)return;
 const originalLabel=button?.textContent||'Proses';
 let notes='';
 if(action==='reject'||action==='revise'){
  const answer=prompt(action==='reject'?'Alasan penolakan Bendahara:':'Catatan revisi Bendahara:','');
  if(answer===null)return;
  notes=answer.trim();
 }
 const payload={p_request_id:id,p_action:action,p_notes:notes,p_items:null};
 if(action==='revise'){
  const rows=readItems('revisionItems');
  if(!rows.length){status('globalStatus','Isi minimal satu rincian revisi terlebih dahulu.');return}
  payload.p_items=rows;
  if(sumItems(rows)<=0){status('globalStatus','Total revisi harus lebih dari nol.');return}
 }
 if(button){button.disabled=true;button.textContent='Memproses…'}
 status('globalStatus','Mengirim keputusan Bendahara ke server…');
 try{
  const {data,error}=await sb.rpc('budget_treasurer_action',payload);
  if(error)throw error;
  if(!data?.ok)throw new Error(data?.message||'Server tidak mengonfirmasi tindakan Bendahara.');
  status('globalStatus',action==='approve'?'Berhasil: pengajuan diteruskan ke Ketua Kelas.':action==='revise'?'Berhasil: revisi dikirim ke pemohon.':'Berhasil: pengajuan ditolak.');
  await loadData();openDetail(id,'treasurer');
 }catch(e){
  const message=e?.message||e?.details||e?.hint||String(e);
  status('globalStatus','Gagal memproses persetujuan Bendahara: '+message);
  alert('Persetujuan Bendahara gagal.\n\n'+message);
 }finally{
  if(button&&document.body.contains(button)){button.disabled=false;button.textContent=originalLabel}
 }
}
async function applicantRespond(id,accept){
 const notes=prompt(accept?'Catatan penerimaan revisi (opsional):':'Alasan menolak revisi:', '')||'';
 const {error}=await sb.rpc('budget_applicant_revision_response',{p_request_id:id,p_accept:accept,p_notes:notes});
 if(error){alert('Respons revisi gagal: '+error.message);return}
 await loadData();openDetail(id,'mine');
}
async function chairmanAction(id,decision){
 const button=$(decision==='approve'?'approveChairman':'rejectChairman');
 if(button?.disabled)return;
 const answer=prompt(decision==='approve'?'Catatan persetujuan Ketua (opsional):':'Alasan penolakan Ketua:', '');
 if(answer===null)return;
 const notes=answer.trim();
 const originalLabel=button?.textContent||'Proses';
 if(button){button.disabled=true;button.textContent='Memproses…'}
 status('globalStatus','Mengirim keputusan Ketua Kelas ke server…');
 try{
  const {data,error}=await sb.rpc('budget_chairman_action',{p_request_id:id,p_decision:decision,p_notes:notes});
  if(error)throw error;
  if(!data?.ok)throw new Error(data?.message||'Server tidak mengonfirmasi keputusan Ketua Kelas.');
  status('globalStatus',decision==='approve'?'Berhasil: pengajuan disetujui Ketua Kelas.':'Berhasil: pengajuan ditolak Ketua Kelas.');
  await loadData();openDetail(id,'chairman');
 }catch(e){
  const message=e?.message||e?.details||e?.hint||String(e);
  status('globalStatus','Gagal memproses keputusan Ketua Kelas: '+message);
  alert('Keputusan Ketua Kelas gagal.\n\n'+message);
 }finally{
  if(button&&document.body.contains(button)){button.disabled=false;button.textContent=originalLabel}
 }
}
async function disburse(id){
 const req=requests.find(r=>r.id===id);
 if(!req){status('globalStatus','Pengajuan tidak ditemukan. Muat ulang data lalu coba kembali.');return}
 const btn=$('confirmDisbursement');
 if(!btn||btn.disabled)return;
 const date=$('disburseDate')?.value||'';
 const cashierName=$('disburseCashier')?.value||'';
 if(!date){status('globalStatus','Pilih tanggal transaksi sesuai nota terlebih dahulu.');return}
 if(!['Muhammad Raffi Ramadhan','Kinandra Radianty Maharani'].includes(cashierName)){
  status('globalStatus','Pilih sumber kas Bendahara 1 atau Bendahara 2 terlebih dahulu.');return;
 }
 if(activeDisbursement(req)){status('globalStatus','Kode realisasi aktif sudah ada. Gunakan kode tersebut untuk memasukkan nota transaksi.');return}
 const approved=Number(req.final_amount||0);
 if(!Number.isSafeInteger(approved)||approved<=0){status('globalStatus','Anggaran final disetujui tidak valid.');return}
 const confirmation='TERBITKAN KODE REALISASI BARU\\n\\nDokumen pengajuan final dan e-signature Bendahara 1 serta Ketua Kelas tidak akan diubah.\\n\\nNominal sementara: '+money(approved)+'\\nTanggal transaksi: '+dateLabel(date)+'\\nDisalurkan oleh: '+cashierName+'\\n\\nSetelah kode terbit, rincian nota dapat dimasukkan dan diedit. Nominal final baru dihitung setelah rincian disimpan dan difinalisasi. Terbitkan kode sekarang?';
 if(!confirm(confirmation))return;
 const originalLabel=btn.textContent;
 btn.disabled=true;btn.textContent='Menerbitkan kode…';
 status('globalStatus','Menerbitkan kode realisasi baru…');
 const idemStorageKey='pda-realization-code:'+id+':'+date+':'+req.disbursement_method+':'+cashierName;
 let idempotencyKey=btn.dataset.idempotencyKey||'';
 try{idempotencyKey=idempotencyKey||sessionStorage.getItem(idemStorageKey)||''}catch(_){}
 if(!idempotencyKey)idempotencyKey=crypto.randomUUID();
 btn.dataset.idempotencyKey=idempotencyKey;
 try{sessionStorage.setItem(idemStorageKey,idempotencyKey)}catch(_){}
 try{
  const {data,error}=await sb.rpc('budget_issue_realization_code',{
   p_request_id:id,p_disbursement_date:date,
   p_disbursement_method:req.disbursement_method,
   p_cashier_name:cashierName,
   p_notes:'Kode realisasi baru; menunggu rincian nota transaksi dan finalisasi.',
   p_idempotency_key:idempotencyKey
  });
  if(error)throw error;
  if(!data?.ok||!data?.document_code)throw new Error(data?.message||'Server tidak mengembalikan kode realisasi.');
  try{sessionStorage.removeItem(idemStorageKey)}catch(_){}
  status('globalStatus','Kode realisasi baru berhasil diterbitkan: '+data.document_code+'. Nominal '+money(data.amount)+' masih sementara; rincian nota dapat dimasukkan sekarang.');
  await loadData();
  openRealizationPage(id);
 }catch(e){
  const message=e?.message||e?.details||e?.hint||String(e);
  status('globalStatus','Penerbitan kode realisasi gagal: '+message);
  console.error('PDA new realization code issuance failed',e);
  alert('Penerbitan kode realisasi gagal.\\n\\n'+message);
 }finally{
  if(document.body.contains(btn)){btn.disabled=false;btn.textContent=originalLabel}
 }
}
function openRealizationPage(requestId){
 const req=requests.find(r=>r.id===requestId);
 if(!req){status('globalStatus','Pengajuan tidak ditemukan.');return}
 const active=activeDisbursement(req);
 if(!isTreasurer||!active||active.status!=='pending'||active.is_provisional!==true||active.realization_finalized_at){
  status('globalStatus','Halaman nota hanya tersedia untuk kode realisasi aktif yang belum difinalisasi.');
  return;
 }
 const saved=realizationItems.filter(x=>x.request_id===requestId).sort((a,b)=>a.line_no-b.line_no);
 $('realizationPageTitle').textContent='Rincian nota transaksi';
 $('realizationPageNumber').textContent=req.document_number+' · '+active.document_code;
 $('realizationPageContent').innerHTML=
  '<div class="detail-grid">'+
  detailCell('Nama kegiatan',esc(req.project_name))+
  detailCell('Penanggung jawab',esc(req.person_in_charge))+
  detailCell('Anggaran final disetujui',money(req.final_amount))+
  detailCell('Kode realisasi',esc(active.document_code))+
  detailCell('Disalurkan oleh',esc(active.cashier_name||'—'))+
  detailCell('Tanggal transaksi',dateLabel(active.disbursement_date))+
  '</div><h3>Masukkan rincian sesuai nota transaksi</h3>'+
  '<p class="muted small">Data di bawah ini akan menjadi rincian Dokumen Realisasi Anggaran. Data ini terpisah dari dokumen pengajuan yang telah disetujui dan ditandatangani. Periksa kembali nama barang, volume, satuan, dan harga berdasarkan nota asli.</p>'+
  '<div id="realizationItemsEditor" class="item-editor"></div>'+
  '<div class="total-row"><span>Total nota sementara</span><strong id="realizationTotal">'+money(sumItems(saved))+'</strong></div>'+
  '<p id="realizationComparison" class="status" aria-live="polite"></p>'+
  '<div class="detail-actions"><button id="addRealizationItem" type="button">＋ Tambah rincian nota</button></div>';
 const actions=$('realizationPageActions');
 actions.innerHTML='<button class="primary" id="saveRealizationItems" type="button">Simpan rincian nota</button>'+
  '<button class="primary" id="finalizeRealization" type="button">Hitung &amp; kunci realisasi final</button>'+
  '<p class="muted small">Simpan dulu perubahan nota. Setelah finalisasi, rincian dan nominal akan dikunci permanen dan menjadi dasar PDF realisasi.</p>';
 (saved.length?saved:[]).forEach(x=>addItemRow('realizationItemsEditor',x));
 if(!saved.length)addItemRow('realizationItemsEditor',{description:'',quantity:1,unit:'pcs',unit_price:0});
 $('addRealizationItem').onclick=()=>addItemRow('realizationItemsEditor');
 $('saveRealizationItems').onclick=()=>saveRealizationItems(requestId);
 $('finalizeRealization').onclick=()=>finalizeRealization(requestId);
 showPage('realization');
 activeRequest=req;
 const realizationPage=$('page-realization');
 if(realizationPage)realizationPage.scrollIntoView({behavior:'smooth',block:'start'});
 updateFormTotal('realizationItemsEditor');
}
async function saveRealizationItems(requestId){
 const rows=readItems('realizationItemsEditor');
 if(!rows.length){status('globalStatus','Tambahkan minimal satu rincian nota transaksi yang valid.');return}
 if(rows.length>30){status('globalStatus','Maksimal 30 rincian nota.');return}
 const total=sumItems(rows);
 if(!Number.isSafeInteger(total)||total<=0){status('globalStatus','Total rincian nota harus berupa nominal rupiah bulat lebih dari nol.');return}
 const button=$('saveRealizationItems');if(button){button.disabled=true;button.textContent='Menyimpan…'}
 try{
  const {data,error}=await sb.rpc('budget_save_realization_items',{p_request_id:requestId,p_items:rows});
  if(error)throw error;
  if(!data?.ok)throw new Error(data?.message||'Server tidak mengonfirmasi penyimpanan rincian nota.');
  status('globalStatus','Rincian nota berhasil disimpan. Total sementara: '+money(data.total)+'. Pengajuan dan e-signature final tetap tidak berubah.');
  await loadData();openRealizationPage(requestId);
 }catch(e){
  status('globalStatus','Gagal menyimpan rincian nota: '+(e?.message||String(e)));
  alert('Rincian nota gagal disimpan.\\n\\n'+(e?.message||String(e)));
 }finally{
  if(button&&document.body.contains(button)){button.disabled=false;button.textContent='Simpan rincian nota'}
 }
}
async function finalizeRealization(requestId){
 const req=requests.find(r=>r.id===requestId);
 if(!req){status('globalStatus','Pengajuan tidak ditemukan.');return}
 const editor=$('realizationItemsEditor');
 const editorRows=editor?readItems('realizationItemsEditor'):[];
 const savedRows=realizationItems.filter(x=>x.request_id===requestId).sort((a,b)=>a.line_no-b.line_no);
 const normalize=list=>list.map(x=>({description:String(x.description||'').trim(),quantity:Number(x.quantity||0),unit:String(x.unit||'').trim(),unit_price:Number(x.unit_price||0)}));
 if(editor&&JSON.stringify(normalize(editorRows))!==JSON.stringify(normalize(savedRows))){
  status('globalStatus','Simpan perubahan rincian nota terlebih dahulu sebelum finalisasi.');
  $('saveRealizationItems')?.focus();return;
 }
 if(!savedRows.length){status('globalStatus','Belum ada rincian nota transaksi yang tersimpan.');return}
 const total=sumItems(savedRows),approved=Number(req.final_amount||0),delta=total-approved;
 const comparison=delta>0?'MELEBIHI ANGGARAN FINAL sebesar '+money(delta):delta<0?'DI BAWAH ANGGARAN FINAL; sisa '+money(Math.abs(delta)):'SESUAI ANGGARAN FINAL';
 const confirmation='PENGESAHAN DOKUMEN REALISASI\\n\\nTotal nota tersimpan: '+money(total)+'\\nAnggaran final disetujui: '+money(approved)+'\\nKesimpulan: '+comparison+'\\n\\nBendahara akan mengesahkan dokumen realisasi menggunakan e-signature baru. Setelah disahkan, rincian, nominal, dan e-signature dikunci permanen. Lanjutkan?';
 if(!confirm(confirmation))return;
 const button=$('finalizeRealization');
 if(button){button.disabled=true;button.textContent='Menghitung…'}
 try{
  const {data,error}=await sb.rpc('budget_finalize_realization',{p_request_id:requestId});
  if(error)throw error;
  if(!data?.ok)throw new Error(data?.message||'Server tidak mengonfirmasi finalisasi realisasi.');
  const result=data.budget_status|| (Number(data.difference)>0?'MELEBIHI ANGGARAN FINAL':Number(data.difference)<0?'DI BAWAH ANGGARAN FINAL':'SESUAI ANGGARAN FINAL');
  status('globalStatus','Dokumen realisasi disahkan Bendahara dan dikunci: '+money(data.amount)+'. E-signature baru: '+(data.realization_esignature_code||'—')+'. '+result+'. Kelebihan: '+money(data.overage||0)+' · Sisa: '+money(data.remaining||0)+'.');
  await loadData();openDetail(requestId,'disbursement');
 }catch(e){
  status('globalStatus','Finalisasi realisasi gagal: '+(e?.message||String(e)));
  alert('Finalisasi realisasi gagal.\\n\\n'+(e?.message||String(e)));
 }finally{
  if(button&&document.body.contains(button)){button.disabled=false;button.textContent='Hitung & kunci realisasi final'}
 }
}
async function createRequest(e){
 e.preventDefault();
 const form=$('requestForm');
 const btn=form?.querySelector('[type=submit]');
 if(!form||!btn||btn.disabled)return;
 const originalLabel=btn.textContent;
 const rows=readItems('requestItems'),total=sumItems(rows);
 if(!rows.length){status('requestStatus','Tambahkan minimal satu rincian anggaran yang valid.');return}
 if(rows.length>30){status('requestStatus','Maksimal 30 rincian untuk satu pengajuan.');return}
 if(!Number.isSafeInteger(total)||total<=0){status('requestStatus','Total anggaran harus berupa nominal rupiah yang valid dan lebih dari nol.');return}
 const projectName=$('projectName').value.trim();
 const personInCharge=$('personInCharge').value.trim();
 const disbursementDate=$('disbursementDate').value;
 if(projectName.length<2||personInCharge.length<2){status('requestStatus','Nama proyek dan penanggung jawab wajib diisi minimal 2 karakter.');return}
 if(!disbursementDate){status('requestStatus','Tentukan tanggal pencairan terlebih dahulu.');return}
 const method=$('disbursementMethod').value;
 const paymentDetails=method==='bank'?{provider_type:$('accountProviderType').value,provider:$('accountProvider').value,provider_other:$('accountProviderOther')?.value.trim()||'',account_number:$('accountNumber').value.trim(),account_holder:$('accountHolder').value.trim()}:null;
 if(method==='bank'){
  if(!paymentDetails.provider_type||!paymentDetails.provider||!paymentDetails.account_number||!paymentDetails.account_holder){status('requestStatus','Lengkapi seluruh informasi rekening tujuan.');return}
  if(paymentDetails.provider==='other'&&!paymentDetails.provider_other){status('requestStatus','Nama bank/e-wallet lainnya wajib diisi.');return}
 }
 const payload={p_project_name:projectName,p_person_in_charge:personInCharge,p_requested_amount:total,p_disbursement_date:disbursementDate,p_disbursement_method:method,p_items:rows,p_payment_details:paymentDetails};
 btn.disabled=true;btn.textContent='Mengirim…';
 status('requestStatus','Mengirim pengajuan ke server. Jangan tutup halaman dulu…');
 let createdId=null;
 try{
  const {data,error}=await sb.rpc('budget_create_request',payload);
  if(error)throw error;
  if(!data||typeof data!=='string')throw new Error('Server tidak mengembalikan ID pengajuan. Periksa daftar pengajuan sebelum mencoba mengirim ulang.');
  createdId=data;
 }catch(e){
  const message=e?.message||e?.details||e?.hint||String(e);
  status('requestStatus','Pengajuan gagal dikirim: '+message);
  console.error('PDA create request failed',e);
  return;
 }finally{
  btn.disabled=false;btn.textContent=originalLabel;
 }
 form.reset();updatePaymentFields();$('requestItems').innerHTML='';addItemRow();
 status('requestStatus','Pengajuan berhasil dikirim. Memuat nomor dokumen…');
 try{
  await loadData();
  const created=requests.find(r=>r.id===createdId);
  status('requestStatus','Pengajuan berhasil dikirim. Nomor dokumen: '+(created?.document_number||'ID '+createdId));
  showPage('mine');
  if(created)openDetail(created.id,'mine');
 }catch(e){
  status('requestStatus','Pengajuan sudah berhasil dikirim (ID '+createdId+'), tetapi daftar belum berhasil diperbarui: '+(e?.message||String(e))+'. Gunakan tombol Muat Ulang untuk memperbarui daftar.');
  console.error('PDA refresh after create failed',e);
 }
}
function downloadPdf(req){
 const decisions=finalApprovalDecisionsFor(req);
 if(!finalPdfReady(req)||!decisions){status('globalStatus','PDF tersedia setelah persetujuan lengkap dan kode realisasi diterbitkan.');return}
 const pdfRealizationRows=realizationItems.filter(x=>x.request_id===req.id).sort((a,b)=>a.line_no-b.line_no);
 if(!pdfRealizationRows.length){status('globalStatus','PDF realisasi ditahan: rincian realisasi tersimpan belum tersedia. Rincian pengajuan tidak akan digunakan sebagai pengganti.');return}
 const {jsPDF}=window.jspdf||{};
 if(!jsPDF){status('globalStatus','Generator PDF belum siap. Muat ulang halaman.');return}
 const doc=new jsPDF({unit:'mm',format:'a4'});
 if(typeof doc.autoTable!=='function'){status('globalStatus','Komponen tabel PDF belum siap. Muat ulang halaman.');return}
 const allRows=items.filter(x=>x.request_id===req.id);
 const applicationRows=allRows.filter(x=>Number(x.revision_number)===Number(decisions.treasurer.revision_number)).sort((a,b)=>a.line_no-b.line_no);
 const savedRealizationRows=pdfRealizationRows;
 const realizationRows=savedRealizationRows;
 const active=activeDisbursement(req);
 const issued=active&&!active.is_provisional&&active.realization_finalized_at?[active]:[];
 const issuedTotal=issued.reduce((n,d)=>n+Number(d.amount||0),0);
 const realizationTotal=sumItems(realizationRows);
 if(issuedTotal!==realizationTotal){status('globalStatus','PDF ditahan: total rincian realisasi ('+money(realizationTotal)+') tidak sama dengan total pencairan yang tercatat di Treasury ('+money(issuedTotal)+').');return}
 const requested=applicationRows.reduce((n,x)=>n+Number(x.subtotal??Math.round(Number(x.quantity||0)*Number(x.unit_price||0))),0),finalAmount=Number(req.final_amount||0);
 const approvedFinal=finalAmount||requested;
 const overFinal=Math.max(0,issuedTotal-approvedFinal),overRequested=Math.max(0,issuedTotal-requested);
 const remaining=Math.max(0,approvedFinal-issuedTotal);
 const latestDate=issued.length?issued[issued.length-1].disbursement_date:null;
 const fmtDate=v=>v?dateLabel(v):'—';
 const method=req.disbursement_method==='bank'?'Rekening':'Tunai';
 const sourceCashiers=[...new Set(issued.map(d=>d.cashier_name).filter(Boolean))];
 const sourceCashLabel=sourceCashiers.length?sourceCashiers.join(' / '):'Belum tercatat';
 const budgetStatus=issuedTotal>approvedFinal?'MELEBIHI ANGGARAN FINAL':issuedTotal===approvedFinal?'SESUAI ANGGARAN FINAL':'DI BAWAH ANGGARAN FINAL';
 const requestComparison=issuedTotal>requested?'Melebihi pengajuan sebesar '+money(overRequested):issuedTotal===requested?'Sesuai nominal pengajuan':'Di bawah nominal pengajuan';
 const decision='DISETUJUI · BENDAHARA 1 DAN KETUA KELAS';\n  const realizationDecision='DISAHKAN · BENDAHARA';
 const headStyles={fillColor:[48,56,65],textColor:[255,255,255],fontStyle:'bold'};
 const baseStyles={fontSize:8,cellPadding:2.5,overflow:'linebreak',valign:'middle'};
 const addTitle=(title,subtitle)=>{
  doc.setFont('helvetica','bold');doc.setFontSize(15);doc.text(title,105,18,{align:'center'});
  doc.setFont('helvetica','normal');doc.setFontSize(9);doc.text('KELAS X-1',105,24,{align:'center'});
  doc.setFont('helvetica','bold');doc.setFontSize(9);doc.text('Nomor Dokumen: '+req.document_number,14,33);
  doc.setFont('helvetica','normal');doc.setFontSize(8);doc.text(subtitle,14,38);
 };
 doc.setProperties({title:'Dokumen Pengajuan dan Realisasi Anggaran '+req.document_number,subject:'Dua dokumen resmi: pengajuan anggaran dan realisasi anggaran',author:'Muhammad Raffi Ramadhan',creator:'PDA'});
 // DOKUMEN 1 — PENGAJUAN ANGGARAN
 addTitle('DOKUMEN PENGAJUAN ANGGARAN','DOKUMEN 1 DARI 2');
 const applicationIdentity=[
  ['Nama kegiatan',req.project_name],
  ['Penanggung jawab',req.person_in_charge],
  ['Tanggal pengajuan',timeLabel(req.created_at)],
  ['Tanggal pencairan',fmtDate(req.disbursement_date)],
  ['Metode pencairan',method],
  ['Nominal diajukan',money(requested)],
  ['Nominal final disetujui',money(approvedFinal)],
  ['Keputusan akhir',decision]
 ];
 doc.autoTable({startY:44,head:[['IDENTITAS DOKUMEN','KETERANGAN']],body:applicationIdentity,theme:'grid',styles:baseStyles,headStyles,columnStyles:{0:{cellWidth:58,fontStyle:'bold'},1:{cellWidth:124}}});
 let y=doc.lastAutoTable.finalY+8;
 doc.setFont('helvetica','bold');doc.setFontSize(10);doc.text('RINCIAN PENGAJUAN ANGGARAN',14,y);y+=3;
 doc.autoTable({startY:y,head:[['No.','Uraian kebutuhan','Volume','Satuan','Harga satuan','Subtotal']],body:applicationRows.map((x,i)=>[i+1,x.description,x.quantity,x.unit,money(x.unit_price),money(x.subtotal)]),theme:'grid',styles:{fontSize:7,cellPadding:2,overflow:'linebreak',valign:'middle'},headStyles,columnStyles:{0:{cellWidth:10,halign:'center'},1:{cellWidth:66},2:{cellWidth:18,halign:'right'},3:{cellWidth:18},4:{cellWidth:34,halign:'right'},5:{cellWidth:34,halign:'right'}}});
 y=doc.lastAutoTable.finalY+4;
 doc.autoTable({startY:y,body:[['TOTAL PENGAJUAN',money(requested)],['ANGGARAN FINAL DISETUJUI',money(approvedFinal)]],theme:'grid',styles:{...baseStyles,fontStyle:'bold'},columnStyles:{0:{cellWidth:90},1:{cellWidth:92,halign:'right'}}});
 y=doc.lastAutoTable.finalY+9;
 if(y>235){doc.addPage();y=22}
 doc.setFont('helvetica','bold');doc.setFontSize(10);doc.text('PENGESAHAN DIGITAL DOKUMEN PENGAJUAN',105,y,{align:'center'});y+=5;
 doc.autoTable({startY:y,head:[['BENDAHARA 1','KETUA KELAS']],body:[['E-SIGNATURE CODE\n'+decisions.treasurer.esignature_code+'\nMuhammad Raffi Ramadhan','E-SIGNATURE CODE\n'+decisions.chairman.esignature_code+'\n'+CHAIRMAN_NAME]],theme:'grid',styles:{fontSize:8,cellPadding:5,halign:'center',valign:'middle',minCellHeight:25},headStyles, columnStyles:{0:{cellWidth:91},1:{cellWidth:91}}});
 // DOKUMEN 2 — REALISASI ANGGARAN
 doc.addPage();
 addTitle('DOKUMEN REALISASI ANGGARAN','DOKUMEN 2 DARI 2 · DITERBITKAN OLEH BENDAHARA');
 const realizationIdentity=[
  ['Nama kegiatan',req.project_name],
  ['Penanggung jawab',req.person_in_charge],
  ['Tanggal pengajuan',timeLabel(req.created_at)],
  ['Tanggal pencairan',fmtDate(latestDate)],
  ['Metode pencairan',method],
  ['Nominal diajukan',money(requested)],
  ['Nominal final setelah realisasi',money(realizationTotal)],
  ['Keputusan akhir',decision],
  ['Disalurkan oleh',sourceCashLabel],
  ['Nominal realisasi sesuai rincian tersimpan',money(realizationTotal)],
  ['Status terhadap pengajuan',requestComparison],
  ['Status terhadap anggaran final',budgetStatus],
  ['Kelebihan anggaran final',money(overFinal)],
  ['Sisa anggaran final',money(remaining)]
 ];
 doc.autoTable({startY:44,head:[['IDENTITAS DOKUMEN','KETERANGAN']],body:realizationIdentity,theme:'grid',styles:baseStyles,headStyles,columnStyles:{0:{cellWidth:65,fontStyle:'bold'},1:{cellWidth:117}}});
 let ry=doc.lastAutoTable.finalY+7;
 doc.setFont('helvetica','bold');doc.setFontSize(10);doc.text('RINCIAN PEMBELIAN REALISASI',14,ry);ry+=3;
 doc.autoTable({startY:ry,head:[['No.','Uraian pembelian','Volume','Satuan','Harga satuan','Subtotal']],body:realizationRows.map((x,i)=>[i+1,x.description,x.quantity,x.unit,money(x.unit_price),money(x.subtotal)]),theme:'grid',styles:{fontSize:7,cellPadding:2,overflow:'linebreak',valign:'middle'},headStyles,columnStyles:{0:{cellWidth:10,halign:'center'},1:{cellWidth:58},2:{cellWidth:18,halign:'right'},3:{cellWidth:18},4:{cellWidth:39,halign:'right'},5:{cellWidth:39,halign:'right'}}});
 ry=doc.lastAutoTable.finalY+5;
 doc.text('RINCIAN KODE REALISASI / INVOICE',14,ry);ry+=3;
 doc.autoTable({startY:ry,head:[['No.','Tanggal','Kode invoice permanen','Disalurkan oleh','Nominal','Status Treasury']],body:issued.map((d,i)=>[i+1,fmtDate(d.disbursement_date),d.document_code||'—',d.cashier_name||'Belum tercatat',money(d.amount),d.status==='linked'?'Sudah dicatat':'Menunggu input manual Treasury']),theme:'grid',styles:{fontSize:7,cellPadding:2,overflow:'linebreak',valign:'middle'},headStyles,columnStyles:{0:{cellWidth:8,halign:'center'},1:{cellWidth:22},2:{cellWidth:48},3:{cellWidth:38},4:{cellWidth:28,halign:'right'},5:{cellWidth:38}}});
 ry=doc.lastAutoTable.finalY+5;
 doc.autoTable({startY:ry,head:[['RINGKASAN REALISASI','NOMINAL / STATUS']],body:[['Total nominal realisasi',money(realizationTotal)],['Anggaran final disetujui',money(approvedFinal)],['Nominal final setelah realisasi',money(realizationTotal)],['Kelebihan anggaran final',money(overFinal)],['Sisa anggaran final',money(remaining)],['Status',budgetStatus]],theme:'grid',styles:baseStyles,headStyles,columnStyles:{0:{cellWidth:90,fontStyle:'bold'},1:{cellWidth:92,halign:'right'}}});
 ry=doc.lastAutoTable.finalY+10;
 if(ry>235){doc.addPage();ry=22}
 doc.setFont('helvetica','bold');doc.setFontSize(10);doc.text('PENGESAHAN DIGITAL',105,ry,{align:'center'});ry+=6;
 doc.autoTable({startY:ry,head:[['BENDAHARA 1','KETUA KELAS']],body:[['E-SIGNATURE CODE\n'+decisions.treasurer.esignature_code+'\nMuhammad Raffi Ramadhan','E-SIGNATURE CODE\n'+decisions.chairman.esignature_code+'\n'+CHAIRMAN_NAME]],theme:'grid',styles:{fontSize:8,cellPadding:5,halign:'center',valign:'middle',minCellHeight:25},headStyles, columnStyles:{0:{cellWidth:91},1:{cellWidth:91}}});
 doc.save(req.document_number.replaceAll('/','-')+'-PENGAJUAN-DAN-REALISASI-REV-'+String(req.current_revision).padStart(2,'0')+'.pdf');
 status('globalStatus','PDF berisi dua dokumen (Pengajuan Anggaran dan Realisasi Anggaran) berhasil diunduh.');
}
async function openDocument(docRow){
 const {data,error}=await sb.storage.from('budget-documents').createSignedUrl(docRow.storage_path,120);
 if(error){alert('Dokumen tidak dapat dibuka: '+error.message);return}
 window.open(data.signedUrl,'_blank','noopener');
}
function renderArchive(){
 const el=$('archiveRequests');
 if(!requests.length){el.innerHTML=empty('Belum ada dokumen.');return}
 el.innerHTML=requests.map(r=>{
  const docs=documents.filter(d=>d.request_id===r.id);
  return '<article class="request-card"><div><h3>'+esc(r.project_name)+'</h3><p>'+esc(r.document_number)+'</p><div class="request-meta"><span class="status-tag">'+esc(requestStatusLabel(r))+'</span><span class="status-tag">'+docs.length+' file arsip</span></div></div><button data-archive-open="'+r.id+'">Buka arsip</button></article>';
 }).join('');
 el.querySelectorAll('[data-archive-open]').forEach(b=>b.onclick=()=>openDetail(b.dataset.archiveOpen,'archive'));
}
const originalRenderAll=renderAll;
renderAll=function(){originalRenderAll();renderArchive()};
function updatePaymentFields(){
 const bank=$('disbursementMethod').value==='bank';
 setHidden('paymentDetails',!bank);
 // Kolom rekening wajib hanya untuk metode transfer. Field yang tersembunyi
 // tetap ikut validasi HTML jika atribut required tidak dilepas.
 $('accountProviderType').required=bank;
 $('accountProvider').required=bank;
 $('accountNumber').required=bank;
 $('accountHolder').required=bank;
 if(!bank){
  $('accountProviderOther').required=false;
  setHidden('accountProviderOtherWrap',true);
  return;
 }
 const type=$('accountProviderType').value,provider=$('accountProvider').value;
 const options=type==='bank'?[['BCA','BCA'],['BNI','BNI'],['BRI','BRI'],['Bank Mandiri','Bank Mandiri'],['other','Bank Lainnya']]:[['DANA','DANA'],['GoPay','GoPay'],['ShopeePay','ShopeePay'],['OVO','OVO'],['other','Lainnya']];
 $('accountProviderLabel').textContent=type==='bank'?'Nama Bank':'Nama E-Wallet';
 $('accountProvider').innerHTML='<option value="">Pilih '+(type==='bank'?'bank':'e-wallet')+'</option>'+options.map(([v,l])=>'<option value="'+v+'">'+l+'</option>').join('');
 if(options.some(x=>x[0]===provider))$('accountProvider').value=provider;
 const isOther=$('accountProvider').value==='other';
 $('accountProviderOther').required=isOther;
 setHidden('accountProviderOtherWrap',!isOther);
 $('accountProviderOtherLabel').textContent=type==='bank'?'Ketik Nama Bank':'Ketik Nama E-Wallet';
}
function initItems(){if(!$('requestItems').children.length)addItemRow()}
loginHandler=login;
$('loginPassword').addEventListener('keydown',e=>{if(e.key==='Enter')login()});
// Submit request ditangani oleh delegated listener di awal bootstrap.
$('addRequestItem').onclick=()=>addItemRow();
$('refreshButton').onclick=()=>loadData().catch(e=>status('globalStatus','Gagal memuat data: '+e.message));
$('logoutButton').onclick=()=>logoutLocal('Kamu sudah keluar dari PDA.');
const closeDetailButton=$('closeDetail');if(closeDetailButton)closeDetailButton.onclick=()=>{setHidden('detailPanel',true);activeRequest=null};
document.querySelectorAll('.pda-nav button[data-page]').forEach(button=>{
  button.addEventListener('click',event=>{
   event.preventDefault();
   if(button.hidden)return;
   const changed=showPage(button.dataset.page);
   if(!changed)status('globalStatus','Halaman tujuan tidak ditemukan: '+button.dataset.page);
  });
 });
$('disbursementDate').min=today();
$('disbursementMethod').addEventListener('change',updatePaymentFields);
$('accountProviderType').addEventListener('change',()=>{$('accountProvider').value='';updatePaymentFields()});
$('accountProvider').addEventListener('change',updatePaymentFields);
updatePaymentFields();
const themeButton=$('themeToggle');
const applyPdaTheme=(theme)=>{
 const root=document.documentElement;
 const next=theme==='dark'?'dark':'light';
 root.setAttribute('data-theme',next);
 if(themeButton){
  themeButton.textContent=next==='dark'?'☀':'☾';
  themeButton.setAttribute('aria-label',next==='dark'?'Aktifkan Light Mode':'Aktifkan Dark Mode');
  themeButton.setAttribute('aria-pressed',next==='dark'?'true':'false');
 }
 const themeMeta=document.querySelector('meta[name="theme-color"]');
 if(themeMeta)themeMeta.setAttribute('content',next==='dark'?'#303841':'#EFE8DD');
 try{localStorage.setItem('ramaspace-theme',next)}catch(_){}
};
try{
 const saved=localStorage.getItem('ramaspace-theme');
 applyPdaTheme(saved==='light'?'light':'dark');
}catch(_){applyPdaTheme(document.documentElement.dataset.theme||'dark')}
if(themeButton){
 themeButton.addEventListener('click',event=>{
  event.preventDefault();
  const next=document.documentElement.dataset.theme==='dark'?'light':'dark';
  applyPdaTheme(next);
 });
}
initItems();
status('loginStatus','SDK autentikasi siap. Menyiapkan verifikasi Cloudflare…');
try{
 await Promise.race([
  window.ramaTurnstile?.init(),
  new Promise((_,reject)=>setTimeout(()=>reject(new Error('Waktu tunggu Cloudflare Turnstile habis.')),12000))
 ]);
}catch(e){status('turnstile-status',e.message||String(e));}
const {data:{session},error:sessionError}=await sb.auth.getSession();
if(sessionError)throw sessionError;
if(session?.user){currentUser=session.user;try{await enterApp()}catch(e){await logoutLocal('Akses PDA belum siap: '+e.message)}}
else showLogin('Layanan autentikasi siap. Silakan masuk menggunakan akun Treasury.');
sb.auth.onAuthStateChange((event,session)=>{if(event==='SIGNED_OUT'){currentUser=null;showLogin('Sesi telah berakhir. Silakan masuk kembali.')}});
})().catch(e=>{
 console.error('PDA boot error',e);
 const msg='PDA gagal diinisialisasi: '+(e?.message||String(e));
 const login=document.getElementById('loginStatus');if(login)login.textContent=msg;
 const global=document.getElementById('globalStatus');if(global)global.textContent=msg;
 const btn=document.getElementById('loginButton');if(btn){btn.disabled=true;btn.textContent='Belum siap'}
});
