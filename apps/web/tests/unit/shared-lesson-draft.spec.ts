import assert from "node:assert/strict";
import {test} from "node:test";
import {draftPlacement,jointDraftRequestSchema,jointDraftRpc,jointPublishLines,readJointDraft,type JointDraftState} from "../../src/lib/horarios/shared-lesson-draft";
import {readJointPeers} from "../../src/lib/horarios/shared-lesson-peers";
import type {TimetableEditorSnapshot} from "../../src/lib/horarios/timetable-editor-contract";
const u=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,"0")}`,rev="a".repeat(32);
const at={day:1,start:"08:00",end:"08:45"};
const board=(over:Partial<TimetableEditorSnapshot>={}):TimetableEditorSnapshot=>({school_id:"s",actor_id:"x",revision:rev,official_id:null,draft_id:"d",turno_turma:"matinal",
 slots:[{id:"seg",dia_semana:1,inicio:"08:00:00",fim:"08:45:00",turno_id:"matinal"},{id:"qua",dia_semana:3,inicio:"08:00:00",fim:"08:45:00",turno_id:"matinal"}],
 subjects:[{id:"mat",curso_matriz_id:"m",nome:"Matemática",professor:"P",professor_id:"t",carga:1},{id:"fis",curso_matriz_id:"f",nome:"Física",professor:"Q",professor_id:"q",carga:1}],items:[],rooms:[],...over});
const lesson=(slot_id:string,disciplina_id="mat",link:string|null=null)=>({slot_id,disciplina_id,professor_id:disciplina_id==="mat"?"t":"q",sala_id:null,aula_conjunta_turma_id:link});
test("a draft peer joins where it is, moves, or gains the lesson; otherwise says why",()=>{
 assert.deepEqual(draftPlacement(board({items:[lesson("seg")]}),"mat","t",at),{fromSlotId:null});
 assert.deepEqual(draftPlacement(board({items:[lesson("qua")]}),"mat","t",at),{fromSlotId:"qua",from:{day:3,start:"08:00:00"}});
 assert.deepEqual(draftPlacement(board(),"mat","t",at),{fromSlotId:null});
 assert.deepEqual(draftPlacement(board({items:[lesson("seg","fis")]}),"mat","t",at),{reason:"Hora ocupada"});
 assert.deepEqual(draftPlacement(board({items:[lesson("seg","mat","z")]}),"mat","t",at),{reason:"Já noutra aula conjunta"});
 assert.deepEqual(draftPlacement(board({items:[lesson("qua","mat","z")]}),"mat","t",at),{reason:"Já noutra aula conjunta"});
 assert.deepEqual(draftPlacement(board(),"mat","outro",at),{reason:"Professor diferente"});
 assert.deepEqual(draftPlacement(board(),"mat",undefined,at),{reason:"Professor por atribuir"});
 assert.deepEqual(draftPlacement(board(),"mat","t",{...at,day:5}),{reason:"Sem tempo em comum"});
 assert.equal(draftPlacement(board(),"bio","t",at),null,"sem a disciplina não aparece");
});
test("unpublished boards are eligible only when the school has the draft writer",async t=>{
 t.mock.method(globalThis,"fetch",async()=>Response.json({ok:true,data:board({items:[lesson("seg")]})}));
 const scope={schoolId:"s",yearId:"y",turmaId:"a"},empty:JointDraftState={links:[],publicar:[],revisoes:{}};
 const before=await readJointPeers(scope,["b"],"mat","seg","t");
 assert.equal(before.originReady,false);assert.deepEqual(before.ready,[]);
 const after=await readJointPeers(scope,["b"],"mat","seg","t",undefined,empty);
 assert.deepEqual(after.ready.map(row=>[row.id,row.draft?.needed]),[["b",true]]);
 const joined=await readJointPeers(scope,["b","c"],"mat","seg","t",undefined,{...empty,links:[{slot_id:"seg",disciplina_id:"mat",professor_id:"t",sala_id:null,ancora_id:"a",turma_id:"b",grupo:false}]});
 assert.deepEqual([joined.linked,joined.ready.map(row=>row.id)],[["b"],["c"]]);
 // Um grupo já publicado não muda por aqui.
 const group=await readJointPeers(scope,["c"],"mat","seg","t",undefined,{...empty,links:[{slot_id:"seg",disciplina_id:"mat",professor_id:"t",sala_id:null,ancora_id:"a",turma_id:"b",grupo:true}]});
 assert.deepEqual(group.ready,[]);
});
test("an absent writer is null; any other failure is an error, never an empty state",async t=>{
 let reply=Response.json({ok:false,code:"SHARED_LESSON_UNAVAILABLE"},{status:503});
 t.mock.method(globalThis,"fetch",async()=>reply);
 const scope={schoolId:"s",yearId:"y",turmaId:"a"};
 assert.equal(await readJointDraft(scope),null);
 reply=Response.json({ok:false,code:"SHARED_LESSON_FORBIDDEN",error:"Sem permissão."},{status:403});
 await assert.rejects(readJointDraft(scope),/Sem permissão/);
 reply=Response.json({ok:true,data:{links:[]}});
 await assert.rejects(readJointDraft(scope));
});
test("requests are strict and never carry the actor or school to the database",()=>{
 const base={expected_school_id:u(1),expected_actor_id:u(2),ano_letivo_id:u(3),turma_id:u(4),revisoes:{[u(4)]:rev}};
 const join=jointDraftRequestSchema.parse({...base,acao:"rascunho_juntar",disciplina_id:u(5),slot_id:u(6),sala_id:null,turmas:[{turma_id:u(7),from_slot_id:null}]});
 const call=jointDraftRpc("escola-da-sessao",join);
 assert.equal(call.name,"pedagogical_shared_lesson_draft_v1");assert.equal(call.args.p_school,"escola-da-sessao");
 assert.equal(JSON.stringify(call.args).includes(u(2)),false);
 assert.equal(jointDraftRpc("s",jointDraftRequestSchema.parse({...base,acao:"rascunho_publicar"})).name,"pedagogical_shared_lesson_draft_publish_v1");
 assert.equal(jointDraftRequestSchema.safeParse({...base,acao:"rascunho_publicar",escola_id:u(9)}).success,false);
 assert.equal(jointDraftRequestSchema.safeParse({...base,acao:"rascunho_juntar",disciplina_id:u(5),slot_id:u(6),sala_id:null,turmas:[]}).success,true,"só muda a sala");
});
test("publishing says what leaves with the turma",()=>{
 const row=(id:string,completo:boolean,...nomes:string[])=>({turma_id:id,revision:rev,completo,disciplinas:nomes.map(nome=>({id:nome,nome}))});
 assert.deepEqual(jointPublishLines({links:[],revisoes:{},publicar:[row("a",true,"Matemática"),row("b",false,"Matemática"),row("c",true,"Matemática")]},"a",id=>"Turma "+id),
  ["Turma b: só Matemática","Turma c: horário completo"]);
});
