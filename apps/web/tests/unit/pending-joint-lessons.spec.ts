import assert from "node:assert/strict";
import {test} from "node:test";
import {countPendingJointLessons} from "../../src/lib/horarios/pending-joint-lessons";

const history=(slot_id:string, professor_id="docente", sala_id:string|null=null)=>({
 slot_id,professor_id,sala_id,disciplina_id:"historia",aula_conjunta_turma_id:"12-a",
});

test("conta o grupo por publicar, não os três tempos",()=>{
 const draft=["seg","ter","sex"].map(slot=>history(slot));
 assert.equal(countPendingJointLessons(draft,[]),1);
 assert.equal(countPendingJointLessons(draft,[...draft]),0);
 assert.equal(countPendingJointLessons(draft,[history("seg"),history("ter")]),1);
});
test("operação pendente quando o docente, sala ou par mudou",()=>{
 const original=history("seg");
 assert.equal(countPendingJointLessons([history("seg","outro")],[original]),1);
 assert.equal(countPendingJointLessons([history("seg","docente","sala nova")],[original]),1);
 assert.equal(countPendingJointLessons([{...original,aula_conjunta_turma_id:"12-b"}],[original]),1);
});
test("não chama aula conjunta a uma edição regular",()=>{
 assert.equal(countPendingJointLessons([{...history("seg"),aula_conjunta_turma_id:null}],[]),0);
});
