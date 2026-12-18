import test from "node:test";
import assert from "node:assert/strict";
import { sharedLessonReadReceiptSchema, sharedLessonReceiptSchema, sharedLessonRpcArgs, sharedLessonWriteFailure, sharedLessonWriteSchema } from "../../src/lib/horarios/shared-lesson-write";
const id = (i: number) => "77900000-0000-4000-8000-" + String(i).padStart(12,"0");
const join = {
  expected_school_id:id(1),expected_actor_id:id(2),ano_letivo_id:id(3),turma_origem_id:id(4),
  turma_par_id:id(5),revisao_origem:"a".repeat(32),revisao_par:"b".repeat(32),disciplina_id:id(6),
  acao:"join",tempos:[{primary_slot_id:id(7),secondary_slot_id:id(8),secondary_from_slot_id:id(9)}],
};
test("a single writer request preserves both revisions and slot pairs without forwarding actor, teacher or room", () => {
  const payload=sharedLessonRpcArgs(id(1),sharedLessonWriteSchema.parse(join));
  assert.deepEqual(payload.p_slots,join.tempos);
  assert.deepEqual([payload.p_primary_revision,payload.p_secondary_revision],[join.revisao_origem,join.revisao_par]);
  assert.equal("expected_actor_id" in payload,false);
  assert.equal(sharedLessonWriteSchema.safeParse({...join,professor_id:id(10)}).success,false);
  assert.equal(sharedLessonWriteSchema.safeParse({...join,sala_id:id(11)}).success,false);
});
test("two different classes, unique slots and a group ID for separating are mandatory",()=>{
  assert.equal(sharedLessonWriteSchema.safeParse({...join,turma_par_id:join.turma_origem_id}).success,false);
  assert.equal(sharedLessonWriteSchema.safeParse({...join,tempos:[...join.tempos,...join.tempos]}).success,false);
  const separate={...join,acao:"separate",tempos:[{primary_slot_id:id(7),secondary_slot_id:id(10)}]};
  assert.equal(sharedLessonWriteSchema.safeParse(separate).success,false);
  assert.equal(sharedLessonRpcArgs(id(1),sharedLessonWriteSchema.parse({...separate,grupo_id:id(11)})).p_group,id(11));
});
test("writer error messages do not leak database diagnostics and stale/conflict responses are recoverable",()=>{
  assert.equal(sharedLessonWriteFailure("40001","private").status,409);
  assert.equal(sharedLessonWriteFailure("42501","private").status,403);
  assert.equal(sharedLessonWriteFailure("PGRST202").status,503);
  assert.equal(sharedLessonWriteFailure("23514","HORARIO_CONFLICT private").status,409);
  assert.doesNotMatch(JSON.stringify(sharedLessonWriteFailure("XX000","private")),/private/);
  assert.equal(sharedLessonReceiptSchema.safeParse({group_id:id(1),action:"join"}).success,false);
});

test("write and readback accept actual timestamptz receipts, not pretend scheduled dates",()=>{
  const receipt={group_id:id(11),action:"join",valid_from:"2026-12-18T20:20:01.123+00:00",valid_until:null,
    primary_revision:join.revisao_origem,secondary_revision:join.revisao_par,primary_official_id:id(12),secondary_official_id:id(13)};
  assert.equal(sharedLessonReceiptSchema.safeParse(receipt).success,true);
  assert.equal(sharedLessonReceiptSchema.safeParse({...receipt,valid_from:"2026-12-18"}).success,false);
  const group={...receipt,primary_turma_id:join.turma_origem_id,secondary_turma_id:join.turma_par_id,subject_id:join.disciplina_id,
    professor_id:id(14),room_id:id(15),slots:[{primary_slot_id:id(7),secondary_slot_id:id(8)}]};
  assert.equal(sharedLessonReadReceiptSchema.safeParse({group}).success,true);
  assert.equal(sharedLessonReadReceiptSchema.safeParse({group:null}).success,true);
});
