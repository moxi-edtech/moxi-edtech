import test from "node:test";
import assert from "node:assert/strict";
import {F,SPECS,IDENTITY_FIXTURES,parseLifecycle,enrollmentPayload,joinPayload,separationPayload,classifyBoards,verifyAgenda,verifyStudent,requestPolicy} from "./homologacao_lifecycle.mjs";
const uid=n=>"f0000000-0000-4000-8000-"+String(n).padStart(12,"0");
const ids=[uid(1),uid(2),uid(3)],teacher=uid(4),rev="a".repeat(32),group=uid(5);
const base={alfa:{accounts:{diretor:{password:"existing distinct safe"}}}};
const accounts=Object.fromEntries(["professor","aluno-s","aluno-t","aluno-u"].map((k,i)=>[k,{email:"qa.alfa.lifecycle."+k+"@classe.invalid",password:"fixture-password-"+(i+1),...IDENTITY_FIXTURES[k]}]));
const clone=x=>structuredClone(x);
test("secret exact names, disjoint identity and passwords, no arbitrary school",()=>{
 assert.deepEqual(parseLifecycle(JSON.stringify(accounts),base),accounts);
 for(const patch of [a=>a.professor.email="someone@example.com",a=>a["aluno-s"].user_id=a.professor.user_id,a=>a["aluno-s"].password=a.professor.password,a=>a.school_id=uid(9),a=>a.professor.record_id=F.admin,a=>a.professor.record_id=uid(500)]){
  const a=clone(accounts);patch(a);assert.throws(()=>parseLifecycle(JSON.stringify(a),base));
 }
});
test("canonical three classes and joins retain matrix and exact actors",()=>{
 assert.equal(new Set(SPECS.map(s=>s.letter)).size,3);assert.equal(SPECS[0].course,SPECS[2].course);assert.notEqual(SPECS[0].course,SPECS[1].course);
 assert.equal(enrollmentPayload(SPECS[1],ids[1],uid(12)).classe_id,SPECS[1].grade);
 assert.throws(()=>enrollmentPayload({...SPECS[1]},ids[1],uid(12)));
 const boards=[{revision:rev},{revision:rev},{revision:rev}];
 assert.deepEqual(joinPayload(F.actors.diretor,ids,boards,1).tempos.map(x=>x.secondary_from_slot_id),SPECS[1].slots);
 assert.deepEqual(joinPayload(F.actors.diretor_pedagogico,ids,boards,2).tempos.map(x=>x.secondary_from_slot_id),SPECS[2].slots);
 assert.throws(()=>joinPayload(F.actors.diretor,ids,boards,2));
 assert.throws(()=>joinPayload(F.actors.diretor,[ids[0],ids[0],ids[2]],boards,1));
});
test("partial/unknown board stops; genuine prepared only",()=>{
 assert.equal(classifyBoards([[],[],[]],teacher),"empty");
 const states=SPECS.map(s=>[{status:"publicada",items:s.slots.map(slot_id=>({slot_id,disciplina_id:F.subject,professor_id:teacher,sala_id:null,aula_conjunta_turma_id:null}))}]);
 assert.equal(classifyBoards(states,teacher),"prepared");
 assert.throws(()=>classifyBoards([states[0],[],[]],teacher));
 const a=clone(states);a[1][0].items[0].professor_id=uid(42);assert.throws(()=>classifyBoards(a,teacher));
});
test("separation requires exact three revisions, 1 pupil each, valid free destinations",()=>{
 const grid=new Map(SPECS[2].slots.map(id=>[id,{id,turno_id:"matinal",retired_at:null,is_intervalo:false,inicio:"10:10:00",fim:"10:55:00"}]));
 const plan={group_id:group,primary_turma_id:ids[0],leaving_turma_id:ids[2],revisions:Object.fromEntries(ids.map(id=>[id,rev])),counts_by_turma:Object.fromEntries(ids.map(id=>[id,1])),remaining_turma_ids:ids.slice(0,2),dissolves_group:false,new_anchor_turma_id:null,effective_from:"2026-12-22T23:00:00Z",tempos:SPECS[0].slots.map((primary_slot_id,i)=>({primary_slot_id,secondary_slot_id:SPECS[2].slots[i],destination:{first_at:"2026-12-23T10:00:00Z"}}))};
 assert.equal(separationPayload(F.actors.diretor_pedagogico,ids,group,plan,grid).grupo_id,group);
 for(const patch of [p=>delete p.revisions[ids[2]],p=>p.counts_by_turma[ids[2]]=2,p=>p.tempos[0].secondary_slot_id=uid(999),p=>p.remaining_turma_ids=[ids[1],ids[2]]]){const p=clone(plan);patch(p);assert.throws(()=>separationPayload(F.actors.diretor_pedagogico,ids,group,p,grid));}
});
test("agenda deduplicates exactly and pupil origin must retain official version",()=>{
 const occurrences=SPECS[0].slots.map((slot,i)=>({kind:"joint",members:ids.map(turma_id=>({turma_id,slot_id:slot,disciplina_id:F.subject})),attendance:{groupId:group,occurrenceNo:i+1}}));
 verifyAgenda({ok:true,items:occurrences.flatMap(o=>o.members),occurrences},ids,group);
 assert.throws(()=>verifyAgenda({ok:true,items:occurrences.flatMap(o=>o.members),occurrences:occurrences.slice(1)},ids,group));
 const pupil={ok:true,version:uid(75),context:{anoLetivoId:F.year},assignments:SPECS[0].slots.map(slot_id=>({slot_id,disciplina_id:F.subject,aula_conjunta:true})),slots:SPECS[0].slots.map(id=>({id,is_intervalo:false,inicio:"10:10:00",fim:"10:55:00"}))};
 verifyStudent(pupil,uid(75),SPECS[0].slots,true);assert.throws(()=>verifyStudent(pupil,uid(76),SPECS[0].slots,true));
});
test("request guard rejects production, wrong tenant, wrong role and unscoped POST",()=>{
 const p="/api/escolas/"+F.school_id;
 assert.equal(requestPolicy({role:"secretaria",ids,students:[uid(12),uid(13),uid(14)]},"POST",p+"/matriculas/novo",enrollmentPayload(SPECS[0],ids[0],uid(12))),true);
 assert.equal(requestPolicy({role:"secretaria",ids,students:[uid(12),uid(13),uid(14)]},"POST",p+"/matriculas/novo",enrollmentPayload(SPECS[0],uid(111),uid(12))),false);
 assert.equal(requestPolicy({role:"professor"},"POST",p+"/matriculas/novo",enrollmentPayload(SPECS[0],ids[0],uid(12))),false);
 assert.equal(requestPolicy({role:"diretor"},"POST","https://app.klasse.ao"+p+"/horarios/aulas-partilhadas",{}),false);
 assert.equal(requestPolicy({role:"diretor"},"POST","/api/escolas/"+uid(99)+"/horarios/aulas-partilhadas",{}),false);
 assert.equal(requestPolicy({role:"admin_escola"},"POST",p+"/turmas",{nome:"random"}),false);
 assert.equal(requestPolicy({role:"professor"},"POST","/api/professor/presencas/conjuntas",{occurrenceId:group}),false);
});
