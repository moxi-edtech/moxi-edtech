import test from "node:test";
import assert from "node:assert/strict";
import {SCENARIOS,assertClass,assertPrepared,assertApplied,valid45,validatePreview,exactCreationPayload,safeAppRequest,validateContext,canonicalCreationRequest,safePhaseCode,MATRIX_FIXTURES,assertOffers,creationPayload,lookup,assertEmpty,RESUME_ALFA,assertKnownResume,choosePhase,assertGrid} from "./homologacao_joint_write.mjs";
import {ROLES,CLASS_FIXTURES,APP} from "./homologacao_qa.mjs";
const id=n=>"08600000-0000-4000-8000-"+String(n).padStart(12,"0");
const rev="a".repeat(32);
const fixture=f=>{
 const ids={anchor:id(9901),target:id(9902)};
 const item=(slot_id,disciplina_id,professor_id=null,aula_conjunta_turma_id=null)=>({id:id(9999),slot_id,disciplina_id,professor_id,sala_id:null,aula_conjunta_turma_id});
 const initial={anchorId:ids.anchor,targetId:ids.target,anchorOwner:f.teacher,targetOwner:null,
 anchorVersions:[{id:id(9911),status:"publicada",items:f.jointSlots.map(s=>item(s,f.subject,f.teacher))}],
 targetVersions:[{id:id(9912),status:"publicada",items:[...f.oldSlots.map(s=>item(s,f.subject)),...f.jointSlots.map((s,i)=>item(s,f.blockers[i]))]},
 {id:id(9913),status:"draft",items:[...f.jointSlots.map(s=>item(s,f.subject)),item(f.draftSlot,f.unrelated)]}]};
 const applied=structuredClone(initial);applied.targetOwner=f.teacher;applied.targetVersions[0].status="arquivada";
 const joint=f.jointSlots.map(s=>item(s,f.subject,f.teacher,ids.anchor));
 applied.targetVersions[1].items=[...joint,applied.targetVersions[1].items[3]];
 applied.targetVersions.push({id:id(9914),status:"publicada",items:[...joint,...f.oldSlots.map((s,i)=>item(s,f.blockers[i]))]});
 const slots=new Map([...f.jointSlots,...f.oldSlots,f.draftSlot].map(s=>[s,{turno_id:"matinal",retired_at:null,is_intervalo:false,inicio:"07:30",fim:"08:15"}]));
 return {ids,initial,applied,slots};
};
for(const [name,f] of Object.entries(SCENARIOS)){
test(name+" exact class identity rejects foreign and long periods",()=>{
 const spec=f.anchor, row={id:id(9999),escola_id:f.school_id,ano_letivo_id:f.year,session_id:f.year,curso_id:spec.course,classe_id:spec.grade,classe_num:f.grade,turma_codigo:null,turma_code:null,ano_letivo:2026,sala:null,opcoes_curriculares_turma:{},nome:f.grade+"ª Classe — Turma "+spec.letter,letra:spec.letter,turno:"M",status_validacao:"ativo",status_fecho:"ABERTO",capacidade_maxima:30,regime_docencia:"pluridocencia",tempo_lectivo_minutos:45,is_classe_exame:false};
 assert.equal(assertClass(row,f,spec),row.id);
 for(const [key,value] of Object.entries({escola_id:id(9099),classe_num:13,turma_codigo:"OTHER",tempo_lectivo_minutos:50,status_validacao:"draft",ano_letivo_id:id(1030)}))assert.throws(()=>assertClass({...row,[key]:value},f,spec),/CLASS_SCOPE/);
});
test(name+" exact payload and scoped API rejects unauthorized mutation",()=>{
 const spec=f.anchor, payload=creationPayload(f,spec);
 assert(exactCreationPayload(f,spec,payload));
 assert(!exactCreationPayload(f,spec,{...payload,curso_id:id(9999)}));
 assert(!exactCreationPayload(f,spec,{...payload,unexpected:true}));
 assert(!exactCreationPayload(f,{...spec,letter:"X"},payload));
 const pagePath=APP+"/api/escolas/"+f.school_id+"/turmas";
 assert(canonicalCreationRequest(f,"admin_escola",spec,pagePath,"POST",payload));
 assert(!canonicalCreationRequest(f,f.role,spec,pagePath,"POST",payload));
 assert(!canonicalCreationRequest(f,"admin_escola",spec,pagePath+"?other=1","POST",payload));
 assert(!canonicalCreationRequest(f,"admin_escola",spec,pagePath,"GET",payload));
 assert(!canonicalCreationRequest(f,"admin_escola",spec,pagePath.replace(f.school_id,id(9999)),"POST",payload));
 assert(!canonicalCreationRequest(f,"admin_escola",spec,pagePath,"POST",{...payload,classe_id:id(9999)}));
 assert(!canonicalCreationRequest(f,"admin_escola",spec,pagePath,"POST",{...payload,turma_codigo:spec.code}));
 const creationSession={f,role:"admin_escola",creating:spec,ids:null};
 const relative="/api/escolas/"+f.school_id+"/turmas";
 assert(safeAppRequest(creationSession,"POST",relative,payload));
 assert(!safeAppRequest({...creationSession,creating:null},"POST",relative,payload));
 assert(!safeAppRequest({...creationSession,role:f.role},"POST",relative,payload));
 assert(!safeAppRequest(creationSession,"POST",relative,{...payload,ano_letivo_id:id(9999)}));
 const {ids}=fixture(f);
 const session={f,ids,role:f.role,confirmation:rev};
 const route="/api/escolas/"+f.school_id+"/turmas/"+ids.target+"/atribuir-professor";
 const body={curso_matriz_id:f.targetMatrix,professor_id:f.teacher,apenas_verificar_conflito:true};
 assert(safeAppRequest(session,"POST",route,body));
 assert(safeAppRequest(session,"POST",route,{curso_matriz_id:f.targetMatrix,professor_id:f.teacher,confirmacao_ajuste_conjunto:rev}));
 assert(!safeAppRequest(session,"POST",route,{...body,professor_id:id(9922)}));
 assert(!safeAppRequest(session,"POST",route.replace(ids.target,ids.anchor),body));
 assert(!safeAppRequest(session,"POST",route.replace(f.school_id,id(9999)),body));
 assert(!safeAppRequest({...session,role:"professor"},"POST",route,body));
 assert(!safeAppRequest({...session,confirmation:null},"POST",route,{curso_matriz_id:f.targetMatrix,professor_id:f.teacher,confirmacao_ajuste_conjunto:rev}));
 assert(!safeAppRequest(session,"POST","https://app.klasse.ao"+route,body));
});
test(name+" prepared & published state, preserve exact unrelated draft and old version",()=>{
 const {initial,applied,slots}=fixture(f);
 const before=assertPrepared(f,initial);
 assert.match(assertApplied(f,applied,slots,before).proof,/^[0-9a-f]{64}$/);
 assert.throws(()=>assertPrepared(f,{...initial,targetOwner:f.teacher}),/FIRST_ASSIGNMENT_SCOPE_CHANGED/);
 const relocated=structuredClone(applied);relocated.targetVersions[1].items[3].id=id(9866);
 assert.throws(()=>assertApplied(f,relocated,slots,before),/UNRELATED_DRAFT_ROW_CHANGED/);
 const extra=structuredClone(applied);extra.targetVersions[2].items[0].aula_conjunta_turma_id=id(8888);
 assert.throws(()=>assertApplied(f,extra,slots,before),/JOINT_OFFICIAL_OR_DRAFT_MISMATCH/);
 const late=new Map(slots);late.set(f.jointSlots[0],{...late.get(f.jointSlots[0]),fim:"08:20"});
 assert.throws(()=>assertApplied(f,applied,late,before),/OFFICIAL_CLOCK_OR_COLLISION/);
});
test(name+" only real three-slot exact-tenant coordinated plan accepted",()=>{
 const {ids}=fixture(f);
 const times=["07:30","08:20","09:10"],ends=["08:15","09:05","09:55"];
 const r={status:409,body:{ok:false,code:"TIMETABLE_CONFLICT",aula_conjunta:f.jointSlots.map((slot_id,i)=>({slot_id,peer_turma_id:ids.anchor,versao:"draft",publish_revision:rev,dia:1,inicio:times[i],fim:ends[i]})),ajuste_conjunto:{confirmation:rev,alteracoes:times.map(inicio_antes=>({turma:f.grade+"ª Classe — Turma "+f.target.letter,dia_antes:1,inicio_antes,operacao:"mover"}))}}};
 assert.equal(validatePreview(f,ids,r),rev);
 const foreign=structuredClone(r);foreign.body.aula_conjunta[0].peer_turma_id=id(9922);
 assert.throws(()=>validatePreview(f,ids,foreign),/PREVIEW_WRONG_JOINT_SCOPE/);
 const fewer=structuredClone(r);fewer.body.aula_conjunta.pop();
 assert.throws(()=>validatePreview(f,ids,fewer),/EXPECTED_COORDINATED_PREVIEW_MISSING/);
});
}
test("explicit protected-main opt-in and stage public key only",()=>{
 const cfg=Object.fromEntries(Object.entries(SCENARIOS).map(([name,f],i)=>[name,{school_id:f.school_id,slug:f.slug,student_id:id(9680+i),class_ids:Object.keys(CLASS_FIXTURES[name]),accounts:Object.fromEntries(ROLES.map((role,j)=>[role,{email:"qa."+name+"."+role+"@classe.invalid",password:"test-only-distinct-"+i+"-"+j}]))}]));
 const fake=payload=>"eyJhbGciOiJub25lIn0."+Buffer.from(JSON.stringify(payload)).toString("base64url")+".test";
 const env={GITHUB_REPOSITORY:"moxi-edtech/moxi-edtech",GITHUB_REF:"refs/heads/main",GITHUB_EVENT_NAME:"workflow_dispatch",KLASSE_CF_TARGET:"homologacao",PREPARE_JOINT:"true",CONFIRM_JOINT:"false",QA_PUBLIC_SUPABASE_KEY:fake({role:"anon",ref:"hjmcxqchhqrjxdwrootk",exp:Math.floor(Date.now()/1000)+3600}),KLASSE_HOMOLOGACAO_ACCESS_CLIENT_ID:"test",KLASSE_HOMOLOGACAO_ACCESS_CLIENT_SECRET:"test",KLASSE_QA_ACCOUNTS_JSON:JSON.stringify(cfg)};
 assert.equal(validateContext(env).prepare,true);
 for(const patch of [{GITHUB_REF:"refs/heads/feature"},{GITHUB_EVENT_NAME:"pull_request"},{KLASSE_CF_TARGET:"production"},{PREPARE_JOINT:"false"},{SUPABASE_SERVICE_ROLE_KEY:"forbidden"},{QA_PUBLIC_SUPABASE_KEY:fake({role:"anon",ref:"production",exp:Math.floor(Date.now()/1000)+3600})}])assert.throws(()=>validateContext({...env,...patch}));
 assert(valid45({turno_id:"matinal",retired_at:null,is_intervalo:false,inicio:"07:30:00",fim:"08:15:00"}));
 assert(!valid45({turno_id:"matinal",retired_at:null,is_intervalo:false,inicio:"07:30",fim:"08:20"}));
});

