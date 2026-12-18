import assert from "node:assert/strict";
import { test } from "node:test";
import { buildSharedLessonPreview, readSharedLessonPreview } from "../../src/lib/horarios/shared-lesson-preview";
import type { TimetableEditorSnapshot } from "../../src/lib/horarios/timetable-editor-contract";

const scope = {schoolId:"school",yearId:"year",turmaIds:["economic","humanities"]};
const board = (peer = false): TimetableEditorSnapshot => ({
 actor_id:"actor",school_id:"school",revision:(peer?"e":"a").repeat(32),official_id:peer?"published-peer":"published-source",
 draft_id:peer?null:"draft",source_id:peer?"published-peer":"draft",
 slots:[
   {id:peer?"p-one":"a-one",dia_semana:1,inicio:peer?"08:00:00":"08:00",fim:"08:45:00"},
   {id:peer?"p-two":"a-two",dia_semana:2,inicio:"08:00",fim:"08:45"},
   {id:peer?"p-three":"a-three",dia_semana:3,inicio:"08:00",fim:"08:45",is_intervalo:peer},
   {id:peer?"p-four":"a-four",dia_semana:4,inicio:"08:00",fim:peer?"08:40":"08:45"},
 ],
 subjects:[
  {id:"math",nome:"Matemática",curso_matriz_id:peer?"p-math":"a-math",professor_id:"teacher",professor:null,carga:peer?3:4},
  {id:peer?"alias-p":"alias-a",nome:"Português",curso_matriz_id:peer?"p-lang":"a-lang",professor_id:"teacher",professor:null,carga:3},
  {id:"missing",nome:"Vínculo sem oferta",curso_matriz_id:peer?null:"a-invalid",professor_id:"teacher",professor:null,carga:3},
 ],
 items:peer
  ?[{slot_id:"p-two",disciplina_id:"alias-p",professor_id:"teacher",sala_id:"room"}]
  :[{slot_id:"a-one",disciplina_id:"math",professor_id:"teacher",sala_id:"room"}],
 rooms:[{id:"room",nome:"Sala 04"}],
});

test("common canonical subject offers, exact times and both revisions; no match by name", () => {
 const inputs=[{turmaId:"economic",board:board()},{turmaId:"humanities",board:board(true)}];
 const result=buildSharedLessonPreview(scope,inputs);
 assert.equal(result.availability,"selected-classes-only");
 assert.deepEqual(result.subjects.map(x=>x.subjectId),["math"]);
 const lesson=result.subjects[0];
 assert.deepEqual(lesson.offerings.map(x=>[x.turmaId,x.matrixId,x.weeklyPeriods]),[
   ["economic","a-math",4],["humanities","p-math",3],
 ]);
 assert.deepEqual(lesson.windows.map(w=>[w.day,w.blocked,w.classes.map(c=>c.state)]),[
   [1,false,["same-subject","open"]],
   [2,true,["open","occupied"]],
 ]);
 assert.equal(lesson.teacherState,"same");
 assert.deepEqual(result.classRevisions.map(x=>x.sourceId),["draft","published-peer"]);
});

test("duplicate classes and changed tenant/actor are rejected without a result", () => {
 const inputs=[{turmaId:"economic",board:board()},{turmaId:"humanities",board:board(true)}];
 assert.throws(()=>buildSharedLessonPreview({...scope,turmaIds:["economic","economic"]},inputs),/turmas diferentes/);
 assert.throws(()=>buildSharedLessonPreview(scope,[inputs[0],{...inputs[1],board:{...inputs[1].board,school_id:"external"}}]),/sessão ou escola mudou/);
 assert.throws(()=>buildSharedLessonPreview(scope,[inputs[0],{...inputs[1],board:{...inputs[1].board,actor_id:"other"}}]),/sessão ou escola mudou/);
});

test("no compatibility implied for different teachers or a slot without a matching time", () => {
 const left=board();
 const right=board(true);
 right.subjects[0].professor_id="other";
 right.slots = right.slots.map(x=>({...x,inicio:"09:00",fim:"09:45"}));
 const output=buildSharedLessonPreview(scope,[{turmaId:"economic",board:left},{turmaId:"humanities",board:right}]);
 assert.equal(output.subjects[0].teacherState,"different");
 assert.equal(output.subjects[0].teacherId,null);
 assert.deepEqual(output.subjects[0].windows,[]);
});

test("matching clock times do not override the subject's configured opposite-shift or Saturday window", () => {
 const left=board(), right=board(true);
 left.turno_turma=right.turno_turma="matinal";
 left.slots=left.slots.map(x=>({...x,turno_id:"matinal"}));
 right.slots=right.slots.map(x=>({...x,turno_id:"matinal"}));
 right.subjects[0].janela_horario="turno_oposto";
 const snapshots=[{turmaId:"economic",board:left},{turmaId:"humanities",board:right}];
 assert.deepEqual(buildSharedLessonPreview(scope,snapshots).subjects[0].windows,[]);
 right.subjects[0].janela_horario="sabado";
 assert.deepEqual(buildSharedLessonPreview(scope,snapshots).subjects[0].windows,[]);
});

test("reader uses only the current authenticated read endpoint and does not accept a forbidden peer", async t => {
 const received: string[][]=[];
 const fetchMock=t.mock.method(globalThis,"fetch",async (url: Parameters<typeof fetch>[0], options?: RequestInit) => {
   const parsed=new URL(url instanceof Request ? url.url : String(url),"https://fixtures.invalid");
   const turma=parsed.searchParams.get("turma_id") ?? "";
   received.push([parsed.pathname,turma,parsed.searchParams.get("ano_letivo_id") ?? "",options?.method ?? "GET",options?.cache ?? ""]);
   return turma==="humanities"
    ? Response.json({ok:false,error:"Sem permissão."},{status:403})
    : Response.json({ok:true,data:board()});
 });
 await assert.rejects(readSharedLessonPreview(scope),/Sem permissão/);
 assert.equal(fetchMock.mock.callCount(),2);
 assert.deepEqual(received.sort((a,b)=>a[1].localeCompare(b[1])),[
   ["/api/escolas/school/horarios/quadro","economic","year","GET","no-store"],
   ["/api/escolas/school/horarios/quadro","humanities","year","GET","no-store"],
 ]);
});

