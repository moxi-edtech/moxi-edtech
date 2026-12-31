// One-time QA repair, with a short-lived stage-only credential. Never pass
// that credential to Playwright or to the general outbox worker.
import { pathToFileURL } from 'node:url';
const PROJECT='hjmcxqchhqrjxdwrootk', DB='https://'+PROJECT+'.supabase.co';
const SCHOOL='4089c237-b2f8-4317-b2d5-8a9db07284af',YEAR='610d003e-3a7e-444e-a7b5-245fc8a8edad';
const R='fd7008f5-58c1-4346-a458-6cbbbf918753',RE='42905879-c61c-435f-8f10-fb1747e744fc',RT='f71ccf87-fb0e-4eed-b089-15372b38a2d3',RM='e3241ceb-d126-45d9-a527-34ad3078ca0f';
const TOPIC='auth_provision_student_registration',LOCK='qa-qr-registration-only';
const id=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const need=(v,code)=>{if(!v)throw new Error(code);};
const only=(v,code)=>{need(Array.isArray(v)&&v.length===1,code);return v[0];};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export function validateProvisionEnv(e){
 need(e.GITHUB_REPOSITORY==='moxi-edtech/moxi-edtech'&&e.GITHUB_REF==='refs/heads/main'&&e.GITHUB_EVENT_NAME==='workflow_dispatch'&&e.KLASSE_CF_TARGET==='homologacao'&&e.CONFIRM_QR_RESUME==='true','WRONG_QA_CONTEXT');
 let c;try{c=JSON.parse(Buffer.from(e.QA_REGISTRATION_SERVICE_KEY.split('.')[1],'base64url'));}catch{throw new Error('QA_REGISTRATION_KEY_MISSING');}
 need(c.ref===PROJECT&&c.role==='service_role'&&c.exp>Date.now()/1000&&!e.SUPABASE_SERVICE_ROLE_KEY&&!e.KLASSE_QA_ACCOUNTS_JSON&&!e.KLASSE_HOMOLOGACAO_ACCESS_CLIENT_SECRET,'WRONG_QA_CREDENTIAL');
 return e.QA_REGISTRATION_SERVICE_KEY;
}
const q=(t,f)=>'/rest/v1/'+t+'?'+new URLSearchParams(f);
export function assertFixture(letter,a,m,t,o,context){
 need(['R','P'].includes(letter)&&id.test(a.id)&&id.test(m.id)&&id.test(t.id)&&id.test(o.id),'FIXTURE_IDS');
 need(a.escola_id===SCHOOL&&a.nome==='[QA QR] Aluno '+letter&&a.email==='qa.alfa.pauta-qr.'+letter.toLowerCase()+'@classe.invalid'&&a.profile_id===null&&a.usuario_auth_id===null&&a.acesso_liberado===false&&!a.acesso_bloqueado&&a.deleted_at===null,'FIXTURE_PUPIL');
 need(m.aluno_id===a.id&&m.escola_id===SCHOOL&&m.session_id===YEAR&&m.turma_id===t.id&&m.ativo===true&&m.status==='ativo','FIXTURE_ENROLMENT');
 need(t.escola_id===SCHOOL&&t.session_id===YEAR&&t.nome==='[QA QR] 11ª Classe — Turma '+letter&&t.letra===letter&&t.status_validacao==='ativo'&&t.status_fecho==='ABERTO','FIXTURE_CLASS');
 need(o.escola_id===SCHOOL&&o.event_type===TOPIC&&o.payload?.aluno_id===a.id&&Object.keys(o.payload).length===1&&o.dedupe_key==='student-registration:'+a.id&&o.idempotency_key===o.dedupe_key&&o.tenant_scope==='k12'&&o.status==='pending'&&o.attempts===0&&o.max_attempts>0&&o.locked_at===null&&o.locked_by===null&&o.processed_at===null,'FIXTURE_EVENT');
 need(context.aluno_id===a.id&&context.escola_id===SCHOOL&&context.nome===a.nome&&context.email===a.email&&context.user_id===null&&context.bound===false,'FIXTURE_AUTH_CONTEXT');
 if(letter==='R')need(a.id===R&&m.id===RM&&t.id===RT&&o.id===RE,'R_RESUME_IDENTITY');
 else need(a.id!==R&&m.id!==RM&&t.id!==RT&&o.id!==RE,'P_DISTINCT');
}
async function main(){
 const secret=validateProvisionEnv(process.env);
 async function req(method,route,body){
  const url=new URL(route,DB);need(url.origin===DB&&!url.hash,'NETWORK_SCOPE');
  const r=await fetch(url,{method,redirect:'error',headers:{apikey:secret,Authorization:'Bearer '+secret,'Content-Type':'application/json',Prefer:'return=representation'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(25000)});
  need(r.ok,'HTTP_'+r.status+'_'+url.pathname.split('/').at(-1).replace(id,'ID'));return r.json();
 }
 const read=(table,filters)=>req('GET',q(table,{...filters,escola_id:'eq.'+SCHOOL}));
 const rpc=(name,args)=>req('POST','/rest/v1/rpc/'+name,args);
 const fixtures=[];
 // Validate both before creating any Auth user. No class or student DML.
 for(const letter of ['R','P']){
  const a=only(await read('alunos',{select:'id,escola_id,nome,email,profile_id,usuario_auth_id,acesso_liberado,acesso_bloqueado,deleted_at',email:'eq.qa.alfa.pauta-qr.'+letter.toLowerCase()+'@classe.invalid'}),'PUPIL_ONE');
  const m=only(await read('matriculas',{select:'id,escola_id,aluno_id,turma_id,session_id,ativo,status',aluno_id:'eq.'+a.id,ativo:'eq.true'}),'ENROLMENT_ONE');
  const t=only(await read('turmas',{select:'id,escola_id,session_id,nome,letra,status_validacao,status_fecho',id:'eq.'+m.turma_id}),'CLASS_ONE');
  const o=only(await read('outbox_events',{select:'id,escola_id,event_type,payload,dedupe_key,idempotency_key,tenant_scope,status,attempts,max_attempts,locked_at,locked_by,processed_at',event_type:'eq.'+TOPIC,'payload->>aluno_id':'eq.'+a.id}),'REGISTRATION_EVENT_ONE');
  const ctx=await rpc('student_integrity_auth_context',{p_event_id:o.id});assertFixture(letter,a,m,t,o,ctx);
  for(const [table,filter] of [['notas',{matricula_id:'eq.'+m.id}],['pautas_oficiais',{turma_id:'eq.'+t.id}],['balcao_academic_operacoes',{matricula_id:'eq.'+m.id}],['outbox_notificacoes',{aluno_id:'eq.'+a.id}]])need((await read(table,{select:'id',...filter,limit:'1'})).length===0,'NONPRISTINE_'+table);
  fixtures.push({a,m,t,o,ctx});
 }
 need(new Set(fixtures.map(f=>f.a.id)).size===2,'DUPLICATE_FIXTURES');
 for(const f of fixtures){
  const {a,o,ctx}=f;
  const filter={id:'eq.'+o.id,escola_id:'eq.'+SCHOOL,event_type:'eq.'+TOPIC,'payload->>aluno_id':'eq.'+a.id};
  // Match the normal worker's claim/finish transition, but with an exact event
  // lease instead of claim_outbox_events(topic), which can claim other pupils.
  const claimed=only(await req('PATCH',q('outbox_events',{...filter,status:'eq.pending',attempts:'eq.0',locked_at:'is.null',locked_by:'is.null',processed_at:'is.null'}),{status:'processing',attempts:1,locked_at:new Date().toISOString(),locked_by:LOCK}),'EXACT_CLAIM_FAILED');
  need(claimed.id===o.id&&claimed.escola_id===SCHOOL&&claimed.locked_by===LOCK,'CLAIM_READBACK');
  const before=await rpc('student_integrity_auth_context',{p_event_id:o.id});need(same(before,ctx),'AUTH_CONTEXT_CHANGED');
  const created=await req('POST','/auth/v1/admin/users',{email:ctx.email,email_confirm:true,user_metadata:{nome:ctx.nome},app_metadata:{student_integrity_event_id:o.id,student_integrity_aluno_id:a.id}});
  const current=await rpc('student_integrity_auth_context',{p_event_id:o.id});need(id.test(current.user_id)&&current.user_id===(created.user??created).id&&current.aluno_id===a.id&&current.escola_id===SCHOOL&&current.bound===false,'AUTH_MARKER_NOT_VISIBLE');
  const bound=await rpc('student_integrity_auth_bind',{p_event_id:o.id,p_user_id:current.user_id});need(bound.ok===true,'AUTH_BIND_FAILED');
  await req('PUT','/auth/v1/admin/users/'+current.user_id,{app_metadata:{student_integrity_event_id:o.id,student_integrity_aluno_id:a.id,role:'aluno',escola_id:SCHOOL}});
  const verified=await rpc('student_integrity_auth_context',{p_event_id:o.id});need(verified.bound===true&&verified.user_id===current.user_id,'AUTH_BIND_READBACK');
  const member=only(await read('escola_users',{select:'user_id,papel,tenant_type',user_id:'eq.'+current.user_id}),'STUDENT_MEMBER_ONE');need(member.papel==='aluno'&&member.tenant_type==='k12','STUDENT_MEMBER_ROLE');
  const now=new Date().toISOString();
  const done=only(await req('PATCH',q('outbox_events',{...filter,status:'eq.processing',attempts:'eq.1',locked_by:'eq.'+LOCK}),{status:'sent',processed_at:now,next_attempt_at:now,locked_at:null,locked_by:null,last_error:null}),'EXACT_FINISH_FAILED');need(done.status==='sent'&&done.id===o.id,'FINISH_READBACK');
  console.log('QA_PHASE SYNTHETIC_REGISTRATION_BOUND');
 }
 console.log('QA_PASS EXACT_TWO_REGISTRATIONS_ONLY');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(e=>{console.error('QA_STOP '+(/^[A-Z0-9_/-]+$/.test(e.message)?e.message:'UNEXPECTED_REGISTRATION_FAILURE'));process.exitCode=1;});
