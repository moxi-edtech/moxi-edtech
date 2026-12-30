import test from "node:test";
import assert from "node:assert/strict";
import { sharedLessonAdoptionRequestSchema, sharedLessonAdoptionReceipt, verifiedAdoptionPreview, sharedLessonCancelSeparationReceipt, sharedLessonCancelSeparationSchema, sharedLessonReadReceiptSchema, sharedLessonReceiptSchema, sharedLessonRpcArgs, sharedLessonWriteFailure, sharedLessonWriteSchema } from "../../src/lib/horarios/shared-lesson-write";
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

test("separate defaults to automatic destinations and carries an optional effective moment", () => {
  const separate = { ...join, acao: "separate", grupo_id: id(11), tempos: undefined,
    data_efectiva: "2026-12-21T08:00:00+01:00" };
  const parsed = sharedLessonWriteSchema.parse(separate);
  assert.deepEqual(parsed.tempos, []);
  const payload = sharedLessonRpcArgs(id(1), parsed);
  assert.equal(payload.p_effective_from, "2026-12-21T08:00:00+01:00");
  assert.equal(payload.p_group, id(11));
  assert.equal(payload.p_teacher, null);
  assert.equal(payload.p_revisions, null);
  assert.equal(sharedLessonWriteSchema.safeParse({ ...separate, data_efectiva: "2026-12-21" }).success, false);
});

test("edit carries room, new anchor times and every member revision, and must change something", () => {
  const edit = { ...join, acao: "edit", grupo_id: id(11), sala_id: id(12),
    tempos: [{ primary_slot_id: id(7), secondary_slot_id: id(13) }],
    revisoes: { [join.turma_origem_id]: join.revisao_origem, [join.turma_par_id]: join.revisao_par, [id(14)]: "c".repeat(32) } };
  const payload = sharedLessonRpcArgs(id(1), sharedLessonWriteSchema.parse(edit));
  assert.equal(payload.p_room, id(12));
  assert.deepEqual(payload.p_revisions, edit.revisoes);
  assert.deepEqual(payload.p_slots, edit.tempos);
  const { sala_id, tempos, ...noChange } = edit;
  assert.equal(sharedLessonWriteSchema.safeParse(noChange).success, false);
  assert.equal(sharedLessonWriteSchema.safeParse({ ...edit, revisoes: { [join.turma_origem_id]: join.revisao_origem } }).success, false);
  const teacher = sharedLessonRpcArgs(id(1), sharedLessonWriteSchema.parse(
    { ...noChange, professor_id: id(15) }));
  assert.equal(sharedLessonWriteSchema.safeParse({ ...noChange, professor_id: id(15), sala_id: null }).success, false);
  assert.equal(teacher.p_teacher, id(15));
  assert.equal(teacher.p_room, null);
});

test("receipts and readback carry members, pending separation and occurrence slots", () => {
  const member = (turma: number, anchor: boolean, left_at: string | null = null) => ({
    turma_id: id(turma), revision: "d".repeat(32), official_id: id(20 + turma), anchor, left_at });
  const receipt = { group_id: id(11), action: "separate", valid_from: "2026-12-18T20:20:01+00:00",
    valid_until: null, effective_from: "2026-12-21T07:00:00+00:00", separation_pending: true,
    members: [member(4, true), member(5, false, "2026-12-21T07:00:00+00:00"), member(14, false)],
    primary_revision: join.revisao_origem, secondary_revision: join.revisao_par,
    primary_official_id: id(12), secondary_official_id: id(13) };
  assert.equal(sharedLessonReceiptSchema.safeParse(receipt).success, true);
  const group = { ...receipt, primary_turma_id: join.turma_origem_id, secondary_turma_id: join.turma_par_id,
    subject_id: join.disciplina_id, professor_id: id(16), room_id: null,
    slots: [{ occurrence_no: 1, turma_id: id(4), slot_id: id(7) },
            { occurrence_no: 1, turma_id: id(5), slot_id: id(8) },
            { occurrence_no: 1, turma_id: id(14), slot_id: id(17) }] };
  delete (group as Record<string, unknown>).action;
  assert.equal(sharedLessonReadReceiptSchema.safeParse({ group }).success, true);
});

