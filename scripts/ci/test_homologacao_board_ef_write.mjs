import test from "node:test";
import assert from "node:assert/strict";
import {APP} from "./homologacao_qa.mjs";
import {FIXTURE as f} from "./homologacao_draft_write.mjs";
import {E,hist,efGuard,exactAfternoon,provisionAfternoon,restoreAfternoon} from "./homologacao_board_ef_write.mjs";
import {F as publishedFixture,PLAN as publishedPlan} from "./homologacao_publish_write.mjs";
const busy="08600000-0000-4000-8000-000000000701",free="08600000-0000-4000-8000-000000000702",actor="08600000-0000-4000-8000-000000000703",rev="a".repeat(32),endpoint=APP+"/api/escolas/"+f.school_id+"/horarios/quadro";
const scope={school:f.school_id,actor,role:"secretaria",ids:{anchor:E.V,target:E.X},periods:{busy,free,ids:[busy,free]},draftIds:new Map()};
const row=(slot,subject=E.subject)=>({slot_id:slot,disciplina_id:subject,professor_id:E.teacher,sala_id:null,aula_conjunta_turma_id:null});
const b=(t,items,mode="draft")=>({turma_id:t,ano_letivo_id:f.year,expected_actor_id:actor,expected_school_id:f.school_id,expected_revision:rev,items,mode});
const i=(phase,t)=>({url:endpoint,method:"POST",phase,turma:t,revision:rev,used:false});
const base=["131","132","133"].map(n=>row("08600000-0000-4000-8000-000000001"+n,f.subject));
test("authorized exact synthetic afternoon move and reference restore",()=>{
 for(const role of ["diretor","diretor_pedagogico","admin_financeiro","secretaria"]){ assert.equal(efGuard({...scope,role},"POST",endpoint,b(E.V,[row(free)]),i("move",E.V)),true); assert.equal(efGuard({...scope,role},"POST",endpoint,b(E.V,[row(busy)]),i("undo",E.V)),true); }
 assert.equal(efGuard(scope,"POST",endpoint,b(E.X,[...base,row(busy)],"publish"),i("reference-publish",E.X)),true);
 assert.equal(efGuard(scope,"POST",endpoint,b(E.X,base,"publish"),i("restore-publish",E.X)),true);
});
test("reject writes outside planned roles, phase, fixture, exact slot and revision",()=>{
 const good=b(E.V,[row(free)]),intent=i("move",E.V);
 for(const [s,p,k] of [[{...scope,school:"other"},good,intent],[{...scope,role:"professor"},good,intent],[scope,{...good,turma_id:E.W},intent],[scope,{...good,expected_revision:"b".repeat(32)},intent],[scope,{...good,mode:"publish"},intent],[scope,b(E.V,[row(busy)]),intent],[scope,b(E.V,[{...row(free),aula_conjunta_turma_id:E.X}]),intent],[scope,good,{...intent,used:true}],[scope,b(E.X,[...base,row(free)],"publish"),i("reference-publish",E.X)],[{...scope,role:"diretor"},b(E.X,base,"publish"),i("restore-publish",E.X)]])assert.equal(efGuard(s,"POST",endpoint,p,k),false);
});

test("retire only the three exact afternoon periods after scoped cleanup",()=>{
 const other="08600000-0000-4000-8000-000000000704";
 const previous=[[busy,2,1,"13:00:00","13:45:00"],[free,2,2,"13:45:00","14:30:00"],[other,4,1,"13:00:00","13:45:00"]].map(([id,dia_semana,ordem,inicio,fim])=>({id,dia_semana,ordem,inicio,fim,turno_id:"tarde",is_intervalo:false}));
 const s={...scope,role:"admin_escola",actor:f.admin,periods:{busy,free,ids:[busy,free,other],previous}},url=APP+"/api/escolas/"+f.school_id+"/horarios/slots",intent={url,method:"POST",phase:"retire-slots",turma:E.V,used:false},payload={slots:[],previous_slots:previous,replace_days:true};
 assert.equal(efGuard(s,"POST",url,payload,intent),true);
 assert.equal(efGuard(s,"POST",url,{...payload,previous_slots:previous.slice(0,2)},intent),false);
 const bad=[{...previous[0],turno_id:"matinal"},...previous.slice(1)];
 assert.equal(efGuard({...s,periods:{...s.periods,previous:bad}},"POST",url,{...payload,previous_slots:bad},intent),false);
 assert.equal(efGuard({...s,role:"secretaria"},"POST",url,payload,intent),false);
});

