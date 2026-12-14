import React from "react";
import assert from "node:assert/strict";
import {test} from "node:test";
import {renderToStaticMarkup} from "react-dom/server";
import {readFileSync} from "node:fs";
import {recoverTimetableEdits,projectRecoveredGrid} from "../../src/lib/horarios/recover-timetable-edits";
import type {TimetableEditorSnapshot} from "../../src/lib/horarios/timetable-editor-contract";
import {TimetablePendingActions} from "../../src/components/escola/horarios/TimetablePendingActions";

const lesson=(slot:string,discipline:string,teacher:string|null=null,room:string|null=null)=>({slot_id:slot,disciplina_id:discipline,professor_id:teacher,sala_id:room});
const snapshot=(items:ReturnType<typeof lesson>[]):TimetableEditorSnapshot=>({
 revision:"b".repeat(32),official_id:"official",draft_id:null,items,
 slots:["a","b","c"].map((id,i)=>({id,dia_semana:1,inicio:"08:00",fim:"08:45",ordem:i+1})),
 subjects:["math","bio","lang"].map(id=>({id,nome:id,professor_id:null,professor:null,carga:2})),rooms:[{id:"r",nome:"Sala A"}],
});
test("recover merges independent local and institutional changes without replacing official work",()=>{
 const base=[lesson("a","math"),lesson("b","bio")],local=[lesson("a","lang"),lesson("b","bio")];
 const latest=snapshot([lesson("a","math"),lesson("b","lang","p"),lesson("c","bio")]);
 const result=recoverTimetableEdits(base,local,latest);
 assert.deepEqual(result.conflicts,[]);
 assert.deepEqual(result.items,[lesson("a","lang"),lesson("b","lang","p"),lesson("c","bio")]);
 assert.equal(result.dirty,true);
 assert.deepEqual(latest.items,[lesson("a","math"),lesson("b","lang","p"),lesson("c","bio")]);
 assert.deepEqual(projectRecoveredGrid(result.items,{"Segunda-1":"a","Segunda-2":"b","Segunda-3":"c"}),{"Segunda-1":"lang","Segunda-2":"lang","Segunda-3":"bio"});
});
test("same-slot competing edits require explicit review, retain remote changes elsewhere",()=>{
 const base=[lesson("a","math"),lesson("b","bio")];
 const latest=snapshot([lesson("a","bio"),lesson("b","lang")]);
 const result=recoverTimetableEdits(base,[lesson("a","lang"),lesson("b","bio")],latest);
 assert.deepEqual(result.conflicts,["a"]);
 assert.deepEqual(result.items,[lesson("a","lang"),lesson("b","lang")]);
 assert.equal(result.dirty,true);
});
test("local and remote deletions merge, deleted slots and invalid rooms are reported",()=>{
 const base=[lesson("a","math"),lesson("b","bio"),lesson("c","lang")];
 const latest=snapshot([lesson("a","math"),lesson("b","bio"),lesson("c","lang",null,"removed-room")]);
 const result=recoverTimetableEdits(base,[lesson("b","bio"),lesson("c","lang")],latest);
 assert.deepEqual(result.items,[lesson("b","bio")]);
 assert.deepEqual(result.removed,[lesson("c","lang",null,"removed-room")]);
 assert.deepEqual(result.conflicts,[]);
 assert.throws(()=>projectRecoveredGrid([lesson("z","math")],{"Segunda-1":"a"}),/tempos foram alterados/);
 assert.throws(()=>recoverTimetableEdits([lesson("a","math"),lesson("a","bio")],[],latest),/tempos repetidos/);
});
test("pending actions expose only the supplied operational commands",()=>{
 const pending=[{disciplina_id:"math",disciplina_nome:"Matemática",reason:"SEM_PROF",missing:0}];
 const editable=renderToStaticMarkup(<TimetablePendingActions pending={pending} onTeachers={()=>{}} issue={{code:"ROOM_UNRESOLVED",message:"Sala por identificar"}} onRoom={()=>{}}/>);
 assert.match(editable,/Rever docentes/);assert.match(editable,/Definir sala da turma/);
 const restricted=renderToStaticMarkup(<TimetablePendingActions pending={pending} issue={{code:"SLOTS_MISSING",message:"Sem tempos"}}/>);
 assert.doesNotMatch(restricted,/Rever docentes|Configurar tempos e salas/);
 assert.match(restricted,/Direcção-Geral pode concluir/);
 const conflict=renderToStaticMarkup(<TimetablePendingActions pending={[]} issue={{code:"SCHEDULE_CONFLICT",message:"Há conflito"}} onRegenerate={()=>{}}/>);
 assert.match(conflict,/Gerar nova distribuição/);
});
test("both editors recover locally before replacing revision, no automatic publish",()=>{
 const source=(p:string)=>readFileSync(new URL("../../src/"+p,import.meta.url),"utf8");
 for(const editor of [source("components/escola/horarios/HorarioEditor.tsx"),source("components/institutional-access/DirectorTimetableEditor.tsx")]){
  assert.match(editor,/recoverTimetableEdits\(/);
  assert.match(editor,/recovered\.conflicts\.length&&!?\(/);
  assert.match(editor,/recovered\.removed\.length&&!?\(/);
  assert.match(editor,/<TimetablePendingActions/);
 }
 const route=source("app/api/escolas/[id]/horarios/quadro/route.ts");
 assert.match(route,/SCHEDULE_CONFLICT/);assert.match(route,/ASSIGNMENT_INVALID/);
 assert.doesNotMatch(route,/const stale=error\?\.code==='PT409'/);
});
