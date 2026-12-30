import assert from "node:assert/strict";
import {test} from "node:test";
import {sharedLessonRpcArgs, sharedLessonWriteSchema} from "../../src/lib/horarios/shared-lesson-write";
import {matchSharedLessonSeparationPreview, readSharedLessonSeparationPreview} from "../../src/lib/horarios/shared-lesson-separation-preview";

const id=(n:number)=>"10000000-0000-4000-8000-"+String(n).padStart(12,"0");
const rev="a".repeat(32), bRev="b".repeat(32);
const when="2026-12-21T07:00:00Z";
const query={ano_letivo_id:id(1),grupo_id:id(2),turma_a_separar_id:id(3),data_efectiva:when};
const week={day:1,start:"08:00",end:"08:45"};
const move={occurrence_no:1,primary_slot_id:id(4),secondary_slot_id:id(5),source:week,
 destination:{day:2,start:"08:00",end:"08:45",first_at:"2026-12-22T07:00:00Z"}};
const plan={group_id:id(2),primary_turma_id:id(6),leaving_turma_id:id(3),effective_from:"2026-12-21T08:00:00+01:00",
 revisions:{[id(3)]:bRev,[id(6)]:rev},counts_by_turma:{[id(3)]:18,[id(6)]:11},
 remaining_turma_ids:[id(6)],dissolves_group:true,new_anchor_turma_id:null,tempos:[move]};

test("exact authorized readback retains absolute school time, all revisions and destination",()=>{
 assert.deepEqual(matchSharedLessonSeparationPreview(plan,query),plan);
 assert.equal(matchSharedLessonSeparationPreview({...plan,group_id:id(9)},query),null);
 assert.equal(matchSharedLessonSeparationPreview({...plan,leaving_turma_id:id(9)},query),null);
 assert.equal(matchSharedLessonSeparationPreview({...plan,effective_from:"2026-12-21T08:01:00+01:00"},query),null);
 assert.equal(matchSharedLessonSeparationPreview({...plan,revisions:{[id(3)]:bRev}},query),null);
 assert.equal(matchSharedLessonSeparationPreview({...plan,tempos:[{...move,destination:{...move.destination,first_at:"2026-12-20T07:00:00Z"}}]},query),null);
 assert.equal(matchSharedLessonSeparationPreview({...plan,tempos:[move,move]},query),null);
 assert.equal(matchSharedLessonSeparationPreview({...plan,counts_by_turma:{[id(3)]:18,[id(8)]:11}},query),null);
 assert.equal(matchSharedLessonSeparationPreview({...plan,dissolves_group:false},query),null);
 assert.equal(matchSharedLessonSeparationPreview({...plan,new_anchor_turma_id:id(6)},query),null);
});
test("preview requests only the scoped reader, then confirmation preserves its exact plan",async()=>{
 const old=globalThis.fetch;
 globalThis.fetch=async(input,init)=>{
   const u=new URL(String(input),"https://school.example");
   assert.equal(u.pathname,`/api/escolas/${id(7)}/horarios/aulas-partilhadas`);
   assert.equal(u.searchParams.get("acao"),"prever_separacao");
   assert.equal(u.searchParams.get("turma_a_separar_id"),id(3));
   assert.equal(init?.method,undefined);
   assert.equal(init?.cache,"no-store");
   return Response.json({ok:true,data:plan});
 };
 try{
  const read=await readSharedLessonSeparationPreview(id(7),query,new AbortController().signal);
  const {primary_slot_id,secondary_slot_id}=read.tempos[0];
  const confirmation={acao:"separate" as const,expected_school_id:id(7),expected_actor_id:id(8),ano_letivo_id:id(1),
    grupo_id:id(2),turma_origem_id:read.primary_turma_id,turma_par_id:read.leaving_turma_id,disciplina_id:id(9),
    revisao_origem:rev,revisao_par:bRev,revisoes:read.revisions,tempos:[{primary_slot_id,secondary_slot_id}],data_efectiva:read.effective_from};
  const rpc=sharedLessonRpcArgs(id(7),sharedLessonWriteSchema.parse(confirmation));
  assert.deepEqual(rpc.p_revisions,plan.revisions);
  assert.deepEqual(rpc.p_slots,[{primary_slot_id,secondary_slot_id}]);
  assert.equal(rpc.p_effective_from,plan.effective_from);
  assert.equal(sharedLessonWriteSchema.safeParse({...confirmation,revisao_par:rev}).success,false);
 }finally{globalThis.fetch=old;}
});