const exactRows=()=>[[busy,2,1,"13:00:00","13:45:00"],[free,2,2,"13:45:00","14:30:00"],["08600000-0000-4000-8000-000000000704",4,1,"13:00:00","13:45:00"]].map(([id,dia_semana,ordem,inicio,fim])=>({id,dia_semana,ordem,inicio,fim,turno_id:"tarde",is_intervalo:false,retired_at:null}));
test("recover exact three periods when append committed but response was lost",async()=>{
 let rows=[],retired=null;const state={attempted:false,confirmed:null};
 const read=async()=>rows,append=async()=>{rows=exactRows();throw Error("response lost")};
 await assert.rejects(provisionAfternoon(state,read,append),/response lost/);
 assert.equal(state.attempted,true);assert.equal(state.confirmed,null);
 assert.equal(await restoreAfternoon(state,read,async p=>{retired=p;rows=[]}),"retired");
 assert.deepEqual(retired,exactAfternoon(exactRows()));assert.equal(rows.length,0);
});
test("recover exact three periods when confirmation read failed",async()=>{
 let rows=[],reads=0,retired=null;const state={attempted:false,confirmed:null};
 const read=async()=>{if(++reads===2)throw Error("confirmation interrupted");return rows};
 await assert.rejects(provisionAfternoon(state,read,async()=>{rows=exactRows()}),/confirmation interrupted/);
 assert.equal(state.attempted,true);assert.equal(state.confirmed,null);
 assert.equal(await restoreAfternoon(state,read,async p=>{retired=p;rows=[]}),"retired");
 assert.deepEqual(retired,exactAfternoon(exactRows()));
});
test("never retire pre-existing, partial, extra, wrong time or morning slots",async()=>{
 const existing={attempted:false,confirmed:null};let calls=0;
 await assert.rejects(provisionAfternoon(existing,async()=>exactRows(),async()=>{calls++}),/NOT_EMPTY/);
 assert.equal(await restoreAfternoon(existing,async()=>{throw Error("must not read")},async()=>{calls++}),"not-attempted");
 assert.equal(calls,0);
 for(const bad of [exactRows().slice(0,2),[...exactRows(),{...exactRows()[0],id:actor}],[{...exactRows()[0],inicio:"13:05:00"},...exactRows().slice(1)],[{...exactRows()[0],turno_id:"matinal"},...exactRows().slice(1)],[exactRows()[0],exactRows()[0],exactRows()[2]]]){
   await assert.rejects(restoreAfternoon({attempted:true,confirmed:null},async()=>bad,async()=>{calls++}),/BASELINE_DIFFERENT/);
 }
 assert.equal(calls,0);
});
test("if append was refused, empty remains empty; if confirmed identities changed, stop",async()=>{
 const state={attempted:false,confirmed:null};let calls=0;
 await assert.rejects(provisionAfternoon(state,async()=>[],async()=>{throw Error("server refused")}),/server refused/);
 assert.equal(await restoreAfternoon(state,async()=>[],async()=>{calls++}),"already-empty");
 const old=exactAfternoon(exactRows()),changed=[{...exactRows()[0],id:actor},...exactRows().slice(1)];
 await assert.rejects(restoreAfternoon({attempted:true,confirmed:old},async()=>changed,async()=>{calls++}),/IDENTITY_CHANGED/);
 assert.equal(calls,0);
});
test("retirement is not retried on refusal or if active slots remain",async()=>{
 let calls=0;const state={attempted:true,confirmed:exactAfternoon(exactRows())};
 await assert.rejects(restoreAfternoon(state,async()=>exactRows(),async()=>{calls++;throw Error("server refused retirement")}),/server refused retirement/);
 assert.equal(calls,1);
 await assert.rejects(restoreAfternoon(state,async()=>exactRows(),async()=>{calls++}),/STILL_ACTIVE/);
 assert.equal(calls,2);
});

test("restoration preserves published X teacher, rejects the unrelated V/W teacher",()=>{
 assert.equal(E.teacher,publishedFixture.teacher);assert.notEqual(E.teacher,f.teacher);
 assert.deepEqual(hist,base);
 const wrong=base.map(x=>({...x,professor_id:f.teacher}));
 assert.equal(efGuard(scope,"POST",endpoint,b(E.X,wrong,"publish"),i("restore-publish",E.X)),false);
 assert.equal(efGuard(scope,"POST",endpoint,b(E.V,[{...row(free),professor_id:f.teacher}]),i("move",E.V)),false);
});
