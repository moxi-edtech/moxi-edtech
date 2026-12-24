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
 const a=u(1),b=u(2),c=u(3);
 const scope={schoolId:"s",yearId:"y",turmaId:a},empty:JointDraftState={links:[],publicar:[],revisoes:{}};
 t.mock.method(globalThis,"fetch",async(input:string)=>{
  const p=new URL(input,"https://example.test").searchParams;
  return Response.json({ok:true,data:p.get("acao")==="rascunho"?{...empty,revisoes:{[p.get("turma_id")!]:rev}}:board({items:[lesson("seg")]})});
 });
 const before=await readJointPeers(scope,[b],"mat","seg","t");
 assert.equal(before.originReady,false);assert.deepEqual(before.ready,[]);
 const after=await readJointPeers(scope,[b],"mat","seg","t",undefined,empty);
 assert.deepEqual(after.ready.map(row=>[row.id,row.draft?.needed]),[[b,true]]);
 const joined=await readJointPeers(scope,[b,c],"mat","seg","t",undefined,{...empty,links:[{slot_id:"seg",disciplina_id:"mat",professor_id:"t",sala_id:null,ancora_id:a,turma_id:b,grupo:false}]});
 assert.deepEqual([joined.linked,joined.ready.map(row=>row.id)],[[b],[c]]);
 // Um grupo já publicado não muda por aqui.
 const group=await readJointPeers(scope,[c],"mat","seg","t",undefined,{...empty,links:[{slot_id:"seg",disciplina_id:"mat",professor_id:"t",sala_id:null,ancora_id:a,turma_id:b,grupo:true}]});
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

test("a draft anchor never moves an earlier joined lesson when adding the next two slots",async t=>{
 const a=u(102),b=u(101),subject=u(103),teacher=u(104),year=u(105),school=u(106);
 const wed=[u(1131),u(1132),u(1133)],thu=[u(1141),u(1142),u(1143)];
 const start=["07:30:00","08:20:00","09:10:00"],end=["08:15:00","09:05:00","09:55:00"];
 const slots=[...[wed,thu].flatMap((ids,d)=>ids.map((id,i)=>({id,dia_semana:d+3,inicio:start[i],fim:end[i],turno_id:"matinal" as const})))];
 const item=(slot_id:string,link:string|null=null)=>({slot_id,disciplina_id:subject,professor_id:teacher,sala_id:null,aula_conjunta_turma_id:link});
 const link=(slot_id:string,turma_id:string)=>({slot_id,disciplina_id:subject,professor_id:teacher,sala_id:null,ancora_id:b,turma_id,grupo:false});
 const common={slots,subjects:[{id:subject,curso_matriz_id:subject,nome:"História",professor:"P",professor_id:teacher,carga:3}],joint_candidates:[]};
 const scope={schoolId:school,yearId:year,turmaId:a};
 let moved=0,reads=0,stale=false;
 const state=(peer:string):JointDraftState=>({links:wed.slice(0,moved).map(id=>link(id,peer)),publicar:[],revisoes:{[a]:rev,[b]:stale?"b".repeat(32):rev}});
 t.mock.method(globalThis,"fetch",async(input:string)=>{
  const p=new URL(input,"https://example.test").searchParams;
  const id=p.get("turma_id");
  if(p.get("acao")==="rascunho"){assert.equal(id,b);reads++;return Response.json({ok:true,data:state(a)});}
  return Response.json({ok:true,data:id===a?board({...common,items:wed.map((id,i)=>item(id,i<moved?b:null))}):
    board({...common,official_id:u(107),draft_id:moved?u(108):null,items:[...wed.slice(0,moved),...thu.slice(moved)].map(id=>item(id))})});
 });
 for(moved=0;moved<3;moved++){
  const result=await readJointPeers(scope,[b],subject,wed[moved],teacher,undefined,state(b));
  assert.equal(result.ready[0]?.draft?.fromSlotId,thu[moved]);
  assert.equal(result.ready[0]?.draft?.needed,true);
 }
 assert.equal(reads,2,"only compatible peers with drafts need a canonical draft read");
 moved=1;stale=true;
 await assert.rejects(readJointPeers(scope,[b],subject,wed[1],teacher,undefined,state(b)),/O horário mudou/);
});
