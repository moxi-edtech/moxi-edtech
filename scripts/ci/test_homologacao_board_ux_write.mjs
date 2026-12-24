import test from "node:test";
import assert from "node:assert/strict";
import {APP} from "./homologacao_qa.mjs";
import {FIXTURE as f} from "./homologacao_draft_write.mjs";
import {F,TIMES,PHASES,uxGuard} from "./homologacao_board_ux_write.mjs";
const actor="00000000-0000-4000-8000-000000000001",rev="a".repeat(32),board=APP+"/api/escolas/"+f.school_id+"/horarios/quadro";
const scope={school:f.school_id,actor,role:"diretor",ids:{anchor:F.anchor,target:F.target},testDrafts:new Map()};
const admin={...scope,actor:f.admin,role:"admin_escola"};
const row=slot_id=>({slot_id,disciplina_id:F.subject,professor_id:F.teacher,sala_id:null});
const payload=(phase,s=scope)=>({turma_id:F.anchor,ano_letivo_id:f.year,expected_revision:rev,expected_actor_id:s.actor,expected_school_id:f.school_id,items:PHASES[phase].map(row),mode:"draft"});
const intent=(phase,url=board,method="POST")=>({phase,url,method,revision:rev,used:false});
test("UX guard permits only each predetermined scoped draft set, with nullable pointer",()=>{
 for(const role of ["diretor","diretor_pedagogico","secretaria","admin_financeiro"])for(const p of ["place","fill","undo","repeat","relocate"]){
  const s={...scope,role},b=payload(p,s);
  assert.equal(uxGuard(s,"POST",board,b,intent(p)),true);
  assert.equal(uxGuard(s,"POST",board,{...b,items:b.items.map(i=>({...i,aula_conjunta_turma_id:null})).reverse()},intent(p)),true);
  assert.equal(uxGuard(s,"POST",board,{...b,items:[...b.items,row(TIMES.clash)]},intent(p)),false);
 }
});
test("UX guard rejects foreign tenant/class/actor, wrong revision, publication, joint, arbitrary fields, other role and reused intents",()=>{
 const b=payload("place");
 for(const extra of [{turma_id:F.target},{expected_actor_id:f.admin},{expected_school_id:actor},{expected_revision:"b".repeat(32)},{mode:"publish"},{items:[{...row(TIMES.tue),unknown:true}]},{items:[{...row(TIMES.tue),aula_conjunta_turma_id:F.target}]},{items:[row(TIMES.clash)]},{unexpected:true}])assert.equal(uxGuard(scope,"POST",board,{...b,...extra},intent("place")),false);
 assert.equal(uxGuard({...scope,role:"professor"},"POST",board,b,intent("place")),false);
 assert.equal(uxGuard(scope,"POST",board,b,{...intent("place"),used:true}),false);
 assert.equal(uxGuard(scope,"POST",board+"?x=1",b,intent("place",board+"?x=1")),false);
 assert.equal(uxGuard(scope,"POST",board,b,intent("unknown")),false);
 assert.equal(uxGuard(scope,"POST",board,payload("seed-clash"),intent("seed-clash")),false);
 assert.equal(uxGuard(admin,"POST",board,payload("seed-clash",admin),intent("seed-clash")),true);
 assert.equal(uxGuard(admin,"POST",board,payload("place",admin),intent("place")),false);
});
test("setup and cleanup strictly identify the only QA assignment and recorded draft",()=>{
 const assign=APP+"/api/escolas/"+f.school_id+"/turmas/"+F.anchor+"/atribuir-professor";
 const remove=APP+"/api/secretaria/turmas/"+F.anchor+"/disciplinas/"+F.subject+"?escola_id="+f.school_id;
 const ap={curso_matriz_id:F.matrix,professor_id:F.teacher};
 assert.equal(uxGuard(admin,"POST",assign,ap,intent("assign",assign)),true);
 assert.equal(uxGuard(admin,"POST",assign,{...ap,curso_matriz_id:f.anchorMatrix},intent("assign",assign)),false);
 assert.equal(uxGuard(scope,"POST",assign,ap,intent("assign",assign)),false);
 const rp={scope:"subject",professor_anterior_id:F.teacher};
 assert.equal(uxGuard(admin,"DELETE",remove,rp,intent("remove",remove,"DELETE")),true);
 const v=actor,url=board+"?"+new URLSearchParams({turma_id:F.anchor,versao_id:v,ano_letivo_id:f.year});
 assert.equal(uxGuard(admin,"DELETE",url,undefined,intent("cleanup",url,"DELETE")),false);
 assert.equal(uxGuard({...admin,testDrafts:new Map([[F.anchor,v]])},"DELETE",url,undefined,intent("cleanup",url,"DELETE")),true);
});