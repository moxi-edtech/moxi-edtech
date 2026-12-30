import * as React from "react";
import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import {renderToStaticMarkup} from "react-dom/server";
import {pedagogicalSchedulerAdapter,applyPedagogicalGrid} from "../../src/lib/horarios/pedagogical-scheduler-adapter";
import {HorariosWorkspace} from "../../src/components/escola/horarios/HorariosWorkspace";
import {SchedulerBoard,timetableSubjectColours,TimetableEditorActions,timetableProgress,placeSelectedInGrid,planRepeatDay,planFillFreeSlots,missingLessons,nextTimetableSlotKey,commonTimetableRange} from "../../src/components/escola/horarios/SchedulerBoard";
import {mapCopiedDistribution,timetableRevisionPayload,timetableSource} from "../../src/lib/horarios/timetable-editor-contract";
import {TimetableEditingTools,TimetableUndoRedo} from "../../src/components/escola/horarios/TimetableEditingTools";
import {generateTimetableDraft} from "../../src/lib/horarios/generate-timetable-draft";
import {OperationalCursorPagination} from "../../src/components/ui/OperationalTableStates";
const source=(path:string)=>readFileSync(new URL("../../src/"+path,import.meta.url),"utf8");
const slots=[
 {id:"b",dia_semana:1,inicio:"09:30",fim:"10:15"},
 {id:"a",dia_semana:1,inicio:"08:00",fim:"08:45"},
 {id:"c",dia_semana:3,inicio:"10:00",fim:"10:45"},
];
const subjects=[
 {id:"math",nome:"Matemática",professor_id:"p1",professor:"Professor 1",carga:2},
 {id:"bio",nome:"Biologia",professor_id:"p2",professor:"Professor 2",carga:1},
];
const lessons=[{slot_id:"a",disciplina_id:"math",professor_id:"p1",sala_id:"room"}];
test("canonical board maps uneven weekdays to immutable slots without inventing periods",()=>{
 const board=pedagogicalSchedulerAdapter(slots,lessons);
 assert.deepEqual(board.diasSemana,["Segunda","Quarta"]);
 assert.deepEqual(board.slotLookup,{"Segunda-tempo-1":"a","Quarta-tempo-1":"c","Segunda-tempo-2":"b"});
 assert.equal(board.tempos[0].horariosPorDia?.Quarta,"10:00–10:45");
 assert.equal(board.grid["Segunda-tempo-1"],"math");
 assert.equal(board.grid["Quarta-tempo-2"],undefined);
 assert.deepEqual(applyPedagogicalGrid(board.grid,board.slotLookup,subjects,lessons),lessons);
});
test("grid changes retain assigned teacher authority and room, ignore non-slots and malformed changes",()=>{
 const board=pedagogicalSchedulerAdapter(slots,lessons);
 assert.deepEqual(applyPedagogicalGrid({...board.grid,"Segunda-tempo-1":"bio","Quarta-tempo-1":"math","Quarta-tempo-2":"math"},board.slotLookup,subjects,lessons),[
  {slot_id:"a",disciplina_id:"bio",professor_id:"p2",sala_id:"room"},
  {slot_id:"c",disciplina_id:"math",professor_id:"p1",sala_id:null}
 ]);
 assert.deepEqual(applyPedagogicalGrid({...board.grid,"Segunda-tempo-1":"unknown"},board.slotLookup,subjects,lessons),lessons);
 assert.deepEqual(applyPedagogicalGrid({...board.grid,"Segunda-tempo-1":null},board.slotLookup,subjects,lessons),[]);
});
test("shared schedule list has desktop and mobile markup without administrative setup actions",()=>{
 const markup=renderToStaticMarkup(<HorariosWorkspace turmas={[{id:"t",nome:"Turma 1",horario_status:"publicado"},{id:"u",nome:"Turma 2"}]} loading={false} error={null} pageScoped readOnly onOpen={()=>{}} onRefresh={()=>{}}/>);
 assert.match(markup,/md:hidden/);
 assert.match(markup,/hidden overflow-x-auto md:block/);
 assert.match(markup,/desta página/);
 assert.match(markup,/Por confirmar/);
 assert.match(markup,/Ver estado/);
 assert.doesNotMatch(markup,/Configurar tempos e salas|Editar horário|Montar horário|Pesquisar turma/);
});
test("shared board exposes presentation controls, but no independent publication or setup actions",()=>{
 const board=pedagogicalSchedulerAdapter(slots,lessons);
 const markup=renderToStaticMarkup(<SchedulerBoard externalActions {...board} aulas={subjects.map(s=>({id:s.id,disciplina:s.nome,sigla:s.nome.slice(0,3),professor:s.professor,professorId:s.professor_id,cor:"bg-klasse-green/10",temposTotal:s.carga,temposAlocados:0}))} onGridChange={()=>{}}/>);
 assert.match(markup,/Por dia/);assert.match(markup,/Semana/);
 assert.doesNotMatch(markup,/Publicar horário|Guardar horário|Atribuir professor|Definir sala da turma/);
});
test("page queries are bounded and deterministic, all mutations remain in existing protected writers",()=>{
 const route=source("app/escola/[id]/direccao/page.tsx");
 const host=source("components/institutional-access/DirectorTeacherAssignmentWorkspace.tsx");
 const editor=source("components/institutional-access/DirectorTimetableEditor.tsx");
 const curriculum=source("components/institutional-access/DirectorCurriculumWorkspace.tsx");
 assert.match(route,/rosterPaged\?20:200/);
 assert.match(route,/\.order\("nome"\)\.order\("id"\)/);
 assert.match(route,/rows.range\(offset,offset\+rosterSize\)/);
 assert.match(route,/rosterVersions.count!==rosterVersions.data\?\.length/);
 assert.match(host,/<HorariosWorkspace/);
 assert.match(host,/<OperationalCursorPagination/);
 assert.match(editor,/<SchedulerBoard externalActions/);
 assert.match(editor,/saveTimetableRevision\(\{\.\.\.scope,schoolId:snapshot.school_id\},snapshot.revision,items/);
 assert.match(source("lib/horarios/timetable-editor-contract.ts"),/expected_revision:revision/);
 assert.doesNotMatch(editor,/onAssignProfessor=|onAssignTurmaSala=/);
 assert.match(editor,/<TimetableEditorActions/);
 assert.match(editor,/await generateTimetableDraft\(/);
 assert.match(curriculum,/<CurriculumBatchEditor/);
 assert.match(curriculum,/<CurriculumStatusIdentity/);
 assert.match(source("app/escola/[id]/(portal)/admin/configuracoes/turmas/page.tsx"),/<CurriculumConfigurationWorkspace/);
 assert.match(source("components/escola/settings/CurriculumConfigurationWorkspace.tsx"),/<CurriculumStatusIdentity/);
 const pagination=renderToStaticMarkup(<OperationalCursorPagination page={2} visibleCount={20} hasMore onPageChange={()=>{}}/>);
 assert.match(pagination,/Página 2 · 20 registos nesta página/);
});

test("shared board distinguishes disciplines consistently regardless of input order",()=>{
 const ids=Array.from({length:12},(_,i)=>"subject-"+i);
 const colours=timetableSubjectColours(ids);
 assert.equal(new Set(colours.values()).size,12);
 assert.deepEqual([...colours],[...timetableSubjectColours([...ids].reverse())]);
 const board=pedagogicalSchedulerAdapter(slots,lessons);
 const markup=renderToStaticMarkup(<SchedulerBoard externalActions {...board} aulas={subjects.map(s=>({id:s.id,disciplina:s.nome,sigla:s.nome.slice(0,3),professor:s.professor,professorId:s.professor_id,cor:"bg-white",temposTotal:s.carga,temposAlocados:0}))}/>);
 for(const colour of timetableSubjectColours(subjects.map(s=>s.id)).values())assert.ok(markup.includes(colour));
});

test("shared generation replaces only the local proposal and preserves returned resources",async t=>{
 const request={schoolId:"school",turmaId:"class",slotLookup:{"Segunda-tempo-1":"a"},subjectIds:["math"]};
 const lesson={slot_id:"a",disciplina_id:"math",professor_id:"p1",sala_id:"room"};
 let sent:Record<string,unknown>|null=null;
 const mockFetch=t.mock.method(globalThis,"fetch",async (_url:RequestInfo|URL,init?:RequestInit)=>{
  sent=JSON.parse(String(init?.body));return new Response(JSON.stringify({ok:true,assignments:[lesson],unmet:[]}));
 });
 const proposal=await generateTimetableDraft(request);
 assert.deepEqual(proposal.items,[lesson]);
 assert.deepEqual(proposal.grid,{"Segunda-tempo-1":"math"});
 assert.deepEqual(sent,{turma_id:"class",strategy:"v1",overwrite_unlocked:false,current_items:[],dry_run:true});
 mockFetch.mock.mockImplementation(async()=>new Response(JSON.stringify({ok:true,assignments:[lesson,lesson],unmet:[]})));
 await assert.rejects(()=>generateTimetableDraft(request),/tempos ou disciplinas inválidos/);
 mockFetch.mock.mockImplementation(async()=>new Response(JSON.stringify({ok:false,error:"Sem permissão"}),{status:403}));
 await assert.rejects(()=>generateTimetableDraft(request),/Sem permissão/);
});
test("shared toolbar exposes only explicitly provided actions",()=>{
 const readOnly=renderToStaticMarkup(<TimetableEditorActions/>);
 assert.doesNotMatch(readOnly,/Gerar horário|Guardar rascunho|Publicar horário/);
 const editable=renderToStaticMarkup(<TimetableEditorActions onGenerate={()=>{}} onSave={()=>{}} onPublish={()=>{}} canPublish={true}/>);
 assert.match(editable,/Gerar horário/);assert.match(editable,/Guardar rascunho/);assert.match(editable,/Publicar horário/);
});

test("the single editor mounts every editing tool and immutable revision transport",()=>{
 for(const editor of [source("components/institutional-access/DirectorTimetableEditor.tsx")]){
  for(const component of ["TimetableEditingTools","TimetableCopyDialog","TimetableHistoryDialog","ImportHorarioDialog"])assert.ok(editor.includes("<"+component),component);
  assert.match(editor,/await readTimetableEditor\(/);
  assert.match(editor,/await saveTimetableRevision\(/);
  assert.match(editor,/await copyTimetableDistribution\(/);
 }
 const markup=renderToStaticMarkup(<TimetableEditingTools onClear={()=>{}} onImport={()=>{}} onCopy={()=>{}} onHistory={()=>{}} onDownload={()=>{}} onPrint={()=>{}} canClear/>);
 for(const label of ["Editar","Trazer de fora","Consultar","Limpar edição","Importar Excel","Copiar de outra turma","Histórico","Baixar PDF","Abrir PDF para imprimir"])assert.ok(markup.includes(label),label);
 assert.doesNotMatch(markup,/Desfazer|Refazer/);
 const undoRedo=renderToStaticMarkup(<TimetableUndoRedo onUndo={()=>{}} onRedo={()=>{}} canUndo canRedo/>);
 for(const label of ["Desfazer","Refazer"])assert.ok(undoRedo.includes(label),label);
 const readOnly=renderToStaticMarkup(<TimetableEditingTools onHistory={()=>{}}/>);assert.doesNotMatch(readOnly,/Importar Excel|Limpar edição|Copiar de outra turma/);
});
test("copy strips source resources, rejects duplicated or incompatible slots and leaves revision payload explicit",()=>{
 const rows=[{slot_id:"a",disciplina_id:"math",professor_id:"source-teacher",sala_id:"source-room"}];
 assert.deepEqual(mapCopiedDistribution(rows,{"Segunda-1":"a"},["math"]),{"Segunda-1":"math"});
 assert.throws(()=>mapCopiedDistribution([...rows,...rows],{"Segunda-1":"a"},["math"]),/compatível/);
 assert.throws(()=>mapCopiedDistribution(rows,{"Segunda-1":"b"},["math"]),/compatível/);
 const scope={schoolId:"s",turmaId:"t",yearId:"y"};
 assert.deepEqual(timetableRevisionPayload(scope,"rev",[],"draft"),{turma_id:"t",ano_letivo_id:"y",expected_revision:"rev",items:[],mode:"draft"});
 assert.equal(timetableSource({revision:"rev",official_id:"official",draft_id:"placeholder",source_id:"official",items:[]}),"official");
});
test("horários N2: clique-para-colocar, progresso honesto, lote sem substituir e setas",()=>{
 const grid={"Segunda-t1":"math","Segunda-t2":null,"Terça-t1":"bio","Terça-t2":null,"Quarta-t1":null,"Quarta-t2":null};
 const lookup={"Segunda-t1":"a","Segunda-t2":"b","Terça-t1":"c","Terça-t2":"d","Quarta-t1":"e"};
 // colocar / substituir / retirar com a disciplina na mão
 assert.deepEqual(placeSelectedInGrid(grid,"Segunda-t2","math"),{grid:{...grid,"Segunda-t2":"math"},action:"placed",previous:null});
 assert.deepEqual(placeSelectedInGrid(grid,"Terça-t1","math"),{grid:{...grid,"Terça-t1":"math"},action:"replaced",previous:"bio"});
 assert.deepEqual(placeSelectedInGrid(grid,"Segunda-t1","math"),{grid:{...grid,"Segunda-t1":null},action:"removed",previous:"math"});
 // progresso: denominador só com carga definida
 assert.equal(timetableProgress({temposAlocados:3,temposTotal:5}).label,"3/5 tempos");
 assert.deepEqual(timetableProgress({temposAlocados:5,temposTotal:5}),{allocated:5,expected:5,complete:true,excess:false,label:"5/5 tempos · completa"});
 assert.equal(timetableProgress({temposAlocados:6,temposTotal:5}).excess,true);
 assert.equal(timetableProgress({temposAlocados:2,temposTotal:0,missingLoad:true}).label,"2 tempos · sem carga definida");
 assert.equal(timetableProgress({temposAlocados:2,temposTotal:0}).expected,null);
 // repetir o dia: só tempos livres dos outros dias, nunca substitui nem inventa tempo
 const repeat=planRepeatDay({grid,diasSemana:["Segunda","Terça","Quarta"],tempoIds:["t1","t2"],sourceDay:"Segunda",slotLookup:lookup});
 assert.deepEqual(repeat.changes,[{slotKey:"Quarta-t1",dia:"Quarta",aulaId:"math"}]);
 assert.equal(repeat.grid["Terça-t1"],"bio");
 // preencher livres com X: só existentes e livres
 const fill=planFillFreeSlots({grid,diasSemana:["Segunda","Terça","Quarta"],tempoIds:["t1","t2"],aulaId:"math",slotLookup:lookup});
 assert.deepEqual(fill.changes.map(c=>c.slotKey),["Segunda-t2","Terça-t2","Quarta-t1"]);
 assert.equal(fill.grid["Terça-t1"],"bio");
 // com carga definida: só os que faltam, no dia com menos aulas da disciplina
 const semana=["Segunda","Terça","Quarta"],horas=["t1","t2","t3"],tudo=Object.fromEntries(semana.flatMap(d=>horas.map(t=>[`${d}-${t}`,`${d}-${t}`])));
 const colocar=(missing:number|null,extra={})=>planFillFreeSlots({grid:{"Segunda-t1":"math"},diasSemana:semana,tempoIds:horas,aulaId:"math",slotLookup:tudo,missing,...extra}).changes.map(c=>c.slotKey);
 assert.deepEqual(colocar(2),["Terça-t1","Quarta-t1"]);
 assert.deepEqual(colocar(4),["Segunda-t2","Terça-t1","Terça-t2","Quarta-t1"]);
 assert.deepEqual(colocar(0),[]);assert.equal(colocar(null).length,8,"sem carga não se inventa um limite");
 assert.deepEqual(colocar(3,{canUseSlot:(key:string)=>key.startsWith("Quarta")&&key!=="Quarta-t1"}),["Quarta-t2","Quarta-t3"],"não força o que não cabe");
 assert.deepEqual([missingLessons({temposAlocados:2,temposTotal:5}),missingLessons({temposAlocados:6,temposTotal:5}),missingLessons({temposAlocados:2,temposTotal:5,missingLoad:true}),missingLessons({temposAlocados:2,temposTotal:0})],[3,0,null,null]);
 // repetir o dia também pára na carga de cada disciplina
 const repetir=(falta:Record<string,number|null>)=>planRepeatDay({grid:{"Segunda-t1":"math","Segunda-t2":"bio"},diasSemana:semana,tempoIds:horas,sourceDay:"Segunda",slotLookup:tudo,missingOf:id=>falta[id]}).changes.map(c=>c.slotKey);
 assert.deepEqual(repetir({math:1,bio:null}),["Terça-t1","Terça-t2","Quarta-t2"]);assert.deepEqual(repetir({math:0,bio:0}),[]);
 // setas saltam tempos inexistentes e param na fronteira
 const rows=[["Segunda-t1","Terça-t1",null],["Segunda-t2",null,"Quarta-t2"]];
 assert.equal(nextTimetableSlotKey(rows,"Segunda-t1","right"),"Terça-t1");
 assert.equal(nextTimetableSlotKey(rows,"Terça-t1","right"),null);
 assert.equal(nextTimetableSlotKey(rows,"Segunda-t1","down"),"Segunda-t2");
 assert.equal(nextTimetableSlotKey(rows,"Quarta-t2","up"),null);
 assert.equal(nextTimetableSlotKey(rows,"inexistente","down"),null);
});
test("horários N2: quadro mostra progresso e lote com prévia, sem sucesso fingido",()=>{
 const board=pedagogicalSchedulerAdapter(slots,lessons);
 const markup=renderToStaticMarkup(<SchedulerBoard externalActions {...board} aulas={subjects.map(s=>({id:s.id,disciplina:s.nome,sigla:s.nome.slice(0,3),professor:s.professor,professorId:s.professor_id,cor:"bg-klasse-green/10",temposTotal:s.carga,temposAlocados:0}))} onGridChange={()=>{}} onUndo={()=>{}} onRedo={()=>{}} canUndo canRedo/>);
 assert.match(markup,/1\/2 tempos/);
 assert.match(markup,/Repetir este dia \(\d+\)/);
 // Só aparece o que serve agora: preencher precisa de uma disciplina na mão; retirar, de uma aula a ser arrastada.
 assert.doesNotMatch(markup,/Preencher tempos livres|Largue aqui para retirar/);
 assert.match(markup,/aria-pressed="false"/);
});

test("horários: a hora comum fica na barra lateral, mesmo com dias diferentes",()=>{
 const tempo={labelDefault:"Tempo 1",horariosPorDia:{Segunda:"07:30 - 08:15","Terça":"07:30–08:15",Quarta:"08:00–08:45"}};
 assert.equal(commonTimetableRange(tempo,["Segunda","Terça","Quarta"]),"07:30–08:15");
 // O intervalo de um dia não decide a hora da aula.
 assert.equal(commonTimetableRange({...tempo,intervalosPorDia:{Segunda:true,"Terça":true}},["Segunda","Terça","Quarta"]),"08:00–08:45");
 assert.equal(commonTimetableRange({labelDefault:"07:30 - 08:15"},["Segunda"]),"07:30–08:15");
});
