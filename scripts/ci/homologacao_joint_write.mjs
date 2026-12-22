// One-shot real joint writer certification on the two disposable stage scenarios.
// Never use a service-role key, direct DML, an arbitrary resource identifier or
// a historical replay. The existing permanent class/teacher identities remain.
import {pathToFileURL} from "node:url";
import path from "node:path";
import {createHash} from "node:crypto";
import {setTimeout as sleep} from "node:timers/promises";
import {APP,AUTH,DB,SCHOOLS,parseAccounts,requestDecision,safeHeaders,landingMatches} from "./homologacao_qa.mjs";

export const EXPECTED_STAGE={head:"b11cfc6896a97b16a28d459efb63029a11ce71d8",run:51144316529,
 app:"ba31dfac-87a1-4cfa-b908-73fba1af301f",auth:"65ae4aa6-2cb9-45ca-876b-0cbd9a4c0dfa"};
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const valid=v=>typeof v==="string"&&UUID.test(v);
const nonzero=v=>typeof v==="string"&&/^[a-f0-9]{32}$/.test(v);
class QA extends Error{constructor(code){super(code);this.code=code;}}
const need=(value,code)=>{if(!value)throw new QA(code);};
const id=n=>"08600000-0000-4000-8000-"+String(n).padStart(12,"0");
const cls=(course,grade,letter,code)=>({course:id(course),grade:id(grade),letter,code});
export const SCENARIOS={
 alfa:{...SCHOOLS.alfa,role:"diretor",actor:"6d69dc9a-0ecc-4954-8fde-327df37deb59",admin:"d8d218b2-b2df-46d5-bdb5-8a3c00e60bf6",
  year:"610d003e-3a7e-444e-a7b5-245fc8a8edad",grade:11,teacher:id(1070),teacherProfile:"ba5d31d4-1033-4643-870f-90e7215cef76",
  anchor:cls(1010,1011,"Q","CEJ-11-M-Q"),target:cls(1020,1021,"Q","CCH-11-M-Q"),
  subject:"180b1dda-c732-432c-9cc1-8410719dd289",anchorMatrix:"cac15776-5c5b-4ede-8694-79019e07f1a6",targetMatrix:"fe71c3e6-3fa0-4518-a760-408f8cf1bf81",
  blockers:["dce44cbe-ed61-49d9-99f3-4ae351930ea9","72740719-74fc-4f39-9b81-17f8859248c8","4fd8be1f-5162-4c73-91ba-0b69490cd447"],
  unrelated:"0f60bd63-15f4-4bca-ad12-3d8f68ac72df",jointSlots:[id(1111),id(1112),id(1113)],oldSlots:[id(1121),id(1122),id(1123)],draftSlot:id(1126)},
 beta:{...SCHOOLS.beta,role:"diretor_pedagogico",actor:"938922a7-ed7e-454c-8357-30f088474760",admin:"a06cf572-05e6-45df-9e9b-ab95fe368f96",
  year:"fb45935f-5caf-4526-8ec4-ea987f48bd0d",grade:12,teacher:id(2070),teacherProfile:"91007def-f37b-4183-94df-90eaf7089d5f",
  anchor:cls(2010,2011,"Q","COMS-12-M-Q"),target:cls(2010,2011,"R","COMS-12-M-R"),
  subject:"2b359ad3-5942-4c98-a605-9a10de4af018",anchorMatrix:"f2057849-2d04-439a-8f62-41e41cf329d6",targetMatrix:"f2057849-2d04-439a-8f62-41e41cf329d6",
  blockers:["06b5d4a2-3a68-4f81-add1-4d70eb9d7876","e493a4c3-0143-4aa9-8884-c950f70defd8","813054ff-e007-4ca1-a752-5f704a2f3285"],
  unrelated:"68a827db-be0a-4cd6-aaa4-3beacf3a61c8",jointSlots:[id(2111),id(2112),id(2113)],oldSlots:[id(2121),id(2122),id(2123)],draftSlot:id(2126)}
};
// Exact canonical active matrices for the three published synthetic curricula.
// Every class must materialize this full set, not merely the joint subject.
export const MATRIX_FIXTURES={
  "08600000-0000-4000-8000-000000001011": {
    "curriculo": "96119e52-51c6-4c2e-91d5-026f9297ee2e",
    "ids": [
      "0aea2cb7-5a06-4771-9424-8d1483aee612",
      "0ba3e817-833d-432f-a5e8-51ae05fd5202",
      "33fecf43-4264-4d1a-a781-48a6153d8cba",
      "5541abd7-993e-470f-a8c6-87758fee549c",
      "7f1a83a6-578e-4a74-920d-621367afb4b7",
      "8f521dbf-4bf0-4c35-87ce-e8d1aa8adc6e",
      "a15e636c-9587-452f-97c5-9d3f06954cd4",
      "beb66394-4d23-4fe0-bcfb-58ec6745114d",
      "cac15776-5c5b-4ede-8694-79019e07f1a6",
      "d36b8f50-d2cb-4ccd-acdc-966a1663396b",
      "f1b06de0-e741-4b6c-a9d0-c0f498fc30a0"
    ]
  },
  "08600000-0000-4000-8000-000000001021": {
    "curriculo": "694d2efb-2285-47ff-a7e8-4ab5417ad835",
    "ids": [
      "040e64a1-6abd-43a5-b926-882098d2683c",
      "20475d10-0204-4688-bf86-fc3cb7387e98",
      "52037fc1-81ab-47f7-b333-93d08d264556",
      "7e5dab13-c1d9-483e-9a59-b4a41cf09862",
      "bb33b38a-027d-4008-a5ae-14ea78208b77",
      "e223d9c0-364e-4ce3-ad0b-69b25c0e3ed7",
      "ea4a1c6c-de09-4d90-878b-be73315d221f",
      "ed5cb507-0c4f-4c8c-8037-8707e67a7a91",
      "f844719d-28d1-469b-86e0-cc8bc25f783a",
      "fa692382-009c-4323-9eab-fcdc09a51fbc",
      "fe71c3e6-3fa0-4518-a760-408f8cf1bf81"
    ]
  },
  "08600000-0000-4000-8000-000000002011": {
    "curriculo": "3b12e534-ab48-4900-a72b-d8ef89ba2599",
    "ids": [
      "0e12a5fa-9798-4476-a511-9e2639bffa2d",
      "357e17e6-8d8e-4a0f-9127-75bf495703dd",
      "582b229e-0d16-407e-b725-a7757be9d007",
      "9c450a0d-df00-4dad-8fee-fdc93c322347",
      "9f119366-34d0-49b3-85ce-635079fe91ee",
      "a55d5fef-2cbe-406e-b44e-ee514219ed00",
      "c7375675-1238-4e03-bfae-5e7216a98db4",
      "d3b59d5b-c841-4265-93df-12b0dbf2a58d",
      "f2057849-2d04-439a-8f62-41e41cf329d6"
    ]
  }
};
export function assertOffers(spec,offers){
 const expected=MATRIX_FIXTURES[spec.grade];
 need(expected&&Array.isArray(offers)&&offers.length===expected.ids.length&&offers.every(x=>valid(x.id)&&valid(x.curso_matriz_id))
  &&new Set(offers.map(x=>x.id)).size===offers.length&&equal(offers.map(x=>x.curso_matriz_id).sort(),expected.ids.slice().sort()),"FIXTURE_CANONICAL_MATRIX_MISMATCH");
 return offers;
}
export function validateContext(e){
 need(e.GITHUB_REPOSITORY==="moxi-edtech/moxi-edtech"&&e.GITHUB_REF==="refs/heads/main"&&e.GITHUB_EVENT_NAME==="workflow_dispatch"&&e.KLASSE_CF_TARGET==="homologacao","UNAUTHORIZED_CONTEXT");
 need(["true","false"].includes(e.PREPARE_JOINT)&&["true","false"].includes(e.CONFIRM_JOINT)&&(e.PREPARE_JOINT==="true"||e.CONFIRM_JOINT==="true"),"EXPLICIT_OPT_IN_REQUIRED");
 need(!e.CLOUDFLARE_API_TOKEN&&!e.STAGE_CF_API_TOKEN&&!e.KLASSE_HOMOLOGACAO_CF_API_TOKEN&&!e.SUPABASE_SERVICE_ROLE_KEY,"PRIVILEGED_CREDENTIAL_PRESENT");
 const key=e.QA_PUBLIC_SUPABASE_KEY,info=claims(key);
 need(info.role==="anon"&&info.ref==="hjmcxqchhqrjxdwrootk"&&Number.isInteger(info.exp)&&info.exp>Date.now()/1000,"NOT_STAGE_PUBLIC_ANON");
 need(e.KLASSE_HOMOLOGACAO_ACCESS_CLIENT_ID&&e.KLASSE_HOMOLOGACAO_ACCESS_CLIENT_SECRET,"ACCESS_REQUIRED");
 return {config:parseAccounts(e.KLASSE_QA_ACCOUNTS_JSON),key,prepare:e.PREPARE_JOINT==="true",confirm:e.CONFIRM_JOINT==="true"};
}
function claims(token){try{need(typeof token==="string"&&token.split(".").length===3,"INVALID_JWT");return JSON.parse(Buffer.from(token.split(".")[1],"base64url").toString("utf8"));}catch{throw new QA("INVALID_JWT");}}
const TABLES=new Set(["escola_users","anos_letivos","cursos","classes","curso_matriz","curso_curriculos","turmas","professores","teachers","matriculas","avaliacoes","notas","frequencias","turma_disciplinas","turma_disciplinas_professores","horario_versoes","quadro_horarios","horario_slots"]);
class StageRead{
 constructor(f,key){this.f=f;this.key=key;this.token=null;}
 async send(method,relative,body,count=false){
  const u=new URL(relative,DB);
  need(u.origin===DB&&relative.startsWith("/")&&!relative.startsWith("//"),"UNAPPROVED_DB_ORIGIN");
  need(method==="GET"&&(u.pathname==="/auth/v1/user"||TABLES.has(u.pathname.split("/").at(-1))&&u.pathname.startsWith("/rest/v1/"))
    ||method==="POST"&&["/auth/v1/token?grant_type=password","/auth/v1/logout?scope=local"].includes(relative),"UNAPPROVED_DB_OPERATION");
  need(this.token||relative==="/auth/v1/token?grant_type=password","AUTH_REQUIRED");
  const response=await fetch(u,{method,redirect:"error",headers:{apikey:this.key,Authorization:"Bearer "+(this.token??this.key),"Content-Type":"application/json",...(count?{Prefer:"count=exact"}:{})},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(30000)});
  need(response.ok,"DB_HTTP_"+response.status);
  if(method==="POST"&&relative.startsWith("/auth/v1/logout"))return null;
  const result=await response.json();
  if(count){const total=response.headers.get("content-range")?.match(/\/(\d+)$/)?.[1];need(Array.isArray(result)&&Number(total)===result.length&&result.length<200,"DB_READ_PARTIAL");}
  return result;
 }
 async login(account){
  need(account.email==="qa."+this.f.slug.split("-").at(-1)+".admin_escola@classe.invalid","ADMIN_ACCOUNT_MISMATCH");
  const data=await this.send("POST","/auth/v1/token?grant_type=password",{email:account.email,password:account.password});
  this.token=data?.access_token;
  const c=claims(this.token);
  need(c.iss===DB+"/auth/v1"&&c.role==="authenticated"&&c.sub===this.f.admin&&valid(c.session_id)&&c.exp>Date.now()/1000,"ADMIN_JWT_MISMATCH");
  const user=await this.send("GET","/auth/v1/user");
  need(user.id===this.f.admin&&user.email===account.email,"ADMIN_IDENTITY_MISMATCH");
  const memberships=await this.read("escola_users","escola_id,user_id,papel,tenant_type",{user_id:"eq."+this.f.admin});
  need(memberships.length===1&&memberships[0].papel==="admin_escola"&&memberships[0].tenant_type==="k12","ADMIN_SCOPE_MISMATCH");
 }
 async read(table,select,filters={}){
  need(TABLES.has(table)&&!Object.hasOwn(filters,"escola_id"),"UNAPPROVED_DB_TABLE");
  const q=new URLSearchParams({select,...filters,escola_id:"eq."+this.f.school_id,limit:"200"});
  return this.send("GET","/rest/v1/"+table+"?"+q,undefined,true);
 }
 async close(){if(this.token){try{await this.send("POST","/auth/v1/logout?scope=local");}finally{this.token=null;}}}
}
const only=(rows,code)=>{need(rows.length===1,code);return rows[0];};
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const sortRows=rows=>rows.map(x=>[x.slot_id,x.disciplina_id,x.professor_id??null,x.sala_id??null,x.aula_conjunta_turma_id??null]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
const item=(slot_id,disciplina_id,professor_id=null)=>({slot_id,disciplina_id,professor_id,sala_id:null,aula_conjunta_turma_id:null});
const seedItems=f=>({
 anchor:f.jointSlots.map(slot=>item(slot,f.subject,f.teacher)),
 official:[...f.oldSlots.map(slot=>item(slot,f.subject)),...f.jointSlots.map((slot,i)=>item(slot,f.blockers[i]))],
 draft:[...f.jointSlots.map(slot=>item(slot,f.subject)),item(f.draftSlot,f.unrelated)]
});
const itemHash=rows=>createHash("sha256").update(JSON.stringify(rows)).digest("hex");
export function assertClass(row,f,spec){
 need(row&&valid(row.id)&&row.escola_id===f.school_id&&row.ano_letivo_id===f.year&&row.session_id===f.year
  &&row.curso_id===spec.course&&row.classe_id===spec.grade&&row.classe_num===f.grade&&row.turma_codigo===spec.code
  &&row.nome===f.grade+"ª Classe — Turma "+spec.letter&&row.letra===spec.letter&&row.turno==="M"&&row.status_validacao==="ativo"&&row.status_fecho==="ABERTO"
  &&row.capacidade_maxima===30&&row.regime_docencia==="pluridocencia"&&(row.tempo_lectivo_minutos===null||row.tempo_lectivo_minutos===45)&&row.is_classe_exame===false,"CLASS_SCOPE_OR_IDENTITY");
 return row.id;
}
const CLASS_FIELDS="id,escola_id,ano_letivo_id,session_id,curso_id,classe_id,classe_num,turma_codigo,nome,letra,turno,status_validacao,status_fecho,capacidade_maxima,regime_docencia,tempo_lectivo_minutos,is_classe_exame";
async function lookup(reader,f,spec){
 const rows=await reader.read("turmas",CLASS_FIELDS,{turma_codigo:"eq."+spec.code});
 need(rows.length<=1,"DUPLICATE_FIXTURE_CODE");return rows.length?assertClass(rows[0],f,spec):null;
}
async function assertEmpty(reader,f,turma,spec){
 const registrations=await reader.read("matriculas","id",{turma_id:"eq."+turma});need(registrations.length===0,"FIXTURE_HAS_ENROLMENTS");
 const offers=assertOffers(spec,await reader.read("turma_disciplinas","id,curso_matriz_id,professor_id",{turma_id:"eq."+turma}));
 const assessments=await reader.read("avaliacoes","id",{turma_disciplina_id:"in.("+offers.map(x=>x.id).join(",")+")"});
 if(assessments.length){const notes=await reader.read("notas","id",{avaliacao_id:"in.("+assessments.map(x=>x.id).join(",")+")"});need(notes.length===0,"FIXTURE_HAS_NOTES");}
 // Attendance belongs to a matrícula, not a turma. With zero matrícula rows
 // of every status, no attendance is associated with this class. Don't scan
 // other students or pretend an active-only count proves this invariant.
 return offers;
}
async function catalogPreflight(reader,f){
 const baseline=await reader.read("turmas","id,escola_id",{id:"in.("+(f.role==="diretor"?"08600000-0000-4000-8000-000000001012,08600000-0000-4000-8000-000000001022":"08600000-0000-4000-8000-000000002012,08600000-0000-4000-8000-000000002014")+")"});
 need(baseline.length===2&&baseline.every(x=>x.escola_id===f.school_id),"BASELINE_SCOPE_NOT_VISIBLE");
 for(const t of baseline){need((await reader.read("matriculas","id",{turma_id:"eq."+t.id})).length===8,"BASELINE_ENROLMENTS_NOT_VISIBLE");}
 const y=only(await reader.read("anos_letivos","id,ano,ativo,arquivado_em",{id:"eq."+f.year}),"YEAR_MISSING");
 need(y.ano===2026&&y.ativo===true&&y.arquivado_em===null,"YEAR_CHANGED");
 for(const spec of [f.anchor,f.target]){
  const c=only(await reader.read("classes","id,nome,numero,curso_id",{id:"eq."+spec.grade}),"CLASS_DEFINITION_MISSING");
  need(c.numero===f.grade&&c.nome===f.grade+"ª Classe"&&c.curso_id===spec.course,"CLASS_DEFINITION_CHANGED");
  const expected=MATRIX_FIXTURES[spec.grade];
  const curriculum=only(await reader.read("curso_curriculos","id,curso_id,classe_id,ano_letivo_id,status",{id:"eq."+expected.curriculo}),"CANONICAL_CURRICULUM_MISSING");
  need(curriculum.curso_id===spec.course&&curriculum.classe_id===spec.grade&&curriculum.ano_letivo_id===f.year&&curriculum.status==="published","CANONICAL_CURRICULUM_CHANGED");
  const matrix=await reader.read("curso_matriz","id,grupo_opcao_turma",{curso_curriculo_id:"eq."+expected.curriculo,curso_id:"eq."+spec.course,classe_id:"eq."+spec.grade,ativo:"eq.true"});
  need(matrix.every(x=>x.grupo_opcao_turma===null)&&equal(matrix.map(x=>x.id).sort(),expected.ids.slice().sort()),"CANONICAL_PUBLISHED_MATRIX_CHANGED");
 }
 for(const [spec,matrix] of [[f.anchor,f.anchorMatrix],[f.target,f.targetMatrix]]){
  const m=only(await reader.read("curso_matriz","id,curso_id,classe_id,curso_curriculo_id,disciplina_id,carga_horaria_semanal,ativo,entra_no_horario",{id:"eq."+matrix}),"MATRIX_MISSING");
  need(m.curso_id===spec.course&&m.classe_id===spec.grade&&m.disciplina_id===f.subject&&m.carga_horaria_semanal===3&&m.ativo===true&&m.entra_no_horario===true,"MATRIX_CHANGED");
  const cc=only(await reader.read("curso_curriculos","id,ano_letivo_id,status",{id:"eq."+m.curso_curriculo_id}),"CURRICULUM_MISSING");
  need(cc.ano_letivo_id===f.year&&cc.status==="published"&&cc.id===MATRIX_FIXTURES[spec.grade].curriculo,"CURRICULUM_CHANGED");
 }
 const teacher=only(await reader.read("professores","id,profile_id",{id:"eq."+f.teacher}),"QA_TEACHER_MISSING");
 need(teacher.profile_id===f.teacherProfile,"QA_TEACHER_CHANGED");
 const staff=only(await reader.read("teachers","id,profile_id,turnos_disponiveis,carga_horaria_maxima",{profile_id:"eq."+f.teacherProfile}),"QA_STAFF_MISSING");
 need(staff.turnos_disponiveis.includes("Manhã")&&staff.carga_horaria_maxima>=3,"QA_TEACHER_UNAVAILABLE");
 const slots=await reader.read("horario_slots","id,turno_id,dia_semana,inicio,fim,retired_at,is_intervalo",{turno_id:"eq.M",retired_at:"is.null"});
 const pos=new Map(slots.map(x=>[x.id,x]));
 need([...f.jointSlots,...f.oldSlots,f.draftSlot].every(id=>valid45(pos.get(id))),"FIXTURE_SLOT_CHANGED");
 return pos;
}
const secs=t=>typeof t==="string"&&/^\d\d:\d\d(?::\d\d)?$/.test(t)?(t.length===5?t+":00":t).split(":").reduce((n,x)=>60*n+Number(x),0):NaN;
export const valid45=slot=>!!slot&&slot.turno_id==="M"&&slot.retired_at===null&&slot.is_intervalo===false&&secs(slot.fim)-secs(slot.inicio)===2700;
async function teacherScope(reader,f,allowed){
 const t=await reader.read("turma_disciplinas","id,turma_id,curso_matriz_id",{professor_id:"eq."+f.teacher});
 const q=await reader.read("quadro_horarios","id,turma_id",{professor_id:"eq."+f.teacher});
 const legacy=await reader.read("turma_disciplinas_professores","id,turma_id,disciplina_id",{professor_id:"eq."+f.teacher});
 need([...t,...q,...legacy].every(x=>allowed.includes(x.turma_id)),"QA_TEACHER_ALREADY_USED_OUTSIDE_FIXTURE");
}
async function versions(reader,turma){
 const rows=await reader.read("horario_versoes","id,turma_id,status",{turma_id:"eq."+turma});
 need(rows.every(x=>valid(x.id)&&x.turma_id===turma),"VERSION_SCOPE");
 const result=[];
 for(const row of rows){
  const items=await reader.read("quadro_horarios","id,versao_id,turma_id,slot_id,disciplina_id,professor_id,sala_id,aula_conjunta_turma_id",{turma_id:"eq."+turma,versao_id:"eq."+row.id});
  need(items.every(x=>x.turma_id===turma&&x.versao_id===row.id&&valid(x.id)&&valid(x.slot_id)&&valid(x.disciplina_id)),"TIMETABLE_SCOPE");
  result.push({...row,items:items.sort((a,b)=>a.id.localeCompare(b.id))});
 }
 return result.sort((a,b)=>a.id.localeCompare(b.id));
}
export function assertPrepared(f,state){
 const seed=seedItems(f);
 const av=only(state.anchorVersions,"ANCHOR_VERSION_COUNT");
 need(av.status==="publicada"&&equal(sortRows(av.items),sortRows(seed.anchor)),"ANCHOR_OFFICIAL_MISMATCH");
 need(state.targetVersions.length===2,"TARGET_VERSION_COUNT");
 const ov=only(state.targetVersions.filter(x=>x.status==="publicada"),"TARGET_OFFICIAL_MISSING");
 const dv=only(state.targetVersions.filter(x=>x.status==="draft"),"TARGET_DRAFT_MISSING");
 need(equal(sortRows(ov.items),sortRows(seed.official))&&equal(sortRows(dv.items),sortRows(seed.draft)),"TARGET_SEED_MISMATCH");
 need(state.anchorOwner===f.teacher&&state.targetOwner===null,"FIRST_ASSIGNMENT_SCOPE_CHANGED");
 return {anchor:av,official:ov,draft:dv,unrelated:only(dv.items.filter(x=>x.disciplina_id===f.unrelated),"UNRELATED_DRAFT_MISSING")};
}
export function assertApplied(f,state,slotMap,before=null){
 const seed=seedItems(f);
 const av=only(state.anchorVersions,"ANCHOR_VERSION_COUNT");
 need(av.status==="publicada"&&equal(sortRows(av.items),sortRows(seed.anchor)),"ANCHOR_OFFICIAL_CHANGED");
 need(state.targetVersions.length===3,"TARGET_HISTORY_COUNT");
 const ov=only(state.targetVersions.filter(x=>x.status==="publicada"),"TARGET_OFFICIAL_MISSING");
 const old=only(state.targetVersions.filter(x=>x.status==="arquivada"),"OLD_OFFICIAL_MISSING");
 const dv=only(state.targetVersions.filter(x=>x.status==="draft"),"TARGET_DRAFT_MISSING");
 need(equal(sortRows(old.items),sortRows(seed.official)),"OLD_OFFICIAL_HISTORY_CHANGED");
 need(ov.items.length===6&&dv.items.length===4&&state.anchorOwner===f.teacher&&state.targetOwner===f.teacher,"ASSIGNMENT_OR_ITEM_COUNT");
 const joint=ov.items.filter(x=>x.disciplina_id===f.subject);
 const working=dv.items.filter(x=>x.disciplina_id===f.subject);
 const expected=f.jointSlots.map(s=>({...item(s,f.subject,f.teacher),aula_conjunta_turma_id:state.anchorId}));
 need(equal(sortRows(joint),sortRows(expected))&&equal(sortRows(working),sortRows(expected)),"JOINT_OFFICIAL_OR_DRAFT_MISMATCH");
 for(const blocker of f.blockers){
  const moved=only(ov.items.filter(x=>x.disciplina_id===blocker),"DISPLACED_SUBJECT_COUNT");
  need(!f.jointSlots.includes(moved.slot_id)&&moved.professor_id===null&&moved.sala_id===null&&moved.aula_conjunta_turma_id===null,"DISPLACED_SUBJECT_CHANGED");
 }
 need(new Set(ov.items.map(x=>x.slot_id)).size===ov.items.length&&ov.items.every(x=>valid45(slotMap.get(x.slot_id))),"OFFICIAL_CLOCK_OR_COLLISION");
 const unrelated=only(dv.items.filter(x=>x.disciplina_id===f.unrelated),"UNRELATED_DRAFT_MISSING");
 need(equal(sortRows([unrelated]),sortRows([item(f.draftSlot,f.unrelated)]))&&!ov.items.some(x=>x.disciplina_id===f.unrelated),"UNRELATED_DRAFT_WAS_PUBLISHED");
 if(before){
  need(av.id===before.anchor.id&&old.id===before.official.id&&dv.id===before.draft.id&&ov.id!==before.official.id,"VERSION_IDENTITY_CHANGED");
  need(equal(unrelated,before.unrelated),"UNRELATED_DRAFT_ROW_CHANGED");
 }
 return {official:ov.id,draft:dv.id,previous:old.id,proof:itemHash([sortRows(ov.items),sortRows(dv.items)])};
}
async function stateOf(reader,f,ids){
 const [a,t]=await Promise.all([assertEmpty(reader,f,ids.anchor,f.anchor),assertEmpty(reader,f,ids.target,f.target)]);
 const anchorOwner=only(a.filter(x=>x.curso_matriz_id===f.anchorMatrix),"ANCHOR_BINDING_MISSING").professor_id;
 const targetOwner=only(t.filter(x=>x.curso_matriz_id===f.targetMatrix),"TARGET_BINDING_MISSING").professor_id;
 need(a.filter(x=>x.professor_id!==null).every(x=>x.curso_matriz_id===f.anchorMatrix&&x.professor_id===f.teacher)
  &&t.filter(x=>x.professor_id!==null).every(x=>x.curso_matriz_id===f.targetMatrix&&x.professor_id===f.teacher),"UNEXPECTED_FIXTURE_ASSIGNMENT");
 const [anchorVersions,targetVersions]=await Promise.all([versions(reader,ids.anchor),versions(reader,ids.target)]);
 for(const [tid,owner] of [[ids.anchor,anchorOwner],[ids.target,targetOwner]]){
  const links=await reader.read("turma_disciplinas_professores","id,disciplina_id,professor_id",{turma_id:"eq."+tid});
  need(links.every(x=>x.disciplina_id===f.subject&&x.professor_id===f.teacher)&&((owner===null&&links.length===0)||(owner===f.teacher&&links.length>0)),"CANONICAL_TEACHER_LINK_MISMATCH");
 }
 return {anchorId:ids.anchor,targetId:ids.target,anchorOwner,targetOwner,anchorVersions,targetVersions};
}
export function validatePreview(f,ids,result){
 const b=result.body;
 need(result.status===409&&b?.ok===false&&b.code==="TIMETABLE_CONFLICT"&&Array.isArray(b.aula_conjunta)&&b.aula_conjunta.length===3&&nonzero(b.ajuste_conjunto?.confirmation),"EXPECTED_COORDINATED_PREVIEW_MISSING");
 need(b.aula_conjunta.every(x=>x.peer_turma_id===ids.anchor&&f.jointSlots.includes(x.slot_id)&&x.versao==="draft"&&nonzero(x.publish_revision)&&secs(x.fim)-secs(x.inicio)===2700),"PREVIEW_WRONG_JOINT_SCOPE");
 need(new Set(b.aula_conjunta.map(x=>x.slot_id)).size===3,"PREVIEW_DUPLICATE_SLOT");
 const changes=b.ajuste_conjunto.alteracoes;
 need(Array.isArray(changes)&&changes.length>=3&&changes.length<=9,"PREVIEW_MOVE_COUNT");
 // Original three displaced lessons must each move out of Monday slot 1–3;
 // the joint subject may also appear as removal/addition/move in the preview.
 const anchorTimes=new Set(b.aula_conjunta.map(x=>x.dia+":"+x.inicio.slice(0,5)));
 const displaced=changes.filter(x=>(x.operacao===undefined||x.operacao==="mover")&&anchorTimes.has(x.dia_antes+":"+x.inicio_antes?.slice(0,5)));
 need(displaced.length===3&&new Set(displaced.map(x=>x.dia_antes+":"+x.inicio_antes.slice(0,5))).size===3,"PREVIEW_NOT_THREE_DISPLACEMENTS");
 need(changes.every(x=>x.turma===f.grade+"ª Classe — Turma "+f.target.letter||x.turma===ids.target||x.turma===f.target.code),"PREVIEW_OTHER_CLASS");
 return b.ajuste_conjunto.confirmation;
}
export function exactCreationPayload(f,spec,raw){
 try{const a=JSON.parse(raw);return Array.isArray(a)&&a.length===1&&equal(Object.keys(a[0]).sort(),["escola_id","curso_id","classe_id","ano_letivo_id","ano_letivo","letra","turno","sala","capacidade","opcoes_curriculares_turma","is_classe_exame"].sort())
  &&a[0].escola_id===f.school_id&&a[0].curso_id===spec.course&&a[0].classe_id===spec.grade&&a[0].ano_letivo_id===f.year&&a[0].ano_letivo==="2026"&&a[0].letra===spec.letter
  &&a[0].turno==="M"&&a[0].sala===""&&a[0].capacidade===30&&a[0].is_classe_exame===false&&equal(a[0].opcoes_curriculares_turma,{});}catch{return false;}
}
// Fixed labels only. Never include a Playwright error message, stack, URL,
// request body, HTML, email, cookie or token in Actions output.
export function safePhaseCode(label,error){
 if(error instanceof QA)return error.code;
 return label+(error?.name==="TimeoutError"?"_TIMEOUT":"_FAILED");
}
async function phase(label,fn){
 try{return await fn();}catch(e){throw new QA(safePhaseCode(label,e));}
}
export function canonicalCreationRequest(f,spec,requestUrl,method,headers,raw){
 try{
  const u=new URL(requestUrl);
  const paths=[f.school_id,f.slug].map(x=>"/escola/"+x+"/admin/turmas");
  return method==="POST"&&u.origin===APP&&paths.includes(u.pathname)&&!u.search&&!u.hash&&!!headers["next-action"]&&exactCreationPayload(f,spec,raw);
 }catch{return false;}
}
const closedContexts=new WeakSet();
async function closeBrowserSession(context,access){
 if(closedContexts.has(context))return;
 closedContexts.add(context);
 try{
  // Canonical auth logout invokes signOut({scope:"local"}). Never follow
  // its redirect (which is environment-config dependent), never global revoke.
  const r=await context.request.get(AUTH+"/logout",{headers:access,maxRedirects:0,timeout:15000,failOnStatusCode:false});
  try{console.log([302,303,307,308].includes(r.status())?"QA_PHASE LOCAL_LOGOUT_REQUESTED":"QA_PHASE LOCAL_LOGOUT_UNCONFIRMED");}finally{await r.dispose();}
 }catch{console.log("QA_PHASE LOCAL_LOGOUT_UNCONFIRMED");}
 finally{await context.close().catch(()=>{});}
}
async function browserSession(browser,f,school,role,access){
 const context=await browser.newContext({serviceWorkers:"block",viewport:{width:1280,height:900},acceptDownloads:false});
 const state={creating:null,createdPosts:0,rejectedPosts:0};
 await context.route("**/*",async route=>{
  const req=route.request();let decision=requestDecision(req.url(),req.method());
  if(decision==="deny"&&state.creating&&req.method()==="POST"){
   const u=new URL(req.url());
   const relevant=u.origin===APP&&[f.school_id,f.slug].some(x=>u.pathname==="/escola/"+x+"/admin/turmas")&&!!req.headers()["next-action"];
   if(relevant&&state.createdPosts===0&&canonicalCreationRequest(f,state.creating,req.url(),req.method(),req.headers(),req.postData())){
    state.createdPosts++;decision="access";
   }else if(relevant){state.rejectedPosts++;}
  }
  if(decision==="deny")return route.abort("blockedbyclient");
  return route.continue({headers:safeHeaders(req.headers(),decision,access)});
 });
 await context.routeWebSocket("**/*",ws=>ws.close());
 const page=await context.newPage(),account=school.accounts[role];
 need(account.email==="qa."+f.slug.split("-").at(-1)+"."+role+"@classe.invalid","BROWSER_ACCOUNT_MISMATCH");
 try{
  const response=await phase("LOGIN_NAV",()=>page.goto(AUTH+"/login?redirect="+encodeURIComponent(APP+"/redirect"),{waitUntil:"domcontentloaded",timeout:60000}));
  need(response?.status()===200,"LOGIN_PAGE_UNAVAILABLE");
  await phase("LOGIN_IDENTIFIER",()=>page.locator('input[name="identifier"]').fill(account.email,{timeout:30000}));
  await phase("LOGIN_PASSWORD",()=>page.locator('input[name="password"]').fill(account.password,{timeout:30000}));
  await phase("LOGIN_LANDING",()=>Promise.all([page.waitForURL(u=>landingMatches(u.href,school,role),{waitUntil:"commit",timeout:90000}),page.getByRole("button",{name:"Entrar no portal",exact:true}).click({timeout:30000})]));
  console.log("QA_PHASE "+f.slug+" "+role+" LOGIN_OK");
  return {context,page,state,f,role,ids:null,confirmation:null};
 }catch(e){await closeBrowserSession(context,access);throw e;}
}
async function createClass(session,reader,f,spec){
 const {page,state}=session;
 need(await lookup(reader,f,spec)===null,"FIXTURE_ALREADY_EXISTS");
 // admin_escola's own canonical class directory. Do not traverse another
 // portal's alias when creating a fixture.
 const p="/escola/"+f.slug+"/admin/turmas";
 const res=await phase("CLASS_NAV",()=>page.goto(APP+p,{waitUntil:"commit",timeout:60000}));
 need(res?.status()===200,"CLASS_DIRECTORY_HTTP_"+(res?.status()??0));
 await phase("CLASS_SCOPE_LANDING",()=>page.waitForURL(u=>u.origin===APP&&[f.slug,f.school_id].some(x=>u.pathname==="/escola/"+x+"/admin/turmas"),{waitUntil:"commit",timeout:60000}));
 await phase("CLASS_DIRECTORY_HEADING",()=>page.getByRole("heading",{name:"Turmas",exact:true,level:1}).waitFor({state:"visible",timeout:60000}));
 await phase("CLASS_OPEN_MODAL",()=>page.getByRole("button",{name:"Nova turma",exact:true}).click({timeout:60000}));
 const heading=page.getByRole("heading",{name:"Nova Turma",exact:true,level:3});
 await phase("CLASS_MODAL",()=>heading.waitFor({state:"visible",timeout:30000}));
 // The modal owns the stable form, not its submit button whose text changes
 // to 'A criar...' while the canonical action is pending.
 const form=heading.locator("xpath=../..").locator("form");
 await phase("CLASS_FORM",()=>form.waitFor({state:"visible",timeout:60000}));
 await phase("CLASS_COURSE",()=>form.getByLabel("Curso / Nível",{exact:true}).selectOption(spec.course,{timeout:60000}));
 await phase("CLASS_GRADE",()=>form.getByLabel("Classe",{exact:true}).selectOption(spec.grade,{timeout:60000}));
 await phase("CLASS_SECTION",()=>form.getByLabel("Turma",{exact:true}).selectOption(spec.letter,{timeout:30000}));
 await phase("CLASS_SHIFT",()=>form.getByRole("radio",{name:"Manhã",exact:true}).check({timeout:30000}));
 await phase("CLASS_CAPACITY",()=>form.getByLabel("Capacidade",{exact:true}).fill("30",{timeout:30000}));
 await phase("CLASS_ROOM",()=>form.getByLabel("Sala",{exact:true}).fill("",{timeout:30000}));
 // Only a single matching canonical action may cross the mutation guard.
 state.creating=spec;state.createdPosts=0;state.rejectedPosts=0;
 try{
  let action;
  try{
   [action]=await Promise.all([
    page.waitForResponse(r=>canonicalCreationRequest(f,spec,r.url(),r.request().method(),r.request().headers(),r.request().postData()),{timeout:90000}),
    form.getByRole("button",{name:"Criar turma",exact:true}).click({timeout:60000})
   ]);
  }catch(e){throw new QA(state.rejectedPosts>0?"CLASS_CANONICAL_PAYLOAD_REJECTED":safePhaseCode("CLASS_CANONICAL_RESPONSE",e));}
  need(state.createdPosts===1&&state.rejectedPosts===0,"CANONICAL_CREATION_NOT_PROVEN");
  need(action.status()===200,"CLASS_CANONICAL_HTTP_"+action.status());
  await phase("CLASS_MODAL_CLOSE",()=>heading.waitFor({state:"hidden",timeout:90000}));
 }finally{state.creating=null;}
 // Readback only. No submit retry regardless of response or persistence.
 let turma=null;
 for(let attempt=0;attempt<5&&!turma;attempt++){turma=await lookup(reader,f,spec);if(!turma)await sleep(1000);}
 need(turma,"CLASS_CREATION_READBACK_MISSING");await assertEmpty(reader,f,turma,spec);
 console.log("QA_PHASE "+f.slug+" "+spec.code+" CLASS_CREATED_EMPTY");
 return turma;
}
const routeBase=(f,turma)=>"/api/escolas/"+f.school_id+"/turmas/"+turma+"/atribuir-professor";
const boardPath=f=>"/api/escolas/"+f.school_id+"/horarios/quadro";
export function safeAppRequest(session,method,relative,body){
 const {f,role,ids,confirmation}=session;
 if(!f||!ids||!valid(ids.anchor)||!valid(ids.target)||ids.anchor===ids.target)return false;
 const u=new URL(relative,APP);
 if(u.origin!==APP||!relative.startsWith("/")||relative.startsWith("//"))return false;
 if(method==="GET"){const q=u.searchParams;return u.pathname===boardPath(f)&&q.size===3&&q.get("editor")==="1"&&[ids.anchor,ids.target].includes(q.get("turma_id"))&&q.get("ano_letivo_id")===f.year;}
 if(method!=="POST"||u.search||!body)return false;
 if(role==="admin_escola"){
  if(u.pathname===routeBase(f,ids.anchor))return equal(body,{curso_matriz_id:f.anchorMatrix,professor_id:f.teacher});
  if(u.pathname!==boardPath(f)||!nonzero(body.expected_revision)||body.expected_actor_id!==f.admin||body.expected_school_id!==f.school_id||body.ano_letivo_id!==f.year)return false;
  const seed=seedItems(f);
  return (body.turma_id===ids.anchor&&body.mode==="publish"&&equal(body.items,seed.anchor))||(body.turma_id===ids.target&&((body.mode==="publish"&&equal(body.items,seed.official))||(body.mode==="draft"&&equal(body.items,seed.draft))));
 }
 if(role!==f.role||u.pathname!==routeBase(f,ids.target))return false;
 const base={curso_matriz_id:f.targetMatrix,professor_id:f.teacher};
 return equal(body,{...base,apenas_verificar_conflito:true})||(nonzero(confirmation)&&equal(body,{...base,confirmacao_ajuste_conjunto:confirmation}));
}
async function api(session,access,method,relative,body){
 need(safeAppRequest(session,method,relative,body),"UNAPPROVED_APP_REQUEST");
 const response=method==="GET"?await session.context.request.get(APP+relative,{headers:access,maxRedirects:0,timeout:30000,failOnStatusCode:false})
  :await session.context.request.post(APP+relative,{headers:access,data:body,maxRedirects:0,timeout:60000,failOnStatusCode:false});
 try{return {status:response.status(),body:await response.json().catch(()=>null)};}finally{await response.dispose();}
}
async function editor(session,access,f,turma){
 const r=await api(session,access,"GET",boardPath(f)+"?"+new URLSearchParams({editor:"1",turma_id:turma,ano_letivo_id:f.year}));
 const data=r.body?.data;
 need(r.status===200&&r.body.ok===true&&nonzero(data?.revision)&&data.actor_id===(session.role==="admin_escola"?f.admin:f.actor)&&data.school_id===f.school_id,"EDITOR_ACTOR_OR_SCOPE");
 return data;
}
async function saveBoard(session,access,f,turma,items,mode){
 const snap=await editor(session,access,f,turma);
 const r=await api(session,access,"POST",boardPath(f),{turma_id:turma,ano_letivo_id:f.year,expected_revision:snap.revision,expected_actor_id:session.role==="admin_escola"?f.admin:f.actor,expected_school_id:f.school_id,items,mode});
 need(r.status===200&&r.body?.ok===true&&nonzero(r.body?.data?.revision),"CANONICAL_TIMETABLE_SAVE_FAILED");
}
async function prepareFixture(reader,session,access,f,ids){
 const initial=await stateOf(reader,f,ids);
 need(initial.anchorOwner===null&&initial.targetOwner===null&&initial.anchorVersions.length===0&&initial.targetVersions.length===0,"FIXTURE_NOT_EMPTY");
 const r=await phase("ANCHOR_ASSIGNMENT_TRANSPORT",()=>api(session,access,"POST",routeBase(f,ids.anchor),{curso_matriz_id:f.anchorMatrix,professor_id:f.teacher}));
 need(r.status===200&&r.body?.ok===true,"ANCHOR_ASSIGNMENT_FAILED");
 const seed=seedItems(f);
 await phase("ANCHOR_OFFICIAL_SAVE",()=>saveBoard(session,access,f,ids.anchor,seed.anchor,"publish"));
 await phase("TARGET_OFFICIAL_SAVE",()=>saveBoard(session,access,f,ids.target,seed.official,"publish"));
 await phase("TARGET_DRAFT_SAVE",()=>saveBoard(session,access,f,ids.target,seed.draft,"draft"));
 assertPrepared(f,await stateOf(reader,f,ids));
}
async function confirmFixture(reader,session,access,f,ids,slotMap){
 const beforeState=await stateOf(reader,f,ids);
 const before=assertPrepared(f,beforeState);
 await editor(session,access,f,ids.target);
 const r=await api(session,access,"POST",routeBase(f,ids.target),{curso_matriz_id:f.targetMatrix,professor_id:f.teacher,apenas_verificar_conflito:true});
 const confirmation=validatePreview(f,ids,r);
 session.confirmation=confirmation;
 const check=await stateOf(reader,f,ids);
 need(equal(check,beforeState),"PREVIEW_MUTATED_FIXTURE");
 const confirm=await api(session,access,"POST",routeBase(f,ids.target),{curso_matriz_id:f.targetMatrix,professor_id:f.teacher,confirmacao_ajuste_conjunto:confirmation});
 need(confirm.status===200&&confirm.body?.ok===true,"JOINT_CONFIRM_FAILED");
 const after=await stateOf(reader,f,ids);
 const proof=assertApplied(f,after,slotMap,before);
 // Deliberate stale token on this exact disposable fixture; confirm it cannot
 // create another official version or alter the assignment/draft.
 const stale=await api(session,access,"POST",routeBase(f,ids.target),{curso_matriz_id:f.targetMatrix,professor_id:f.teacher,confirmacao_ajuste_conjunto:confirmation});
 need(stale.status===409&&stale.body?.ok===false,"STALE_CONFIRMATION_NOT_DENIED");
 need(equal(await stateOf(reader,f,ids),after),"STALE_CONFIRMATION_MUTATED");
 return proof;
}
async function main(){
 const env=validateContext(process.env);
 const access={"cf-access-client-id":process.env.KLASSE_HOMOLOGACAO_ACCESS_CLIENT_ID,"cf-access-client-secret":process.env.KLASSE_HOMOLOGACAO_ACCESS_CLIENT_SECRET};
 delete process.env.DEBUG;delete process.env.PWDEBUG;
 for(const k of ["KLASSE_QA_ACCOUNTS_JSON","KLASSE_HOMOLOGACAO_ACCESS_CLIENT_ID","KLASSE_HOMOLOGACAO_ACCESS_CLIENT_SECRET","QA_PUBLIC_SUPABASE_KEY"])delete process.env[k];
 const {chromium}=await import(pathToFileURL(path.join(process.env.RUNNER_TEMP,"klasse-qa/node_modules/playwright/index.mjs")).href);
 const browser=await chromium.launch({headless:true,env:Object.fromEntries(Object.entries(process.env).filter(([k])=>!/(?:TOKEN|SECRET|PASSWORD|CREDENTIAL|KEY)$/i.test(k)))});
 const readers=[],sessions=[],states={};
 try{
  // Both school contexts and all preconditions must pass before any write.
  for(const [name,f] of Object.entries(SCENARIOS)){
   const school=env.config[name],reader=new StageRead(f,env.key);readers.push(reader);
   await reader.login(school.accounts.admin_escola);
   const slotMap=await catalogPreflight(reader,f);
   const ids={anchor:await lookup(reader,f,f.anchor),target:await lookup(reader,f,f.target)};
   need((ids.anchor===null)===(ids.target===null),"PARTIAL_CLASS_CREATION");
   await teacherScope(reader,f,Object.values(ids).filter(Boolean));
   let phase="absent";
   if(ids.anchor){
    const current=await stateOf(reader,f,ids);
    if(current.targetOwner===null){assertPrepared(f,current);phase="prepared";}
    else{assertApplied(f,current,slotMap);phase="applied";}
   }
   states[name]={reader,slotMap,ids,phase};
   console.log("QA_PHASE "+name+" PREFLIGHT_"+phase.toUpperCase());
   await sleep(16000);
  }
  need(states.alfa.phase===states.beta.phase,"PARTIAL_SCENARIO_STATE_NO_RETRY");
  const phase=states.alfa.phase;
  if(phase==="applied"){console.log("ALREADY_APPLIED_READBACK 2/2; no business writes or new certification");return;}
  need(phase!=="absent"||env.prepare,"PREPARE_OPT_IN_REQUIRED");
  if(phase==="absent"){
   for(const [name,f] of Object.entries(SCENARIOS)){
    const x=states[name],school=env.config[name];
    const admin=await browserSession(browser,f,school,"admin_escola",access);sessions.push(admin.context);
    x.ids.anchor=await createClass(admin,x.reader,f,f.anchor);
    x.ids.target=await createClass(admin,x.reader,f,f.target);
    admin.ids=x.ids;
    await prepareFixture(x.reader,admin,access,f,x.ids);
    await closeBrowserSession(admin.context,access);
    console.log("PASS "+name+" isolated preparation");
    await sleep(16000);
   }
  }
  if(!env.confirm){console.log("READY 2/2 isolated prepared fixtures; no joint confirmation");return;}
  // Revalidate both seeds again before any confirmation request.
  for(const [name,f] of Object.entries(SCENARIOS))assertPrepared(f,await stateOf(states[name].reader,f,states[name].ids));
  for(const [name,f] of Object.entries(SCENARIOS)){
   const x=states[name],school=env.config[name];
   const session=await browserSession(browser,f,school,f.role,access);sessions.push(session.context);
   session.ids=x.ids;
   const result=await confirmFixture(x.reader,session,access,f,x.ids,x.slotMap);
   console.log("PASS "+name+"/"+f.role+" preview+confirm+official+draft+stale denial proof "+result.proof);
   await closeBrowserSession(session.context,access);
   await sleep(16000);
  }
  console.log("Joint authenticated write certification: 2/2 real director scenarios passed");
 }finally{
  for(const s of sessions)await closeBrowserSession(s,access);
  for(const r of readers)await r.close().catch(()=>{});
  await browser.close();
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(e=>{console.error("Joint QA stopped: "+(e instanceof QA?e.code:"SAFE_STOP_TRANSPORT_OR_UI"));process.exitCode=1;});
