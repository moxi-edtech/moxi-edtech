// Opt-in trusted-main synthetic QA. No production, privileged DB key, arbitrary
// paths, historical replay, credential artifacts or global calendar changes.
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { APP, AUTH, DB, SCHOOLS, validateContext, requestDecision, safeHeaders, landingMatches } from './homologacao_qa.mjs';
import { MATRIX_FIXTURES, SCENARIOS } from './homologacao_joint_write.mjs';
const sha=/^[a-f0-9]{40}$/;
const SCHOOL=SCHOOLS.alfa.school_id, YEAR=SCENARIOS.alfa.year, TERM='a0f42ccc-d22a-47c6-b2ef-d639ddea1867', COURSE=SCENARIOS.alfa.anchor.course, GRADE=SCENARIOS.alfa.anchor.grade;
const STAFF={admin_escola:SCENARIOS.alfa.admin,secretaria:'ec39e800-a3e8-4b1c-8a87-03e3ef6277fa'};
const BASE='/api/escolas/'+SCHOOL, BALCAO='/api/secretaria/balcao/raa/operacoes', CALENDAR='/api/escola/'+SCHOOL+'/admin/calendario/ajustes', NOTES='/api/secretaria/notas';
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const isId=x=>typeof x==='string'&&uuid.test(x);
class Stop extends Error {constructor(code){super(code);this.code=code;}}
const need=(v,c)=>{if(!v)throw new Stop(c);};
const exact=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const only=(rows,c)=>{need(Array.isArray(rows)&&rows.length===1,c);return rows[0];};
const jwt=s=>{try{return JSON.parse(Buffer.from(s.split('.')[1],'base64url'));}catch{throw new Stop('INVALID_STAGE_TOKEN');}};
export const SPECS=Object.freeze(['R','P'].map(letter=>Object.freeze({letter,name:'[QA QR] 11ª Classe — Turma '+letter,pupil:'[QA QR] Aluno '+letter,email:'qa.alfa.pauta-qr.'+letter.toLowerCase()+'@classe.invalid'})));
export function validate(e){const base=validateContext(e);need(e.CONFIRM_QR==='true'&&e.ALLOW_TEMPORARY_QA_DEADLINE==='true'&&e.STAGE_PR==='982'&&sha.test(e.STAGE_HEAD??'')&&isId(e.STAGE_ACTIVE_APP_VERSION)&&e.STAGE_ACTIVE_APP_VERSION!==e.STAGE_AUTH_VERSION&&e.STAGE_APP_VERSION!==e.STAGE_AUTH_VERSION&&e.CONFIRM_ACTIVE_SAME_CODE==='true','WRONG_QR_CANDIDATE');
 need(!e.KLASSE_HOMOLOGACAO_CF_API_TOKEN&&!e.QA_REGISTRATION_SERVICE_KEY&&!e.SUPABASE_SERVICE_ROLE_KEY&&!e.DEBUG&&!e.PWDEBUG,'PRIVILEGED_OR_DEBUG_CONTEXT');
 const c=jwt(e.QA_PUBLIC_SUPABASE_KEY);need(c.role==='anon'&&c.ref==='hjmcxqchhqrjxdwrootk'&&c.exp>Date.now()/1000,'STAGE_ANON_REQUIRED');return {base,key:e.QA_PUBLIC_SUPABASE_KEY};}