test("transport diagnostic never leaks the underlying error",()=>{
 const sensitive=new Error("secret-cookie-user-password");
 sensitive.name="TimeoutError";
 assert.equal(safePhaseCode("CLASS_MODAL",sensitive),"CLASS_MODAL_TIMEOUT");
 assert.equal(safePhaseCode("LOGIN_NAV",new Error("private token")),"LOGIN_NAV_FAILED");
});

test("every created class requires the full exact active published matrix; missing, duplicate or foreign rows denied",()=>{
 for(const f of Object.values(SCENARIOS))for(const spec of [f.anchor,f.target]){
  const expected=MATRIX_FIXTURES[spec.grade];
  const fixture=expected.ids.map((curso_matriz_id,i)=>({id:id(9700+i),curso_matriz_id,professor_id:null}));
  assert.equal(assertOffers(spec,fixture).length,expected.ids.length);
  assert.throws(()=>assertOffers(spec,fixture.slice(1)),/FIXTURE_CANONICAL_MATRIX_MISMATCH/);
  assert.throws(()=>assertOffers(spec,[...fixture.slice(1),fixture[1]]),/FIXTURE_CANONICAL_MATRIX_MISMATCH/);
  assert.throws(()=>assertOffers(spec,[...fixture.slice(1),{id:id(9944),curso_matriz_id:id(9945)}]),/FIXTURE_CANONICAL_MATRIX_MISMATCH/);
 }
});

