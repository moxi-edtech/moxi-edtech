import assert from "node:assert/strict";
import {test} from "node:test";
import {jointPeerRoster,jointPeerMatchesCell,readJointPeers,jointTurmaLabel,jointBoardLinks} from "../../src/lib/horarios/shared-lesson-peers";
import {buildSharedLessonPreview} from "../../src/lib/horarios/shared-lesson-preview";
import type {TimetableEditorSnapshot} from "../../src/lib/horarios/timetable-editor-contract";
const rows=[
 {id:"a",classe_id:"11a",classe:{nome:"11.ª Classe"},horario_status:"publicado"},
 {id:"b",classe_id:"11b",classe:{nome:"11ª Classe"},horario_status:"publicado"},
 {id:"c",classe_id:"12",classe:{nome:"12ª Classe"},horario_status:"publicado"},
 {id:"d",classe_id:"11a",horario_status:"rascunho"},
 {id:"e",classe_id:"11a",horario_status:"publicado"},
];
test("only same grade published peers, including across courses",()=>{
 assert.deepEqual(jointPeerRoster(rows,"a").map(r=>r.id),["b","e"]);
 assert.deepEqual(jointPeerRoster(rows,"a",true).map(r=>r.id),["b","d","e"]);
 assert.deepEqual(jointPeerRoster(rows,"unknown"),[]);
});
test("descriptive names retain school class, course and shift",()=>{
 assert.equal(jointTurmaLabel({nome:"Turma I",curso:{nome:"Ciências Humanas"},turno:"T"}),"Turma I · Ciências Humanas · Tarde");
 assert.match(jointTurmaLabel({nome:"CCH-11-T-I",curso:{nome:"Ciências Humanas"},turno:"T"}),/Ciências Humanas.*11ª Classe.*Turma I.*Tarde/);
});
const board=(id:string,teacher="t",draft=false):TimetableEditorSnapshot=>({
 school_id:"school",actor_id:"actor",revision:"a".repeat(32),official_id:id,draft_id:draft?"draft":null,turno_turma:"matinal",
 slots:[{id:id+"1",dia_semana:1,inicio:"08:00",fim:"08:45",turno_id:"matinal"}],
 subjects:[{id:"math",curso_matriz_id:id+"m",nome:"Matemática",professor:"Professor",professor_id:teacher,carga:1}],
 items:[{slot_id:id+"1",disciplina_id:"math",professor_id:teacher,sala_id:null}],rooms:[]
});
const scope={schoolId:"school",yearId:"year",turmaIds:["a","b"]};
const compare=(other:TimetableEditorSnapshot)=>buildSharedLessonPreview(scope,[{turmaId:"a",board:board("a")},{turmaId:"b",board:other}]);
test("eligibility requires exact subject, teacher, clicked time and published revisions",()=>{
 assert.equal(jointPeerMatchesCell(compare(board("b")),"math","a1","b","t"),true);
 assert.equal(jointPeerMatchesCell(compare(board("b","other")),"math","a1","b","t"),false);
 assert.equal(jointPeerMatchesCell(compare(board("b","t",true)),"math","a1","b","t"),false);
 assert.equal(jointPeerMatchesCell(compare(board("b")),"math","another","b","t"),false);
 assert.equal(jointPeerMatchesCell(compare(board("b")),"bio","a1","b","t"),false);
});
test("discovery reads origin once and only listed peers, with no writes",async t=>{
 const calls:string[]=[];
 t.mock.method(globalThis,"fetch",async (input:Parameters<typeof fetch>[0],init?:RequestInit)=>{
   assert.equal(init?.method,undefined);
   const id=new URL(String(input),"https://fixture.invalid").searchParams.get("turma_id")!;
   calls.push(id);
   return Response.json({ok:true,data:board(id,id==="c"?"other":"t")});
 });
 const found=await readJointPeers({schoolId:"school",yearId:"year",turmaId:"a"},["b","c"],"math","a1","t");
 assert.deepEqual(found.ready.map(r=>[r.id,r.pairs.length]),[["b",1]]);
 assert.deepEqual(found.blocked,[{id:"c",reason:"Professor diferente"}],"common subject is shown with what is missing");
 assert.deepEqual(calls,["a","b","c"]);
});

test("linked peers are not offered for another group's rescheduling",async t=>{
 const linked=board("b");
 linked.items[0].aula_conjunta_turma_id="already-joined";
 assert.deepEqual([...jointBoardLinks(linked,"math").peers],["already-joined"]);
 t.mock.method(globalThis,"fetch",async (input:Parameters<typeof fetch>[0])=>{
   const id=new URL(String(input),"https://fixture.invalid").searchParams.get("turma_id")!;
   return Response.json({ok:true,data:id==="b"?linked:board(id)});
 });
 const found=await readJointPeers({schoolId:"school",yearId:"year",turmaId:"a"},["b","c"],"math","a1","t");
 assert.deepEqual(found.ready.map(r=>r.id),["c"]);assert.deepEqual(found.blocked,[{id:"b",reason:"Já noutra aula conjunta"}]);
});
test("extension of an existing group needs every shared occurrence, not just the clicked slot",()=>{
 const left=board("a");left.items[0].aula_conjunta_turma_id="existing";
 left.slots.push({id:"a2",dia_semana:1,inicio:"09:00",fim:"09:45",turno_id:"matinal"});
 left.items.push({...left.items[0],slot_id:"a2"});
 const right=board("b");
 const group=jointBoardLinks(left,"math").slots;
 const preview=buildSharedLessonPreview(scope,[{turmaId:"a",board:left},{turmaId:"b",board:right}]);
 assert.equal(jointPeerMatchesCell(preview,"math","a1","b","t",group),false);
});
test("a class without the subject is left out and an unpublished origin offers nothing",async t=>{
 const other=board("b");other.subjects[0].id="bio";other.items=[];
 let origin=board("a");
 t.mock.method(globalThis,"fetch",async (input:Parameters<typeof fetch>[0])=>Response.json({ok:true,data:String(input).includes("turma_id=a")?origin:other}));
 const read=()=>readJointPeers({schoolId:"school",yearId:"year",turmaId:"a"},["b"],"math","a1","t");
 const none=await read();assert.deepEqual([none.ready,none.blocked,none.originReady],[[],[],true]);
 origin=board("a","t",true);assert.equal((await read()).originReady,false);
});
