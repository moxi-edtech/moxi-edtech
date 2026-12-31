// One-time trusted-main resumption of the two already registered QR fixtures.
// No new registration, privileged DB key, outbox, arbitrary path or credential artifact.
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { APP, AUTH, DB, SCHOOLS, validateContext, requestDecision, safeHeaders, landingMatches } from './homologacao_qa.mjs';
import { MATRIX_FIXTURES, SCENARIOS } from './homologacao_joint_write.mjs';
export const TRANSPORT=Object.freeze({pr:'999',head:'a1c417cfdf75711906fa3cc035923211b53d5032'});
export const DEPLOYED=Object.freeze({head:'599f61520f19fb4e0b15744804e7dec301560d69',app:'a8d17e52-207c-464b-8ddd-711334e1802d',auth:'44fe61a1-0aaf-458d-81a8-6bbbb2bda999',preTransportApp:'762a9e48-4d8e-4742-ac46-878f3cec5805'});
export const PRIOR_TRANSPORT_VERSIONS=Object.freeze(['dd5ef00e-ee8d-4306-95cd-6ca401c4933c','a57ac427-e6e5-4c88-86a6-ccbb7a55d91b','fd86e489-1332-4f92-8118-368eae0c26aa','68fcf6bc-fac4-4594-ba89-41c03c6cd305']);
const SCHOOL=SCHOOLS.alfa.school_id, YEAR=SCENARIOS.alfa.year, TERM='a0f42ccc-d22a-47c6-b2ef-d639ddea1867', COURSE=SCENARIOS.alfa.anchor.course, GRADE=SCENARIOS.alfa.anchor.grade;
const STAFF={admin_escola:SCENARIOS.alfa.admin,secretaria:'ec39e800-a3e8-4b1c-8a87-03e3ef6277fa'};
const RESET='/api/secretaria/alunos/gerir-acesso', BALCAO='/api/secretaria/balcao/raa/operacoes', CALENDAR='/api/escola/'+SCHOOL+'/admin/calendario/ajustes', NOTES='/api/secretaria/notas';
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const isId=x=>typeof x==='string'&&uuid.test(x);
class Stop extends Error {constructor(code){super(code);this.code=code;}}
const need=(v,c)=>{if(!v)throw new Stop(c);};
const exact=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const only=(rows,c)=>{need(Array.isArray(rows)&&rows.length===1,c);return rows[0];};
const jwt=s=>{try{return JSON.parse(Buffer.from(s.split('.')[1],'base64url'));}catch{throw new Stop('INVALID_STAGE_TOKEN');}};
export const SPECS=Object.freeze(['R','P'].map(letter=>Object.freeze({letter,name:'[QA QR] 11ª Classe — Turma '+letter,pupil:'[QA QR] Aluno '+letter,email:'qa.alfa.pauta-qr.'+letter.toLowerCase()+'@classe.invalid'})));
export function validate(e){
 const base=validateContext(e);
 need(e.GITHUB_RUN_ATTEMPT==='1','RESUME_RETRY_FORBIDDEN');
 need(e.CONFIRM_QR==='true'&&e.CONFIRM_QR_REISSUE==='true'&&e.CONFIRM_TRANSPORT_PARITY==='true'&&e.CONFIRM_AUDIT_SQL_QA==='true'&&e.ALLOW_TEMPORARY_QA_DEADLINE==='true'&&e.QA_QR_PHASE==='resume'&&e.BASE_QR_HEAD===DEPLOYED.head&&e.STAGE_PR===TRANSPORT.pr&&e.STAGE_HEAD===TRANSPORT.head&&isId(e.STAGE_ACTIVE_APP_VERSION)&&isId(e.STAGE_ACTIVE_AUTH_VERSION)&&e.STAGE_ACTIVE_APP_VERSION!==e.STAGE_ACTIVE_AUTH_VERSION&&e.STAGE_APP_VERSION!==e.STAGE_AUTH_VERSION&&e.STAGE_APP_VERSION!==DEPLOYED.app&&e.STAGE_AUTH_VERSION!==DEPLOYED.auth&&e.STAGE_ACTIVE_APP_VERSION!==e.STAGE_AUTH_VERSION&&e.STAGE_ACTIVE_AUTH_VERSION!==e.STAGE_APP_VERSION&&![DEPLOYED.app,DEPLOYED.preTransportApp].includes(e.STAGE_ACTIVE_APP_VERSION)&&e.STAGE_ACTIVE_AUTH_VERSION!==DEPLOYED.auth,'WRONG_QR_CANDIDATE');
 need([e.STAGE_APP_VERSION,e.STAGE_AUTH_VERSION,e.STAGE_ACTIVE_APP_VERSION,e.STAGE_ACTIVE_AUTH_VERSION].every(v=>isId(v)&&!PRIOR_TRANSPORT_VERSIONS.includes(v)),'PREVIOUS_TRANSPORT_VERSION');
 need(!e.KLASSE_HOMOLOGACAO_CF_API_TOKEN&&!e.QA_REGISTRATION_SERVICE_KEY&&!e.KLASSE_QA_REGISTRATION_SERVICE_KEY&&!e.SUPABASE_SERVICE_ROLE_KEY&&!e.AUTH_ADMIN_JOB_TOKEN&&!e.CRON_SECRET&&!e.KLASSE_QA_AUTH_RESOLVER_TOKEN&&!e.KLASSE_QA_AUTH_RESOLVER&&!e.DEBUG&&!e.PWDEBUG,'PRIVILEGED_OR_DEBUG_CONTEXT');
 const c=jwt(e.QA_PUBLIC_SUPABASE_KEY);need(c.role==='anon'&&c.ref==='hjmcxqchhqrjxdwrootk'&&c.exp>Date.now()/1000,'STAGE_ANON_REQUIRED');return {base,key:e.QA_PUBLIC_SUPABASE_KEY};
}
const query=(route,q)=>route+'?'+new URLSearchParams(q);
export function qrURL(raw,partial){const u=new URL(raw);need(u.origin===APP&&!u.username&&!u.password&&!u.hash&&u.searchParams.size===1&&/^[a-f0-9]{64}$/.test(u.searchParams.get('v')??''),'QR_ORIGIN_OR_PROOF');const p=u.pathname.split('/');need(p.length===4&&p[1]==='documentos'&&p[2]==='pauta'&&p[3].startsWith(partial?'p-':'o-')&&isId(p[3].slice(2)),'QR_PATH');return u;}
export function downloadURL(raw,f){const u=new URL(raw,APP);need(u.origin===APP&&u.pathname==='/api/escola/documentos/download'&&!u.hash&&u.searchParams.size===2&&u.searchParams.get('bucket')==='pautas_oficiais_fechadas','DOWNLOAD_SCOPE');const p=u.searchParams.get('path')?.split('/');need(p?.length===6&&p[0]===SCHOOL&&p[1]===f.turma&&p[2]===TERM&&p[3]==='balcao'&&isId(p[4])&&p[5].endsWith('.pdf')&&isId(p[5].slice(0,-4)),'DOWNLOAD_PATH');return u;}
export function matchesOfferSet(rows){return rows.length===11&&new Set(rows.map(x=>x.avaliacao_disciplina_id)).size===11&&rows.every(x=>isId(x.id)&&isId(x.avaliacao_disciplina_id)&&MATRIX_FIXTURES[GRADE].ids.includes(x.curso_matriz_id))&&new Set(rows.map(x=>x.curso_matriz_id)).size===11;}
const success=(body,status,code)=>{need(status>=200&&status<300&&body?.ok===true,code+'_HTTP_'+status);return body;};
export const RESUME=Object.freeze({
 R:Object.freeze({turma:'f71ccf87-fb0e-4eed-b089-15372b38a2d3',pupil:'fd7008f5-58c1-4346-a458-6cbbbf918753',matricula:'e3241ceb-d126-45d9-a527-34ad3078ca0f',userId:'0c7f2ea5-32ab-4e7b-a55e-848f3d35bd3e',process:'000020',login:'KHA000020'}),
 P:Object.freeze({turma:'8cf19646-1649-43a3-a7ec-4e3c316d945f',pupil:'3ea4ffe1-0e6d-4e9c-8ff1-8ceeb3c63535',matricula:'57cfccd7-1136-4cc3-859b-af74dd70a61e',userId:'a125f82d-239f-4304-856b-512ed93329b2',process:'000021',login:'KHA000021'})
});
export function validateResume(f){
 const pin=RESUME[f?.spec?.letter];
 need(SPECS.includes(f?.spec)&&pin&&Object.keys(pin).every(k=>f[k]===pin[k]),'RESUME_FIXTURE_SCOPE');
 return pin;
}
export function resetBody(f){validateResume(f);return {escolaId:SCHOOL,alunoIds:[f.pupil],action:'reset-senha'};}
export function verifyResetResult(reset,f){
 const pin=validateResume(f);const row=only(reset.resultados,'REISSUE_ONE');
 need(row.id===pin.pupil&&row.status==='success'&&row.data?.login===pin.login&&typeof row.data.senha==='string'&&row.data.senha.length>0&&row.data.senha.length<=128,'REISSUE_IDENTITY');
 return {email:pin.login,password:row.data.senha};
}
const READS=new Set(['profiles','escola_users','anos_letivos','periodos_letivos','turmas','alunos','matriculas','turma_disciplinas','mensalidades','notas','avaliacoes','pautas_oficiais','excecoes_pauta']);
class Reader {
 constructor(key){this.key=key;this.token=null;}
 async req(method,relative,body,count=false){const u=new URL(relative,DB);need(u.origin===DB&&!u.hash&&(method==='GET'&&(u.pathname==='/auth/v1/user'||u.pathname.startsWith('/rest/v1/')&&READS.has(u.pathname.split('/').at(-1)))||method==='POST'&&['/auth/v1/token?grant_type=password','/auth/v1/logout?scope=local'].includes(relative)),'DB_READ_SCOPE');
  const r=await fetch(u,{method,redirect:'error',headers:{apikey:this.key,Authorization:'Bearer '+(this.token??this.key),'Content-Type':'application/json',...(count?{Prefer:'count=exact'}:{})},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(30000)});need(r.ok,'DB_HTTP_'+r.status);if(relative.startsWith('/auth/v1/logout'))return null;const x=await r.json();if(count)need(Array.isArray(x)&&Number(r.headers.get('content-range')?.match(/\/(\d+)$/)?.[1])===x.length&&x.length<200,'DB_PARTIAL');return x;
 }
 async login(account,role="admin_escola"){const actor=STAFF[role];need(isId(actor),"STAFF_ROLE");const x=await this.req('POST','/auth/v1/token?grant_type=password',{email:account.email,password:account.password});this.token=x.access_token;const c=jwt(this.token);need(c.iss===DB+'/auth/v1'&&c.sub===actor&&c.role==='authenticated'&&isId(c.session_id),'ADMIN_SESSION_SCOPE');const u=await this.req('GET','/auth/v1/user');need(u.id===actor&&u.email===account.email,'ADMIN_IDENTITY');const m=only(await this.read('escola_users','user_id,papel,tenant_type',{user_id:'eq.'+u.id}),'ADMIN_MEMBERSHIP');need(m.papel===role&&m.tenant_type==='k12','ADMIN_ROLE');}
 read(table,select,filters={}){need(READS.has(table)&&!Object.hasOwn(filters,'escola_id'),'DB_TABLE');return this.req('GET',query('/rest/v1/'+table,{select,...filters,escola_id:'eq.'+SCHOOL,limit:'200'}),undefined,true);}
 async close(){if(this.token)try{await this.req('POST','/auth/v1/logout?scope=local');}finally{this.token=null;}}
}
// Browser routing stays sealed. Mutations use fixed signed API requests below,
// not the page network. No navigation to a URL read from data except validated QR.
async function newSession(browser,access){const ctx=await browser.newContext({serviceWorkers:'block',acceptDownloads:false});await ctx.route('**/*',async route=>{const r=route.request(),d=requestDecision(r.url(),r.method());return d==='deny'?route.abort('blockedbyclient'):route.continue({headers:safeHeaders(r.headers(),d,access)});});await ctx.routeWebSocket('**/*',ws=>ws.close());return {ctx,page:await ctx.newPage(),access};}
// Translate only known visible product messages to fixed codes; never print
// arbitrary page text, credentials, redirect proofs or Playwright errors.
export function loginBannerCode(message){
 const value=typeof message==='string'?message.trim():'';
 if(value.startsWith('Credenciais inválidas.'))return 'INVALID_CREDENTIALS';
 if(value.startsWith('Muitas tentativas.'))return 'RATE_LIMITED';
 if(value.startsWith('E-mail não confirmado.'))return 'EMAIL_UNCONFIRMED';
 if(value.startsWith('Serviço de autenticação temporariamente indisponível.'))return 'AUTH_UNAVAILABLE';
 if(value.startsWith('Configuração de autenticação inválida'))return 'AUTH_CONFIG_INVALID';
 return 'OTHER_VISIBLE_ERROR';
}
export function loginLocation(raw){
 try{const u=new URL(raw);if(u.origin===AUTH)return u.pathname==='/login'?'AUTH_LOGIN':'AUTH_OTHER';if(u.origin===APP)return u.pathname==='/reset-password'?'APP_ROTATION':'APP_OTHER';}catch{}
 return 'OTHER';
}
async function login(s,account,role,school,target='/redirect',allowRotation=false,label='STAFF'){
 const fail=code=>'LOGIN_'+label+'_'+code;
 try{
  const response=await s.page.goto(AUTH+'/login?redirect='+encodeURIComponent(APP+target),{waitUntil:'domcontentloaded',timeout:60000});need(response?.status()===200,fail('NAV'));
  await s.page.locator('input[name="identifier"]').fill(account.email);await s.page.locator('input[name="password"]').fill(account.password);
  const banner=s.page.locator('form p.text-red-700');
  const arrived=s.page.waitForURL(raw=>{const u=new URL(raw);return u.origin===APP&&(target!=='/redirect'?u.pathname+u.search===target:(allowRotation&&u.pathname==='/reset-password'||landingMatches(u.href,school,role)));},{waitUntil:'commit',timeout:90000});
  const rejected=banner.waitFor({state:'visible',timeout:90000}).then(async()=>{throw new Stop(fail(loginBannerCode(await banner.innerText())));});
  await Promise.all([Promise.race([arrived,rejected]),s.page.getByRole('button',{name:'Entrar no portal',exact:true}).click()]);
 }catch(e){
  if(e instanceof Stop)throw e;
  // If the page remained on an error state, distinguish it from navigation.
  try{const b=s.page.locator('form p.text-red-700');if(await b.isVisible())throw new Stop(fail(loginBannerCode(await b.innerText({timeout:1000}))));}catch(visible){if(visible instanceof Stop)throw visible;}
  throw new Stop(fail('TIMEOUT_OR_NAV_'+loginLocation(s.page.url())));
 }
}
// Read only the exact synthetic browser session, in memory, then have the
// stage Auth API independently attest its identity before password rotation.
export function browserAccessToken(cookies,f){
 const pin=validateResume(f),name='sb-hjmcxqchhqrjxdwrootk-auth-token';
 const entries=cookies.filter(c=>c.name===name||c.name.startsWith(name+'.'));
 need(entries.length>0&&entries.length<=10,'PUPIL_SESSION_COOKIE_MISSING');
 let value;
 if(entries.length===1&&entries[0].name===name)value=entries[0].value;
 else{
  need(entries.every(c=>/^\.\d+$/.test(c.name.slice(name.length))),'PUPIL_SESSION_COOKIE_CHUNKS');
  const sorted=entries.slice().sort((a,b)=>Number(a.name.slice(name.length+1))-Number(b.name.slice(name.length+1)));
  need(sorted.every((c,i)=>c.name===name+'.'+i),'PUPIL_SESSION_COOKIE_CHUNKS');
  value=sorted.map(c=>c.value).join('');
 }
 let session;
 try{const v=decodeURIComponent(value);need(v.startsWith('base64-')&&v.length<40000,'PUPIL_SESSION_COOKIE_FORMAT');session=JSON.parse(Buffer.from(v.slice(7),'base64url').toString());}catch(e){throw new Stop('PUPIL_SESSION_COOKIE_FORMAT');}
 const t=session?.access_token,c=jwt(t);
 need(typeof t==='string'&&c.iss===DB+'/auth/v1'&&c.role==='authenticated'&&c.sub===pin.userId&&isId(c.session_id)&&c.exp>Date.now()/1000,'PUPIL_SESSION_SCOPE');
 return t;
}
export function assertPupilIdentity(user,f,rotation){
 const pin=validateResume(f);
 need(user?.id===pin.userId&&user.email===f.spec.email&&user.email_confirmed_at&&user.app_metadata?.role==='aluno'&&user.app_metadata?.escola_id===SCHOOL&&typeof user.user_metadata?.must_change_password==='boolean'&&user.user_metadata.must_change_password===rotation,'PUPIL_AUTH_IDENTITY_OR_ROTATION');
}
async function verifyBrowserIdentity(s,key,f,rotation){
 const reader=new Reader(key);
 try{reader.token=browserAccessToken(await s.ctx.cookies([APP]),f);const u=await reader.req('GET','/auth/v1/user');assertPupilIdentity(u,f,rotation);}
 finally{reader.token=null;}
}
async function api(s,method,route,body,key){const u=new URL(route,APP);need(u.origin===APP&&!u.hash&&!u.username&&!u.password,'API_ORIGIN');need(method==='POST'&&[BALCAO,CALENDAR,NOTES,RESET,'/api/auth/password-rotation'].includes(u.pathname)||method==='GET'&&(/^\/api\/secretaria\/turmas\/[a-f0-9-]{36}\/pauta-geral\/oficial$/.test(u.pathname)||/^\/api\/public\/documentos\/pauta\/[op]-[a-f0-9-]{36}$/.test(u.pathname)),'APP_ROUTE_SCOPE');if(u.pathname===RESET)need(method==='POST'&&SPECS.some(spec=>exact(body,resetBody({...RESUME[spec.letter],spec}))),'RESET_BODY_SCOPE');const r=await s.ctx.request.fetch(u.href,{method,headers:{...s.access,...(key?{'Idempotency-Key':key}:{}),...(method!=='GET'?{Origin:APP}:{})},data:body,maxRedirects:0,timeout:90000,failOnStatusCode:false});try{return {status:r.status(),body:await r.json().catch(()=>null)};}finally{await r.dispose();}}
const call=async(s,m,r,b,k,code)=>{const x=await api(s,m,r,b,k);return success(x.body,x.status,code);};
async function close(s){if(s)try{const r=await s.ctx.request.get(AUTH+'/logout',{headers:s.access,maxRedirects:0,timeout:15000,failOnStatusCode:false});await r.dispose();}finally{await s.ctx.close();}}
// Known staff scope established independently by signed DB read and exact login.
function stableClass(x,s){return isId(x.id)&&x.nome===s.name&&x.letra===s.letter&&x.curso_id===COURSE&&x.classe_id===GRADE&&x.session_id===YEAR&&x.status_validacao==='ativo'&&x.status_fecho==='ABERTO';}
async function inspectFixture(reader,s){
 const pin=RESUME[s.letter];need(SPECS.includes(s)&&pin,'FIXTURE_SCOPE');
 const classes=await reader.read('turmas','id,nome,letra,curso_id,classe_id,session_id,status_validacao,status_fecho',{session_id:'eq.'+YEAR,classe_id:'eq.'+GRADE,letra:'eq.'+s.letter,turno:'eq.M'});
 const fields='id,nome,email,numero_processo,profile_id,usuario_auth_id,acesso_liberado,acesso_bloqueado,status,deleted_at';
 const byName=await reader.read('alunos',fields,{nome:'eq.'+s.pupil});const byEmail=await reader.read('alunos',fields,{email:'eq.'+s.email});need(exact(byName,byEmail),'PUPIL_NAME_EMAIL_COLLISION');
 const klass=only(classes,'FIXTURE_CLASS_SCOPE'),pupil=only(byName,'FIXTURE_PUPIL_SCOPE');
 need(stableClass(klass,s)&&klass.id===pin.turma&&pupil.nome===s.pupil&&pupil.email===s.email&&pupil.id===pin.pupil&&pupil.numero_processo===pin.process&&pupil.acesso_liberado===true&&pupil.acesso_bloqueado===false&&pupil.status==='ativo'&&pupil.deleted_at===null,'FIXTURE_ALREADY_REGISTERED');
 need(pupil.profile_id===pin.userId&&pupil.usuario_auth_id===pin.userId,'FIXTURE_AUTH_STATE');
 const m=only(await reader.read('matriculas','id,aluno_id,turma_id,session_id,ativo,status',{turma_id:'eq.'+klass.id}),'ENROLL_READBACK');
 need(m.id===pin.matricula&&m.aluno_id===pupil.id&&m.turma_id===klass.id&&m.session_id===YEAR&&m.ativo===true&&m.status==='ativo','ENROLL_SCOPE');
 const f={spec:s,turma:klass.id,pupil:pupil.id,matricula:m.id,userId:pupil.profile_id,process:pupil.numero_processo,login:pin.login};
 validateResume(f);
 const p=only(await reader.read('profiles','user_id,numero_processo_login,email_auth,role,escola_id,current_escola_id,global_role,deleted_at',{user_id:'eq.'+pin.userId}),'PUPIL_PROFILE');
 const member=only(await reader.read('escola_users','user_id,papel,tenant_type,escola_id',{user_id:'eq.'+pin.userId}),'PUPIL_MEMBERSHIP');
 need(p.user_id===pin.userId&&p.numero_processo_login===pin.login&&p.email_auth===s.email&&p.role==='aluno'&&p.escola_id===SCHOOL&&p.current_escola_id===SCHOOL&&p.global_role===null&&p.deleted_at===null&&member.user_id===pin.userId&&member.papel==='aluno'&&member.tenant_type==='k12'&&member.escola_id===SCHOOL,'PUPIL_PROFILE_OR_MEMBERSHIP');
 const fees=await reader.read('mensalidades','id,valor,status,valor_pago_total',{matricula_id:'eq.'+m.id});need(fees.length===11&&fees.every(x=>['pendente','atrasado'].includes(x.status)&&Number(x.valor)===25000&&Number(x.valor_pago_total)===0),'NATURAL_DEBT_PROOF');
 f.offers=(await reader.read('turma_disciplinas','id,curso_matriz_id,avaliacao_disciplina_id',{turma_id:'eq.'+f.turma})).sort((a,b)=>a.id.localeCompare(b.id));need(matchesOfferSet(f.offers),'OFFER_SET');
 f.fees=fees.slice().sort((a,b)=>a.id.localeCompare(b.id));
 need((await reader.read('notas','id',{matricula_id:'eq.'+f.matricula})).length===0,'FIXTURE_NOTES_EXIST_NO_REPLAY');
 need((await reader.read('pautas_oficiais','id',{turma_id:'eq.'+f.turma})).length===0,'FIXTURE_DOCUMENTS_EXIST_NO_REPLAY');
 return f;
}
async function reissue(reader,secretaria,f){
 const fresh=await inspectFixture(reader,f.spec);
 need(exact(fresh,f),'FIXTURE_CHANGED_BEFORE_RESET');
 const reset=await call(secretaria,'POST',RESET,resetBody(f),null,'REISSUE_'+f.spec.letter);
 const account=verifyResetResult(reset,f);
 const after=await inspectFixture(reader,f.spec);
 need(exact(after,f),'FIXTURE_CHANGED_AFTER_RESET');
 console.log('QA_PHASE EXACT_SYNTHETIC_REISSUE_'+f.spec.letter+'_NO_ACADEMIC_CHANGE');
 return {...f,account};
}
// A scoped Balcão reopening would be rejected by the installed trigger
// (self-approval + professor-only). Only the separately approved QA Alfa
// T1 deadline may be changed; we never remove guardrails or change rollout.
const termRead=(reader)=>reader.read('periodos_letivos','id,ano_letivo_id,offering_id,tipo,numero,data_inicio,data_fim,peso,trava_notas_em,updated_at',{id:'eq.'+TERM});
export function calendarBody(term,deadline){need(term.id===TERM&&term.ano_letivo_id===YEAR&&term.offering_id===null&&term.tipo==='TRIMESTRE'&&term.numero===1&&term.data_inicio==='2026-09-01'&&term.data_fim==='2026-12-18'&&term.peso===30&&Number.isFinite(Date.parse(term.updated_at))&&(deadline===null||Number.isFinite(Date.parse(deadline))),'CALENDAR_SCOPE');return {ano_letivo_id:YEAR,data_inicio:'2026-09-01',data_fim:'2027-08-31',periodos:[{id:TERM,ano_letivo_id:YEAR,offering_id:null,tipo:'TRIMESTRE',numero:1,data_inicio:term.data_inicio,data_fim:term.data_fim,peso:30,trava_notas_em:deadline,expected_updated_at:term.updated_at.replace(' ','T').replace(/\+00$/,'+00:00')}],motivo:deadline===null?'Repor prazo inicial - homologação QR':'Abrir prazo temporário - homologação QR'};}
// Optimistic timestamp retains microseconds; no Date conversion of revision.
const deadlineBody=calendarBody;
export function ownsDeadline(row,deadline){return typeof row.trava_notas_em==='string'&&Date.parse(row.trava_notas_em)===Date.parse(deadline);}
async function grade(secretaria,f,offer,list){for(const [component,value] of list)await call(secretaria,'POST',NOTES,{turma_id:f.turma,disciplina_id:offer.avaliacao_disciplina_id,turma_disciplina_id:offer.id,ano_letivo_id:YEAR,trimestre:1,tipo_avaliacao:component,notas:[{aluno_id:f.pupil,valor:value}]},randomUUID(),'GRADE_WRITE');}
async function withWindow(reader,admin,initial,fn){const before=only(await termRead(reader),'TERM_PREWRITE');need(exact(before,initial)&&before.trava_notas_em===null,'ACADEMIC_BASELINE_CHANGED');const deadline=new Date(Date.now()+115*60*1000).toISOString();try{await call(admin,'POST',CALENDAR,deadlineBody(before,deadline),null,'QA_DEADLINE_OPEN');const open=only(await termRead(reader),'QA_DEADLINE_READBACK');need(ownsDeadline(open,deadline),'QA_DEADLINE_NOT_OPEN');return await fn();}finally{const current=only(await termRead(reader),'QA_DEADLINE_CLEANUP_READ');if(ownsDeadline(current,deadline)){await call(admin,'POST',CALENDAR,deadlineBody(current,initial.trava_notas_em),null,'QA_DEADLINE_RESTORE');}else need(current.trava_notas_em===initial.trava_notas_em,'QA_DEADLINE_CONCURRENT_CHANGE');const restored=only(await termRead(reader),'QA_DEADLINE_RESTORE_READBACK');need(restored.trava_notas_em===initial.trava_notas_em&&exact({...restored,updated_at:initial.updated_at},{...initial}),'QA_DEADLINE_NOT_RESTORED');console.log('QA_PHASE DEADLINE_RESTORED');}}
async function scan(s,body,f,partial,published){need((body.partial===true)===partial&&isId(body.id),'DOCUMENT_STATE');const u=downloadURL(body.download_url,f);const r=await s.ctx.request.get(u.href,{headers:s.access,maxRedirects:0,timeout:90000,failOnStatusCode:false});let pdf;try{need(r.status()===200&&r.headers()['content-type']?.startsWith('application/pdf'),'PDF_DOWNLOAD');pdf=await r.body();need(pdf.length>=800&&pdf.length<25*1024*1024&&pdf.subarray(0,5).toString()==='%PDF-','PDF_BYTES');}finally{await r.dispose();}
 const dir=mkdtempSync(path.join(tmpdir(),'qa-qr-'));let qr;try{writeFileSync(path.join(dir,'p.pdf'),pdf,{mode:0o600});execFileSync('pdftoppm',['-f','1','-l','1','-singlefile','-r','150','-gray',path.join(dir,'p.pdf'),path.join(dir,'sheet')],{stdio:'ignore'});const raw=execFileSync('zbarimg',['--quiet','--raw',path.join(dir,'sheet.pgm')],{encoding:'utf8',stderr:'ignore'}).trim();qr=qrURL(raw,partial);}finally{rmSync(dir,{recursive:true,force:true});}
 const verified=await call(s,'GET','/api/public'+qr.pathname+qr.search,undefined,null,'PUBLIC_VERIFY');const p=verified.pauta;need(verified.valid===true&&p.tipo==='trimestral'&&p.trimestre===1&&p.estado===(partial?'parcial':'oficial')&&p.publicado_para_alunos===published&&p.checksum_sha256===createHash('sha256').update(pdf).digest('hex')&&p.escola==='KLASSE Homologação Alfa'&&p.turma===f.spec.name&&Object.keys(p).sort().join(',')==='ano,checksum_sha256,emitido_em,escola,estado,publicado_para_alunos,tipo,trimestre,turma','PUBLIC_METADATA');return qr;
}
async function checkPage(s,qr,expected){const target=qr.pathname+'/notas'+qr.search;const response=await s.page.goto(APP+target,{waitUntil:'domcontentloaded',timeout:60000});need(response?.status()===200&&new URL(s.page.url()).origin===APP&&new URL(s.page.url()).pathname+new URL(s.page.url()).search===target,'QR_NOTES_ROUTE');await s.page.getByRole('heading',{name:'As minhas notas'}).waitFor({timeout:30000});const table=s.page.getByRole('table',{name:'Notas por disciplina'});if(expected==='available'){await table.waitFor({timeout:15000});need(await table.count()===1,'OWN_NOTES_TABLE');return table;}need(await table.count()===0,'FOREIGN_NOTES_VISIBLE');await s.page.getByRole('status').filter({hasText:expected}).waitFor({timeout:15000});}
async function activate(browser,access,key,f){
 validateResume(f);let s=await newSession(browser,access);const label='ALUNO_'+f.spec.letter;
 try{
  await login(s,f.account,'aluno',SCHOOLS.alfa,'/redirect',true,label+'_INITIAL_PROCESS');
  need(new URL(s.page.url()).pathname==='/reset-password','INITIAL_ROTATION_REQUIRED_'+f.spec.letter);
  await verifyBrowserIdentity(s,key,f,true);
  const next='Qa9!'+randomBytes(24).toString('hex');const result=await call(s,'POST','/api/auth/password-rotation',{mode:'temporary',current:f.account.password,next},null,'INITIAL_ROTATION_'+f.spec.letter);
  need(result.reauthenticate===true,'INITIAL_ROTATION_CONFIRM');
  f.account.password=next;await close(s);s=await newSession(browser,access);
  await login(s,f.account,'aluno',SCHOOLS.alfa,'/redirect',false,label+'_FINAL_PROCESS');await verifyBrowserIdentity(s,key,f,false);
  console.log('QA_PHASE EXACT_PROCESS_LOGIN_AND_ROTATION_'+f.spec.letter);
  return s;
 }catch(e){try{await close(s);}catch{}throw e;}
}
async function main(){
 const {base,key}=validate(process.env);const access={'CF-Access-Client-Id':process.env.KLASSE_HOMOLOGACAO_ACCESS_CLIENT_ID,'CF-Access-Client-Secret':process.env.KLASSE_HOMOLOGACAO_ACCESS_CLIENT_SECRET};
 for(const k of ['KLASSE_QA_ACCOUNTS_JSON','QA_PUBLIC_SUPABASE_KEY','KLASSE_HOMOLOGACAO_ACCESS_CLIENT_ID','KLASSE_HOMOLOGACAO_ACCESS_CLIENT_SECRET'])delete process.env[k];
 const browserEnv=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/(?:TOKEN|SECRET|PASSWORD|CREDENTIAL|KEY|ACCOUNTS_JSON)$/i.test(k)));
 const {chromium}=await import(pathToFileURL(path.join(process.env.RUNNER_TEMP,'klasse-qa/node_modules/playwright/index.mjs')).href);const browser=await chromium.launch({headless:true,env:browserEnv});const reader=new Reader(key);const sessions=[];
 try{
 await reader.login(base.alfa.accounts.admin_escola);
 const year=only(await reader.read('anos_letivos','id,ativo,arquivado_em',{id:'eq.'+YEAR}),'YEAR');const term=only(await termRead(reader),'TERM');need(year.ativo&&!year.arquivado_em&&term.ano_letivo_id===YEAR&&term.numero===1&&term.offering_id===null&&term.trava_notas_em===null&&term.data_inicio==='2026-09-01'&&term.data_fim==='2026-12-18'&&term.peso===30,'ACADEMIC_SCOPE');
 const r=await inspectFixture(reader,SPECS[0]),p=await inspectFixture(reader,SPECS[1]);need(p.pupil!==r.pupil&&p.turma!==r.turma&&p.userId!==r.userId,'DISTINCT_FIXTURES');
 const admin=await newSession(browser,access);sessions.push(admin);await login(admin,base.alfa.accounts.admin_escola,'admin_escola',SCHOOLS.alfa,'/redirect',false,'ADMIN');const secretaria=await newSession(browser,access);sessions.push(secretaria);await login(secretaria,base.alfa.accounts.secretaria,'secretaria',SCHOOLS.alfa,'/redirect',false,'SECRETARIA');
 const secReader=new Reader(key);try{await secReader.login(base.alfa.accounts.secretaria,'secretaria');}finally{await secReader.close();}
 const a=await reissue(reader,secretaria,r),b=await reissue(reader,secretaria,p);console.log('QA_PHASE TWO_EXISTING_SYNTHETIC_PUPILS_REISSUED_ONLY');
 const studentA=await activate(browser,access,key,a);sessions.push(studentA);const studentB=await activate(browser,access,key,b);sessions.push(studentB);
 // Do not open the temporary academic window until both actual browser
 // identities have completed mandatory rotation and exact process login.
 const ready=[await inspectFixture(reader,SPECS[0]),await inspectFixture(reader,SPECS[1])];need(exact(ready,[r,p]),'FIXTURE_CHANGED_BEFORE_GRADING');
 await withWindow(reader,admin,term,async()=>{for(const offer of a.offers)await grade(secretaria,a,offer,[['MAC',12],['NPT',16]]);await grade(secretaria,b,b.offers[0],[['MAC',7]]);});
 const countA=await reader.read('notas','id,valor',{matricula_id:'eq.'+a.matricula});const countB=await reader.read('notas','id,valor',{matricula_id:'eq.'+b.matricula});need(countA.length===22&&countA.filter(x=>Number(x.valor)===12).length===11&&countA.filter(x=>Number(x.valor)===16).length===11&&countB.length===1&&Number(countB[0].valor)===7,'GRADE_READBACK');console.log('QA_PHASE 23_GRADES_AND_DEADLINE_RESTORED');
 const publication=async f=>call(secretaria,'POST',BALCAO,{acao:'publicar_pauta',matricula_id:f.matricula,periodo_id:TERM,tipo:'trimestral',motivo:'Homologação QR - publicação de teste'},randomUUID(),'EXPLICIT_PUBLICATION');
 const notPublished=await scan(secretaria,await call(secretaria,'GET',query('/api/secretaria/turmas/'+b.turma+'/pauta-geral/oficial',{ano_letivo_id:YEAR,periodoLetivoId:TERM,mode:'json'}),undefined,null,'PARTIAL_EXPORT'),b,true,false);
 const anon=await newSession(browser,access);sessions.push(anon);await checkPage(anon,notPublished,'Notas indisponíveis neste momento.');console.log('QA_PHASE PARTIAL_EXPORT_NOT_PUBLISHED');
 const complete=await scan(secretaria,await publication(a),a,false,true);const partial=await scan(secretaria,await publication(b),b,true,true);
 const tA=await checkPage(studentA,complete,'available');need(await tA.locator('tbody tr').count()===11,'COMPLETE_ROWS');for(const row of await tA.locator('tbody tr').all())need(exact(await row.locator('td').allTextContents(),['12','16','14']),'COMPLETE_VALUES');
 const tB=await checkPage(studentB,partial,'available');const partialValues=await tB.locator('tbody td').allTextContents();need(await tB.locator('tbody tr').count()===11&&partialValues.filter(x=>x==='7').length===1&&partialValues.every(x=>x==='7'||x==='—'),'PARTIAL_VALUES');need(partialValues.filter(x=>x==='—').length>0,'PARTIAL_PENDING');
 await checkPage(studentB,complete,'Não constas nesta pauta.');await checkPage(studentA,partial,'Não constas nesta pauta.');await checkPage(secretaria,complete,'Entra com a tua conta de aluno.');
 const beta=await newSession(browser,access);sessions.push(beta);await login(beta,base.beta.accounts.aluno,'aluno',SCHOOLS.beta,'/redirect',false,'BETA');await checkPage(beta,complete,'Entra com a tua conta de aluno.');
 // Central login from the actual QR route, not a portal workaround.
 const direct=await newSession(browser,access);sessions.push(direct);const target=complete.pathname+'/notas'+complete.search;await login(direct,a.account,'aluno',SCHOOLS.alfa,target,false,'ALUNO_R_QR_RETURN_PROCESS');await verifyBrowserIdentity(direct,key,a,false);need(new URL(direct.page.url()).pathname+new URL(direct.page.url()).search===target,'CENTRAL_QR_RETURN');await checkPage(direct,complete,'available');
 const fresh=only(await reader.read('periodos_letivos','id,trava_notas_em',{id:'eq.'+TERM}),'TERM_POST');need(fresh.trava_notas_em===term.trava_notas_em,'CALENDAR_CHANGED');console.log('QA_PASS QR_COMPLETE_PARTIAL_ABSENT_TENANT_LOGIN_DEBT');
 }finally{for(const s of sessions.reverse())try{await close(s);}catch{console.log('QA_WARN LOGOUT_UNCONFIRMED');}try{await reader.close();}finally{await browser.close();}}}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(e=>{console.error('QA_STOP '+(e instanceof Stop?e.code:'UNEXPECTED_FAILURE'));process.exitCode=1;});