test("fixture lookup denies generated-code collision and duplicate tuple without any write",async()=>{
 const f=SCENARIOS.alfa,spec=f.anchor;
 const r1={read:async(table,select,filters)=>{assert.equal(table,"turmas");return filters.or?[{id:id(9991)}]:[];}};
 await assert.rejects(()=>lookup(r1,f,spec),/FIXTURE_CODE_ALREADY_EXISTS/);
 const r2={read:async(table,select,filters)=>filters.or?[]:filters.letra?[{id:id(9991)}]:[{id:id(9992)}]};
 await assert.rejects(()=>lookup(r2,f,spec),/DUPLICATE_FIXTURE_TUPLE/);
});
test("exact offering readback also rejects lesson history and attendance",async()=>{
 const f=SCENARIOS.beta,spec=f.anchor;
 const offers=MATRIX_FIXTURES[spec.grade].ids.map((curso_matriz_id,i)=>({id:id(9500+i),curso_matriz_id,professor_id:null}));
 const calls=[];
 const reader={read:async(table,select,filters)=>{
  calls.push(table);
  if(table==="turma_disciplinas")return offers;
  if(table==="aulas"){assert(filters.turma_disciplina_id.includes(offers[0].id));return [{id:id(9599)}];}
  if(table==="frequencias"){assert.equal(filters.aula_id,"in.("+id(9599)+")");return [{id:id(9598)}];}
  return [];
 }};
 await assert.rejects(()=>assertEmpty(reader,f,id(9999),spec),/FIXTURE_HAS_ATTENDANCE/);
 assert(calls.includes("matriculas")&&calls.includes("avaliacoes")&&calls.includes("frequencias"));
});

