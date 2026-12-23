import assert from "node:assert/strict";
import { test } from "node:test";
import { buildSharedLessonPreview, luandaInputToDate, luandaInputValue, nextSharedLessonOccurrence, nextSharedLessonSeparationCutovers, readSharedLessonPreview, sharedLessonPrerequisiteMessages } from "../../src/lib/horarios/shared-lesson-preview";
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

test("prerequisites name each blocker per class and join pairs move the peer into the coinciding time", () => {
 const left=board(), right=board(true);
 // Peer has Matemática on Tuesday; Monday 08:00 is open in the peer board.
 right.items=[{slot_id:"p-two",disciplina_id:"math",professor_id:"teacher",sala_id:"room"}];
 const result=buildSharedLessonPreview(scope,[{turmaId:"economic",board:left},{turmaId:"humanities",board:right}]);
 assert.equal(result.actorId,"actor");
 const lesson=result.subjects[0];
 assert.deepEqual(lesson.prerequisites,[
   {turmaId:"economic",issues:["draft-pending"]},
   {turmaId:"humanities",issues:[]},
 ]);
 assert.equal(lesson.canJoin,false);
 assert.deepEqual(lesson.joinPairs.map(pair=>[pair.primarySlotId,pair.secondarySlotId,pair.secondaryFromSlotId]),
   [["a-one","p-one","p-two"]]);
 assert.deepEqual(lesson.placements.map(row=>[row.turmaId,row.day]),[["economic",1],["humanities",2]]);
 const names=(id:string)=>id==="economic"?"10.ª A":"10.ª B";
 assert.deepEqual(sharedLessonPrerequisiteMessages(lesson.prerequisites,names,"Matemática"),
   ["Há um rascunho por publicar na turma 10.ª A. Publique-o antes de juntar as turmas."]);
 // Publishing both boards with the same teacher makes the pair joinable.
 left.draft_id=null; left.source_id=left.official_id;
 const ready=buildSharedLessonPreview(scope,[{turmaId:"economic",board:left},{turmaId:"humanities",board:right}]);
 assert.equal(ready.subjects[0].canJoin,true);
 assert.deepEqual(ready.classRevisions.map(row=>[row.published,row.hasDraft]),[[true,false],[true,false]]);
});

test("unpublished boards, missing teacher and unplaced subject are explicit prerequisites", () => {
 const left=board(), right=board(true);
 left.official_id=null; right.subjects[0].professor_id=null; right.items=[];
 const lesson=buildSharedLessonPreview(scope,[{turmaId:"economic",board:left},{turmaId:"humanities",board:right}]).subjects[0];
 assert.deepEqual(lesson.prerequisites[0].issues,["board-unpublished","draft-pending"]);
 assert.deepEqual(lesson.prerequisites[1].issues,["teacher-unassigned","subject-not-placed"]);
 assert.deepEqual(lesson.joinPairs,[]);
 const messages=sharedLessonPrerequisiteMessages(lesson.prerequisites,id=>id,"Matemática");
 assert.match(messages.join(" "),/Falta publicar o horário da turma economic/);
 assert.match(messages.join(" "),/Falta atribuir professor a Matemática na turma humanities/);
});

test("different teachers are one plain message, and the next joint lesson is the coming occurrence", () => {
 const left=board(), right=board(true);
 right.subjects[0].professor_id="other";
 const lesson=buildSharedLessonPreview(scope,[{turmaId:"economic",board:left},{turmaId:"humanities",board:right}]).subjects[0];
 const messages=sharedLessonPrerequisiteMessages(lesson.prerequisites,id=>id,"Matemática");
 assert.equal(messages.filter(message=>message.includes("professores de Matemática são diferentes")).length,1);
 // Friday 2026-12-18 17:39 in Luanda; Monday 08:00 is next, then Tuesday.
 const friday=new Date("2026-12-18T17:39:00+01:00");
 assert.equal(nextSharedLessonOccurrence([{day:2,start:"08:00"},{day:1,start:"08:00"}],friday)?.toISOString(),"2026-12-21T07:00:00.000Z");
 assert.equal(nextSharedLessonOccurrence([{day:5,start:"08:00"}],friday)?.toISOString(),"2026-12-25T07:00:00.000Z");
 assert.equal(nextSharedLessonOccurrence([],friday),null);
});

test("the Luanda clock determines occurrence and form inputs, independently of host timezone", () => {
 const now = new Date("2026-12-18T23:30:00Z"); // Saturday 00:30 in Luanda.
 assert.equal(nextSharedLessonOccurrence([{day:6,start:"08:00"}],now)?.toISOString(),"2026-12-19T07:00:00.000Z");
 assert.equal(nextSharedLessonOccurrence([{day:5,start:"08:00"}],now)?.toISOString(),"2026-12-25T07:00:00.000Z");
 const date = new Date("2026-12-21T07:00:00Z");
 assert.equal(luandaInputValue(date),"2026-12-21T08:00");
 assert.equal(luandaInputToDate("2026-12-21T08:00")?.toISOString(),date.toISOString());
 for (const invalid of ["","2026-12-21","2026-02-30T08:00","2026-12-21T24:00","2026-13-45T08:00"]) {
  assert.equal(luandaInputToDate(invalid),null);
 }
});


test("cutover precedes the lesson and skips a window already too close", () => {
 const weeks=[{day:1,start:"08:00:17"},{day:2,start:"08:00:00"}];
 assert.equal(nextSharedLessonSeparationCutovers(weeks, new Date("2026-12-21T06:57:00Z"))[0]?.toISOString(),
   "2026-12-21T06:58:17.000Z");
 assert.equal(nextSharedLessonSeparationCutovers(weeks, new Date("2026-12-21T06:59:00Z"))[0]?.toISOString(),
   "2026-12-22T06:58:00.000Z");
});