export function classBody(s){need(SPECS.includes(s),'CLASS_SCOPE');return {nome:s.name,turno:'M',sala:null,ano_letivo_id:YEAR,ano_letivo:2026,capacidade_maxima:30,curso_id:COURSE,classe_id:GRADE,letra:s.letter,classe_num:11,opcoes_curriculares_turma:{}};}
export function pupilBody(s){need(SPECS.includes(s),'PUPIL_SCOPE');return {nome:s.pupil,email:s.email,data_nascimento:'2009-01-01',sexo:'N'};}
export function enrollmentBody(f){need(SPECS.includes(f.spec)&&isId(f.turma)&&isId(f.pupil),'ENROLL_SCOPE');return {aluno_id:f.pupil,ano_letivo_id:YEAR,classe_id:GRADE,course_id:COURSE,turma_id:f.turma,status:'ativa'};}
const query=(route,q)=>route+'?'+new URLSearchParams(q);
export function qrURL(raw,partial){const u=new URL(raw);need(u.origin===APP&&!u.username&&!u.password&&!u.hash&&u.searchParams.size===1&&/^[a-f0-9]{64}$/.test(u.searchParams.get('v')??''),'QR_ORIGIN_OR_PROOF');const p=u.pathname.split('/');need(p.length===4&&p[1]==='documentos'&&p[2]==='pauta'&&p[3].startsWith(partial?'p-':'o-')&&isId(p[3].slice(2)),'QR_PATH');return u;}
export function downloadURL(raw,f){const u=new URL(raw,APP);need(u.origin===APP&&u.pathname==='/api/escola/documentos/download'&&!u.hash&&u.searchParams.size===2&&u.searchParams.get('bucket')==='pautas_oficiais_fechadas','DOWNLOAD_SCOPE');const p=u.searchParams.get('path')?.split('/');need(p?.length===6&&p[0]===SCHOOL&&p[1]===f.turma&&p[2]===TERM&&p[3]==='balcao'&&isId(p[4])&&p[5].endsWith('.pdf')&&isId(p[5].slice(0,-4)),'DOWNLOAD_PATH');return u;}
export function requireEmpty(classRows,pupilRows){need(classRows.length===0&&pupilRows.length===0,'FIXTURE_ALREADY_EXISTS_NO_REPLAY_OR_RESET');}
export function matchesOfferSet(rows){return rows.length===11&&new Set(rows.map(x=>x.avaliacao_disciplina_id)).size===11&&rows.every(x=>isId(x.id)&&isId(x.avaliacao_disciplina_id)&&MATRIX_FIXTURES[GRADE].ids.includes(x.curso_matriz_id))&&new Set(rows.map(x=>x.curso_matriz_id)).size===11;}
const success=(body,status,code)=>{need(status>=200&&status<300&&body?.ok===true,code+'_HTTP_'+status);return body;};
const RESUME_R=Object.freeze({turma:'f71ccf87-fb0e-4eed-b089-15372b38a2d3',pupil:'fd7008f5-58c1-4346-a458-6cbbbf918753',matricula:'e3241ceb-d126-45d9-a527-34ad3078ca0f'});
export function validateResume(f){need(f.spec===SPECS[0]&&f.turma===RESUME_R.turma&&f.pupil===RESUME_R.pupil&&f.matricula===RESUME_R.matricula,'RESUME_R_SCOPE');}
const READS=new Set(['escola_users','anos_letivos','periodos_letivos','turmas','alunos','matriculas','turma_disciplinas','mensalidades','notas','avaliacoes','pautas_oficiais','excecoes_pauta']);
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
async function login(s,account,role,school,target='/redirect',allowRotation=false){const response=await s.page.goto(AUTH+'/login?redirect='+encodeURIComponent(APP+target),{waitUntil:'domcontentloaded',timeout:60000});need(response?.status()===200,'LOGIN_NAV');await s.page.locator('input[name="identifier"]').fill(account.email);await s.page.locator('input[name="password"]').fill(account.password);
 await Promise.all([s.page.waitForURL(raw=>{const u=new URL(raw);return u.origin===APP&&(target!=='/redirect'&&u.pathname+u.search===target||landingMatches(u.href,school,role)||allowRotation&&u.pathname==='/reset-password');},{waitUntil:'commit',timeout:90000}),s.page.getByRole('button',{name:'Entrar no portal',exact:true}).click()]);
}
async function api(s,method,route,body,key){const u=new URL(route,APP);need(u.origin===APP&&!u.hash&&!u.username&&!u.password,'API_ORIGIN');need([BASE+'/turmas',BASE+'/alunos/novo',BASE+'/matriculas/novo',BALCAO,CALENDAR,NOTES,'/api/secretaria/alunos/liberar-acesso','/api/secretaria/alunos/gerir-acesso','/api/auth/password-rotation'].includes(u.pathname)||method==='GET'&&(/^\/api\/secretaria\/turmas\/[a-f0-9-]{36}\/pauta-geral\/oficial$/.test(u.pathname)||/^\/api\/public\/documentos\/pauta\/[op]-[a-f0-9-]{36}$/.test(u.pathname)),'APP_ROUTE_SCOPE');const r=await s.ctx.request.fetch(u.href,{method,headers:{...s.access,...(key?{'Idempotency-Key':key}:{}),...(method!=='GET'?{Origin:APP}:{})},data:body,maxRedirects:0,timeout:90000,failOnStatusCode:false});try{return {status:r.status(),body:await r.json().catch(()=>null)};}finally{await r.dispose();}}
const call=async(s,m,r,b,k,code)=>{const x=await api(s,m,r,b,k);return success(x.body,x.status,code);};
async function close(s){if(s)try{const r=await s.ctx.request.get(AUTH+'/logout',{headers:s.access,maxRedirects:0,timeout:15000,failOnStatusCode:false});await r.dispose();}finally{await s.ctx.close();}}
// Known staff scope established independently by signed DB read and exact login.
function stableClass(x,s){return isId(x.id)&&x.nome===s.name&&x.letra===s.letter&&x.curso_id===COURSE&&x.classe_id===GRADE&&x.session_id===YEAR&&x.status_validacao==='ativo'&&x.status_fecho==='ABERTO';}
async function inspectFixture(reader,s,expectBound){
 const classes=await reader.read('turmas','id,nome,letra,curso_id,classe_id,session_id,status_validacao,status_fecho',{session_id:'eq.'+YEAR,classe_id:'eq.'+GRADE,letra:'eq.'+s.letter,turno:'eq.M'});
 const pupilFields='id,nome,email,profile_id,usuario_auth_id,acesso_liberado,acesso_bloqueado';const byName=await reader.read('alunos',pupilFields,{nome:'eq.'+s.pupil});const byEmail=await reader.read('alunos',pupilFields,{email:'eq.'+s.email});need(exact(byName,byEmail),'PUPIL_NAME_EMAIL_COLLISION');const pupils=byName;
 if(!classes.length&&!pupils.length)return null;
 const klass=only(classes,'FIXTURE_CLASS_SCOPE'),pupil=only(pupils,'FIXTURE_PUPIL_SCOPE');
 need(stableClass(klass,s)&&pupil.nome===s.pupil&&pupil.email===s.email&&!pupil.acesso_liberado&&!pupil.acesso_bloqueado,'FIXTURE_PRISTINE');
 need(expectBound?isId(pupil.profile_id)&&pupil.profile_id===pupil.usuario_auth_id:pupil.profile_id===null&&pupil.usuario_auth_id===null,'FIXTURE_AUTH_STATE');
 const m=only(await reader.read('matriculas','id,aluno_id,turma_id,session_id,ativo,status',{turma_id:'eq.'+klass.id}),'ENROLL_READBACK');
 need(m.aluno_id===pupil.id&&m.session_id===YEAR&&m.ativo===true&&m.status==='ativo','ENROLL_SCOPE');
 const f={spec:s,turma:klass.id,pupil:pupil.id,matricula:m.id,userId:pupil.profile_id};
 if(s===SPECS[0])validateResume(f);
 const fees=await reader.read('mensalidades','id,valor,status,valor_pago_total',{matricula_id:'eq.'+m.id});need(fees.length===11&&fees.every(x=>['pendente','atrasado'].includes(x.status)&&Number(x.valor)===25000&&Number(x.valor_pago_total)===0),'NATURAL_DEBT_PROOF');
 f.offers=await reader.read('turma_disciplinas','id,curso_matriz_id,avaliacao_disciplina_id',{turma_id:'eq.'+f.turma});need(matchesOfferSet(f.offers),'OFFER_SET');
 need((await reader.read('notas','id',{matricula_id:'eq.'+f.matricula})).length===0,'FIXTURE_NOTES_EXIST');
 need((await reader.read('pautas_oficiais','id',{turma_id:'eq.'+f.turma})).length===0,'FIXTURE_DOCUMENTS_EXIST');
 return f;
}
async function createP(reader,admin,secretaria,s){
 need(s===SPECS[1]&&!(await inspectFixture(reader,s,false)),'P_MUST_BE_NEW');
 const klass=await call(admin,'POST',BASE+'/turmas',classBody(s),null,'CLASS_CREATE');const turma=klass.data?.id;need(isId(turma),'CLASS_ID');
 const student=await call(secretaria,'POST',BASE+'/alunos/novo',pupilBody(s),null,'PUPIL_CREATE');need(student.reused===false&&isId(student.id),'PUPIL_MUST_BE_NEW');
 await call(secretaria,'POST',BASE+'/matriculas/novo',enrollmentBody({spec:s,turma,pupil:student.id}),null,'ENROLL');
 const f=await inspectFixture(reader,s,false);need(f&&f.turma===turma&&f.pupil===student.id,'P_READBACK');return f;
}
async function firstCredentials(reader,secretaria,f){
 const printed=await api(secretaria,'POST','/api/secretaria/alunos/liberar-acesso',{escolaId:SCHOOL,alunoIds:[f.pupil],canal:'print',gerarCredenciais:true},null);
 need(printed.status===207&&printed.body?.ok===false,'EXPECTED_PRINT_RECOVERY');const detail=only(printed.body.detalhes,'PRINT_ONE');need(detail.id===f.pupil&&detail.status==='already_activated'&&detail.delivery_status==='requires_password_reset'&&typeof detail.login==='string'&&detail.login.length>0&&!detail.senha,'EXPECTED_PASSWORDLESS_REGISTRATION');
 const linked=only(await reader.read('alunos','id,nome,profile_id,usuario_auth_id,acesso_liberado,acesso_bloqueado',{id:'eq.'+f.pupil}),'PUPIL_READBACK');need(linked.nome===f.spec.pupil&&linked.profile_id===f.userId&&linked.usuario_auth_id===f.userId&&linked.acesso_liberado===true&&!linked.acesso_bloqueado,'PUPIL_AUTH_BINDING');
 const reset=await call(secretaria,'POST','/api/secretaria/alunos/gerir-acesso',{escolaId:SCHOOL,alunoIds:[f.pupil],action:'reset-senha'},null,'FIRST_CREDENTIAL_PRINT');
 const row=only(reset.resultados,'FIRST_CREDENTIAL_ONE');need(row.id===f.pupil&&row.status==='success'&&row.data?.login===detail.login&&typeof row.data.senha==='string'&&row.data.senha.length>0,'FIRST_CREDENTIAL_PROOF');
 f.account={email:row.data.login,password:row.data.senha};return f;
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
async function activate(browser,access,f){let s=await newSession(browser,access);try{await login(s,f.account,'aluno',SCHOOLS.alfa,'/redirect',true);if(new URL(s.page.url()).pathname==='/reset-password'){const next='Qa9!'+randomBytes(24).toString('hex');const result=await call(s,'POST','/api/auth/password-rotation',{mode:'temporary',current:f.account.password,next},null,'INITIAL_ROTATION');need(result.reauthenticate===true||result.changed===true,'INITIAL_ROTATION_CONFIRM');f.account.password=next;await close(s);s=await newSession(browser,access);await login(s,f.account,'aluno',SCHOOLS.alfa);}return s;}catch(e){await close(s);throw e;}}
async function main(){const {base,key}=validate(process.env);const access={'CF-Access-Client-Id':process.env.KLASSE_HOMOLOGACAO_ACCESS_CLIENT_ID,'CF-Access-Client-Secret':process.env.KLASSE_HOMOLOGACAO_ACCESS_CLIENT_SECRET};const {chromium}=await import(pathToFileURL(path.join(process.env.RUNNER_TEMP,'klasse-qa/node_modules/playwright/index.mjs')).href);const browser=await chromium.launch({headless:true});const reader=new Reader(key);const sessions=[];try{await reader.login(base.alfa.accounts.admin_escola);
 const year=only(await reader.read('anos_letivos','id,ativo,arquivado_em',{id:'eq.'+YEAR}),'YEAR');const term=only(await termRead(reader),'TERM');need(year.ativo&&!year.arquivado_em&&term.ano_letivo_id===YEAR&&term.numero===1&&term.offering_id===null&&term.trava_notas_em===null&&term.data_inicio==='2026-09-01'&&term.data_fim==='2026-12-18'&&term.peso===30,'ACADEMIC_SCOPE');
 const phase=process.env.QA_QR_PHASE;need(['prepare','run'].includes(phase),'RESUME_PHASE_REQUIRED');
 const expectBound=phase==='run';
 const r=await inspectFixture(reader,SPECS[0],expectBound);need(r,'R_REQUIRED_NO_RECREATE');
 let p=await inspectFixture(reader,SPECS[1],expectBound);
 const admin=await newSession(browser,access);sessions.push(admin);await login(admin,base.alfa.accounts.admin_escola,'admin_escola',SCHOOLS.alfa);const secretaria=await newSession(browser,access);sessions.push(secretaria);await login(secretaria,base.alfa.accounts.secretaria,'secretaria',SCHOOLS.alfa);
 const secReader=new Reader(key);try{await secReader.login(base.alfa.accounts.secretaria,'secretaria');}finally{await secReader.close();}
 if(phase==='prepare'){if(!p)p=await createP(reader,admin,secretaria,SPECS[1]);need(p&&p.pupil!==r.pupil&&p.turma!==r.turma,'DISTINCT_FIXTURES');console.log('QA_PHASE TWO_PRISTINE_FIXTURES_READY_FOR_CANONICAL_REGISTRATION');return;}
 need(p&&p.pupil!==r.pupil&&p.turma!==r.turma&&p.userId!==r.userId,'DISTINCT_FIXTURES');
 const f=[await firstCredentials(reader,secretaria,r),await firstCredentials(reader,secretaria,p)];console.log('QA_PHASE TWO_SYNTHETIC_PUPILS_WITH_UNPAID_FEES');
 const [a,b]=f;const studentA=await activate(browser,access,a);sessions.push(studentA);const studentB=await activate(browser,access,b);sessions.push(studentB);await withWindow(reader,admin,term,async()=>{for(const offer of a.offers)await grade(secretaria,a,offer,[['MAC',12],['NPT',16]]);await grade(secretaria,b,b.offers[0],[['MAC',7]]);});
 const countA=await reader.read('notas','id,valor',{matricula_id:'eq.'+a.matricula});const countB=await reader.read('notas','id,valor',{matricula_id:'eq.'+b.matricula});need(countA.length===22&&countA.filter(x=>Number(x.valor)===12).length===11&&countA.filter(x=>Number(x.valor)===16).length===11&&countB.length===1&&Number(countB[0].valor)===7,'GRADE_READBACK');console.log('QA_PHASE 23_GRADES_AND_DEADLINE_RESTORED');
 const publication=async f=>call(secretaria,'POST',BALCAO,{acao:'publicar_pauta',matricula_id:f.matricula,periodo_id:TERM,tipo:'trimestral',motivo:'Homologação QR - publicação de teste'},randomUUID(),'EXPLICIT_PUBLICATION');
 const notPublished=await scan(secretaria,await call(secretaria,'GET',query('/api/secretaria/turmas/'+b.turma+'/pauta-geral/oficial',{ano_letivo_id:YEAR,periodoLetivoId:TERM,mode:'json'}),undefined,null,'PARTIAL_EXPORT'),b,true,false);
 const anon=await newSession(browser,access);sessions.push(anon);await checkPage(anon,notPublished,'Notas indisponíveis neste momento.');console.log('QA_PHASE PARTIAL_EXPORT_NOT_PUBLISHED');
 const complete=await scan(secretaria,await publication(a),a,false,true);const partial=await scan(secretaria,await publication(b),b,true,true);
 const tA=await checkPage(studentA,complete,'available');need(await tA.locator('tbody tr').count()===11,'COMPLETE_ROWS');for(const row of await tA.locator('tbody tr').all())need(exact(await row.locator('td').allTextContents(),['12','16','14']),'COMPLETE_VALUES');
 const tB=await checkPage(studentB,partial,'available');const partialValues=await tB.locator('tbody td').allTextContents();need(await tB.locator('tbody tr').count()===11&&partialValues.filter(x=>x==='7').length===1&&partialValues.every(x=>x==='7'||x==='—'),'PARTIAL_VALUES');need(partialValues.filter(x=>x==='—').length>0,'PARTIAL_PENDING');
 await checkPage(studentB,complete,'Não constas nesta pauta.');await checkPage(studentA,partial,'Não constas nesta pauta.');await checkPage(secretaria,complete,'Entra com a tua conta de aluno.');
 const beta=await newSession(browser,access);sessions.push(beta);await login(beta,base.beta.accounts.aluno,'aluno',SCHOOLS.beta);await checkPage(beta,complete,'Entra com a tua conta de aluno.');
 // Central login from the actual QR route, not a portal workaround.
 const direct=await newSession(browser,access);sessions.push(direct);const target=complete.pathname+'/notas'+complete.search;await login(direct,a.account,'aluno',SCHOOLS.alfa,target);need(new URL(direct.page.url()).pathname+new URL(direct.page.url()).search===target,'CENTRAL_QR_RETURN');await checkPage(direct,complete,'available');
 const fresh=only(await reader.read('periodos_letivos','id,trava_notas_em',{id:'eq.'+TERM}),'TERM_POST');need(fresh.trava_notas_em===term.trava_notas_em,'CALENDAR_CHANGED');console.log('QA_PASS QR_COMPLETE_PARTIAL_ABSENT_TENANT_LOGIN_DEBT');
 }finally{for(const s of sessions.reverse())try{await close(s);}catch{console.log('QA_WARN LOGOUT_UNCONFIRMED');}try{await reader.close();}finally{await browser.close();}}}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(e=>{console.error('QA_STOP '+(e instanceof Stop?e.code:'UNEXPECTED_FAILURE'));process.exitCode=1;});