test("known Alfa partial resume skips duplicate class/assignment and rejects every other mixed state",()=>{
 const f=SCENARIOS.alfa;
 const state={anchorId:RESUME_ALFA.anchor,targetId:RESUME_ALFA.target,anchorOwner:f.teacher,targetOwner:null,anchorVersions:[],targetVersions:[]};
 assert(assertKnownResume(f,state));
 assert.equal(choosePhase("known_resume","absent"),"resume");
 assert.equal(choosePhase("prepared","prepared"),"prepared");
 assert.equal(choosePhase("applied","applied"),"applied");
 for(const patch of [{anchorId:id(9998)},{targetId:id(9997)},{anchorOwner:null},{targetOwner:f.teacher},{anchorVersions:[{id:id(9981)}]},{targetVersions:[{id:id(9982)}]}])assert.throws(()=>assertKnownResume(f,{...state,...patch}),/UNAPPROVED_PARTIAL_STATE/);
 assert.throws(()=>assertKnownResume(SCENARIOS.beta,state),/UNAPPROVED_PARTIAL_STATE/);
 for(const [a,b] of [["absent","absent"],["known_resume","prepared"],["prepared","absent"],["applied","prepared"]])assert.throws(()=>choosePhase(a,b),/PARTIAL_SCENARIO_STATE_NO_RETRY/);
 const session={f,role:"admin_escola",ids:RESUME_ALFA,preparation:"resume"};
 const route="/api/escolas/"+f.school_id+"/turmas/"+RESUME_ALFA.anchor+"/atribuir-professor",body={curso_matriz_id:f.anchorMatrix,professor_id:f.teacher};
 assert(!safeAppRequest(session,"POST",route,body));
 assert(safeAppRequest({...session,preparation:"fresh"},"POST",route,body));
});
test("corrected canonical grid is exact 30+30 slots and old M or geometry changes are denied",()=>{
 const times=[["07:30:00","08:15:00"],["08:20:00","09:05:00"],["09:10:00","09:55:00"],["10:10:00","10:55:00"],["11:00:00","11:45:00"],["11:50:00","12:35:00"]];
 for(const [name,f] of Object.entries(SCENARIOS)){
  const prefix=name==="alfa"?1100:2100;
  const slots=Array.from({length:5},(_,d)=>times.map(([inicio,fim],i)=>({id:id(prefix+(d+1)*10+i+1),turno_id:"matinal",dia_semana:d+1,ordem:i+1,inicio,fim,retired_at:null,is_intervalo:false,predecessor_id:null}))).flat();
  assert.doesNotThrow(()=>assertGrid(f,slots));
  assert.throws(()=>assertGrid(f,[{...slots[0],turno_id:"M"},...slots.slice(1)]),/GRID_SCOPE_OR_CLOCK/);
  assert.throws(()=>assertGrid(f,[{...slots[0],inicio:"07:31:00",fim:"08:16:00"},...slots.slice(1)]),/GRID_GEOMETRY_CHANGED/);
  assert.throws(()=>assertGrid(f,slots.slice(1)),/GRID_SCOPE_OR_CLOCK/);
 }
});
