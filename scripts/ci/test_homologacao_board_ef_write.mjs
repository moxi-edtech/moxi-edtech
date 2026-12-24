import test from "node:test";
import assert from "node:assert/strict";
import {APP} from "./homologacao_qa.mjs";
import {FIXTURE as f} from "./homologacao_draft_write.mjs";
import {E,efGuard} from "./homologacao_board_ef_write.mjs";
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