test("every writer reason maps to its own plain message, never a generic conflict", () => {
  const reasons = ["NEEDS_PUBLISHED_BOARDS", "OFFERING_OR_TEACHER_CHANGED", "GROUP_EXISTS",
    "ANCHOR_ALREADY_SHARED", "NO_FREE_SLOT", "EFFECTIVE_IN_PAST", "DESTINATION_BUSY",
    "TIME_MISMATCH", "GROUP_STALE", "SECONDARY_CHANGED", "ANCHOR_CHANGED", "SLOT_STALE",
    "OFFICIAL_DETACHED", "INVALID_SLOTS"];
  const messages = new Set<string>();
  for (const reason of reasons) {
    const failure = sharedLessonWriteFailure("23514", `SHARED_LESSON_${reason} private detail`);
    assert.equal(failure.code, `SHARED_LESSON_${reason}`, reason);
    assert.doesNotMatch(failure.error, /SHARED_LESSON|private/, reason);
    messages.add(failure.error);
  }
  assert.equal(messages.size, reasons.length);
  assert.match(sharedLessonWriteFailure("23514", "SHARED_LESSON_OFFICIAL_DETACHED").error, /Separar/);
  assert.match(sharedLessonWriteFailure("23514", "SHARED_LESSON_GROUP_EXISTS").error, /já faz parte/);
});

test("cancellation requires exact context and scope; only boolean true is a receipt", () => {
  const scope = { acao:"cancel_separation", expected_school_id:id(1), expected_actor_id:id(2),
    ano_letivo_id:id(3), grupo_id:id(6), turma_a_separar_id:id(5) };
  assert.equal(sharedLessonCancelSeparationSchema.safeParse(scope).success, true);
  assert.equal(sharedLessonCancelSeparationSchema.safeParse({...scope, expected_actor_id:undefined}).success, false);
  assert.equal(sharedLessonCancelSeparationSchema.safeParse({...scope, p_school:id(11)}).success, false);
  for (const value of [null, undefined, false, "true", [true], {ok:true}])
    assert.equal(sharedLessonCancelSeparationReceipt(value,id(6)), null);
  assert.deepEqual(sharedLessonCancelSeparationReceipt(true,id(6)), {action:"cancel_separation",group_id:id(6)});
  const failure = sharedLessonWriteFailure("55000","SHARED_LESSON_SCHEDULER_UNAVAILABLE deployment details");
  assert.equal(failure.status,503);
  assert.match(failure.error,/O horário mantém-se/);
  assert.doesNotMatch(failure.error,/deployment details/);
});

test("legacy adoption only accepts exact complete scoped room-free occurrence proof",()=>{
  const request={acao:"adopt_legacy",expected_school_id:id(1),expected_actor_id:id(2),ano_letivo_id:id(3),
    turma_origem_id:id(4),turma_par_id:id(5),disciplina_id:id(6),confirmation:"a".repeat(32)};
  assert.equal(sharedLessonAdoptionRequestSchema.safeParse(request).success,true);
  assert.equal(sharedLessonAdoptionRequestSchema.safeParse({...request,turma_par_id:id(4)}).success,false);
  assert.equal(sharedLessonAdoptionRequestSchema.safeParse({...request,confirmation:"bad"}).success,false);
  const members=[4,5,9].map(i=>({turma_id:id(i),revision:"b".repeat(32),official_id:id(i+20)}));
  const slots=[4,5,9].map(i=>({turma_id:id(i),slot_id:id(i+30),occurrence_no:1,day:1,start:"08:00",end:"08:45"}));
  const plan={status:"ready",school_id:id(1),year_id:id(3),subject_id:id(6),anchor_id:id(4),professor_id:id(7),room_id:null,
    occurrence_count:1,members,slots,confirmation:"c".repeat(32)};
  assert.equal(verifiedAdoptionPreview(plan,id(1),request)?.status,"ready");
  assert.equal(verifiedAdoptionPreview({...plan,slots:[...slots.slice(0,2),slots[0]]},id(1),request),null);
  assert.equal(verifiedAdoptionPreview({...plan,slots:[...slots.slice(0,2),{...slots[2],end:"08:50"}]},id(1),request),null);
  assert.equal(verifiedAdoptionPreview(plan,id(99),request),null);
  assert.equal(verifiedAdoptionPreview({status:"blocked"},id(1),request)?.status,"blocked");
  assert.equal(sharedLessonAdoptionReceipt({status:"ready",group_id:id(1)}),null);
  assert.deepEqual(sharedLessonAdoptionReceipt({status:"adopted",group_id:id(1)}),{action:"adopt_legacy",group_id:id(1)});
});


test("deterministic stale shared lesson remains human-readable HTTP409",()=>{
  const failure=sharedLessonWriteFailure("PT409","SHARED_LESSON_STALE");
  assert.equal(failure.status,409);
  assert.equal(failure.code,"SHARED_LESSON_STALE");
  assert.match(failure.error,/Actualize os dois quadros/);
});
