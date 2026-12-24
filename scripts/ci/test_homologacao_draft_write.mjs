import test from "node:test";
import assert from "node:assert/strict";
import {guard,FIXTURE as f,SLOTS,DRAFT_ROLES,rosterAction,qaPhase,openFixtureBoard,wireRow,draftIntentDiagnostic,footerUndoControl} from "./homologacao_draft_write.mjs";
import {APP} from "./homologacao_qa.mjs";
const a="f0000000-0000-4000-8000-000000000001",b="f0000000-0000-4000-8000-000000000002",v="f0000000-0000-4000-8000-000000000003",actor="f0000000-0000-4000-8000-000000000004";
const scope={school:f.school_id,role:"diretor_pedagogico",actor,ids:{anchor:a,target:b},testDrafts:new Map()};
const board=APP+"/api/escolas/"+f.school_id+"/horarios/quadro",joint=APP+"/api/escolas/"+f.school_id+"/horarios/aulas-partilhadas";
const body={turma_id:a,ano_letivo_id:f.year,expected_revision:"a".repeat(32),expected_actor_id:actor,expected_school_id:f.school_id,items:[{slot_id:SLOTS.origin,disciplina_id:f.subject,professor_id:f.teacher,sala_id:null,aula_conjunta_turma_id:null}],mode:"draft"};
const intent=(method,url,b)=>({method,url,body:b,used:false});
const check=(s,m,u,p,i=intent(m,u,p))=>guard(s,m,u,p,i);
test("exact draft allowed; publication and mismatched actor or class never allowed",()=>{
 assert.deepEqual(DRAFT_ROLES,["diretor","diretor_pedagogico","admin_financeiro","secretaria"]);
 for(const role of DRAFT_ROLES)assert.equal(check({...scope,role},"POST",board,body),true,role);
 for(const role of ["professor","aluno","admin_escola"])assert.equal(check({...scope,role},"POST",board,body),false,role);
 for(const p of [{...body,mode:"publish"},{...body,turma_id:v},{...body,expected_actor_id:v},{...body,expected_school_id:v},{...body,expected_revision:"bad"},{...body,items:[{...body.items[0],slot_id:v}]}])assert.equal(check(scope,"POST",board,p),false);
 assert.equal(check({...scope,school:v},"POST",board,body),false);
 assert.equal(check(scope,"POST",board.replace(APP,"https://app.klasse.ao"),body),false);
 assert.equal(check(scope,"POST",board,body,{...intent("POST",board,body),used:true}),false);
 assert.equal(check(scope,"POST",board,{...body,items:[]},intent("POST",board,body)),false);
});
test("only two exact draft revisions and the dedicated peer may join; no publish",()=>{
 const p={acao:"rascunho_juntar",expected_school_id:f.school_id,expected_actor_id:actor,ano_letivo_id:f.year,turma_id:a,revisoes:{[a]:"a".repeat(32),[b]:"b".repeat(32)},disciplina_id:f.subject,slot_id:SLOTS.origin,sala_id:null,turmas:[{turma_id:b,from_slot_id:null}]};
 for(const role of DRAFT_ROLES){
  assert.equal(check({...scope,role},"POST",joint,p),true,role);
  const {sala_id,turmas,...common}=p;
  assert.equal(check({...scope,role},"POST",joint,{...common,acao:"rascunho_separar",turma_id:b}),true,role);
 }
 for(const role of ["professor","aluno","admin_escola"])assert.equal(check({...scope,role},"POST",joint,p),false,role);
 for(const x of [{...p,acao:"rascunho_publicar"},{...p,turmas:[{turma_id:v,from_slot_id:null}]},{...p,revisoes:{...p.revisoes,[v]:"c".repeat(32)}},{...p,sala_id:v}])assert.equal(check(scope,"POST",joint,x),false);
});
test("cleanup requires the verified test draft ID, exact tenant and admin",()=>{
 const admin={...scope,role:"admin_escola",actor:f.admin,testDrafts:new Map([[a,v]])};
 const url=board+"?"+new URLSearchParams({turma_id:a,versao_id:v,ano_letivo_id:f.year});
 assert.equal(check(admin,"DELETE",url,undefined),true);
 assert.equal(check(scope,"DELETE",url,undefined),false);
 assert.equal(check({...admin,testDrafts:new Map()},"DELETE",url,undefined),false);
 assert.equal(check(admin,"DELETE",url.replace("versao_id="+v,"versao_id="+b),undefined),false);
});

test("roster matches the three real editor actions but never read-only or unrelated buttons",()=>{
 for(const label of ["Continuar","Editar horário","Montar horário"])assert.equal(rosterAction.test(label),true);
 for(const label of ["Ver estado","Continuar outra turma","Publicar horário"])assert.equal(rosterAction.test(label),false);
});
test("fixture navigation rejects unknown classes and emits only fixed diagnostic codes",async()=>{
 await assert.rejects(openFixtureBoard({ids:{anchor:a,target:b}},v,f),/ROSTER_OUTSIDE_FIXTURE/);
 await assert.rejects(qaPhase("ROSTER_ACTION",async()=>{const e=Error("arbitrary private page content");e.name="TimeoutError";throw e;}),/ROSTER_ACTION_TIMEOUT/);
 assert.equal(await qaPhase("ROSTER_ACTION",async()=>42),42);
});

test("new cell payload omits optional joint pointer; exact intent remains mandatory",()=>{
 for(const role of DRAFT_ROLES){
  const s={...scope,role};
  for(const slot of Object.values(SLOTS)){
   const fresh={...body,items:[wireRow(slot)]},persisted={...body,items:[{...wireRow(slot),aula_conjunta_turma_id:null}]};
   assert.equal(check(s,"POST",board,fresh),true);
   assert.equal(check(s,"POST",board,persisted),true);
   assert.equal(check(s,"POST",board,fresh,intent("POST",board,persisted)),false);
   for(const item of [{...wireRow(slot),aula_conjunta_turma_id:b},{...wireRow(slot),sala_id:v},{...wireRow(slot),professor_id:v},{...wireRow(slot),extra:true}])assert.equal(check(s,"POST",board,{...body,items:[item]}),false);
  }
 }
 const actual={...body,items:[wireRow(SLOTS.origin)]};
 const d=draftIntentDiagnostic(actual,body,false);
 assert.equal(d.jointPointerPresent,false);assert.equal(d.jointPointerExpected,true);assert.equal(d.firstItem.aula_conjunta_turma_id,false);
 assert.equal(d.firstItem.slot_id,true);assert.equal(d.fields.expected_actor_id,true);
 assert.ok(!JSON.stringify(d).includes(actor));assert.ok(!JSON.stringify(d).includes(f.teacher));
});

test("undo is scoped to the persistent footer, never the duplicate contextual button",async()=>{
 let matches=1;const calls=[];
 const target={count:async()=>matches};
 const editor={locator:selector=>{calls.push(selector);return {getByRole:(role,opts)=>{calls.push(role,opts);return {filter:opts=>{calls.push(opts);return target;}}}};}};
 assert.equal(await footerUndoControl(editor),target);
 assert.deepEqual(calls,["footer","button",{name:"Desfazer",exact:true},{visible:true}]);
 for(const n of [0,2]){matches=n;await assert.rejects(footerUndoControl(editor),/UNDO_FOOTER_CONTROL_NOT_UNIQUE/);}
});
