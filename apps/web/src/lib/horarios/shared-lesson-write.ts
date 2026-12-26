import { z } from "zod";

const uuid = z.string().uuid();
const revision = z.string().regex(/^[a-f0-9]{32}$/);
const instant = z.string().datetime({ offset: true });
const fields = {
  expected_school_id: uuid,
  expected_actor_id: uuid,
  ano_letivo_id: uuid,
  turma_origem_id: uuid,
  turma_par_id: uuid,
  revisao_origem: revision,
  revisao_par: revision,
  disciplina_id: uuid,
};
export const sharedLessonCancelSeparationSchema = z.object({
  acao: z.literal("cancel_separation"),
  expected_school_id: uuid,
  expected_actor_id: uuid,
  ano_letivo_id: uuid,
  grupo_id: uuid,
  turma_a_separar_id: uuid,
}).strict();

export function sharedLessonCancelSeparationReceipt(data: unknown, groupId: string) {
  return data === true ? { action: "cancel_separation" as const, group_id: groupId } : null;
}

const joinTempo = z.object({
  primary_slot_id: uuid, secondary_slot_id: uuid, secondary_from_slot_id: uuid.optional(),
}).strict();
const pairTempo = z.object({ primary_slot_id: uuid, secondary_slot_id: uuid }).strict();

export const sharedLessonWriteSchema = z.discriminatedUnion("acao", [
  z.object({
    ...fields, acao: z.literal("join"),
    tempos: z.array(joinTempo).min(1).max(30),
  }).strict(),
  z.object({
    ...fields, acao: z.literal("separate"), grupo_id: uuid,
    // Empty means the writer allocates free destination times itself.
    tempos: z.array(pairTempo).max(30).default([]),
    // When the separation takes effect; absent means from the next lesson
    // the caller confirmed. The writer rejects a moment already past.
    data_efectiva: instant.optional(),
    revisoes: z.record(uuid, revision).optional(),
  }).strict(),
  z.object({
    ...fields, acao: z.literal("edit"), grupo_id: uuid,
    professor_id: uuid.optional(),
    // The current writer preserves the assigned room when this value is absent.
    sala_id: uuid.optional(),
    // primary_slot_id is the current anchor time, secondary_slot_id the new one.
    tempos: z.array(pairTempo).min(1).max(30).optional(),
    // Current revision of every member class, keyed by turma_id.
    revisoes: z.record(uuid, revision),
  }).strict(),
]).superRefine((body, ctx) => {
  const distinct = (list: readonly string[]) => new Set(list).size === list.length;
  if (body.turma_origem_id === body.turma_par_id) ctx.addIssue({
    code: "custom", path: ["turma_par_id"], message: "Seleccione outra turma.",
  });
  const tempos = body.tempos ?? [];
  const movedFrom = body.acao === "join"
    ? body.tempos.flatMap(time => time.secondary_from_slot_id ? [time.secondary_from_slot_id] : []) : [];
  if (!distinct(tempos.map(time => time.primary_slot_id)) || !distinct(tempos.map(time => time.secondary_slot_id)) ||
      !distinct(movedFrom)) {
    ctx.addIssue({ code: "custom", path: ["tempos"], message: "O mesmo tempo não pode entrar duas vezes." });
  }
  if (body.acao === "separate" && body.revisoes &&
      (!body.revisoes[body.turma_origem_id] || !body.revisoes[body.turma_par_id] ||
        body.revisoes[body.turma_origem_id] !== body.revisao_origem || body.revisoes[body.turma_par_id] !== body.revisao_par)) {
    ctx.addIssue({ code:"custom", path:["revisoes"], message:"A prévia da separação já não corresponde ao quadro." });
  }
  if (body.acao === "edit") {
    if (body.professor_id === undefined && body.sala_id === undefined && !body.tempos?.length) {
      ctx.addIssue({ code: "custom", path: ["acao"], message: "Escolha o que quer alterar na aula conjunta." });
    }
    for (const turmaId of [body.turma_origem_id, body.turma_par_id]) {
      if (!body.revisoes[turmaId]) ctx.addIssue({
        code: "custom", path: ["revisoes"], message: "Falta a revisão actual de uma das turmas da aula conjunta.",
      });
    }
  }
});

type Request = z.infer<typeof sharedLessonWriteSchema>;
export type SharedLessonWriteRequest = Request;

const memberSchema = z.object({
  turma_id: uuid,
  revision,
  official_id: uuid,
  anchor: z.boolean(),
  left_at: instant.nullable().default(null),
  separation_error: z.string().nullable().optional(),
});
export type SharedLessonMember = z.infer<typeof memberSchema>;

export const sharedLessonReceiptSchema = z.object({
  group_id: uuid,
  action: z.enum(["join", "separate", "edit"]),
  valid_from: instant,
  valid_until: instant.nullable(),
  effective_from: instant.nullable().default(null),
  separation_pending: z.boolean().default(false),
  members: z.array(memberSchema).max(60).default([]),
  primary_revision: revision,
  secondary_revision: revision,
  primary_official_id: uuid,
  secondary_official_id: uuid,
});
export type SharedLessonReceipt = z.infer<typeof sharedLessonReceiptSchema>;

// One weekly occurrence of the joint lesson, one row per member class.
// The legacy pair shape is still accepted so an older read response parses.
const occurrenceSlotSchema = z.object({
  occurrence_no: z.number().int().min(1), turma_id: uuid, slot_id: uuid,
});
const legacySlotSchema = z.object({ primary_slot_id: uuid, secondary_slot_id: uuid });
export type SharedLessonGroupSlot = z.infer<typeof occurrenceSlotSchema> | z.infer<typeof legacySlotSchema>;

export const sharedLessonReadSchema = z.object({
  ano_letivo_id: uuid, turma_origem_id: uuid, turma_par_id: uuid, disciplina_id: uuid,
}).strict().refine(args => args.turma_origem_id !== args.turma_par_id);
export const sharedLessonReadReceiptSchema = z.object({
  group: sharedLessonReceiptSchema.omit({ action: true }).extend({
    primary_turma_id: uuid, secondary_turma_id: uuid, subject_id: uuid,
    professor_id: uuid, room_id: uuid.nullable(),
    slots: z.array(z.union([occurrenceSlotSchema, legacySlotSchema])).min(1).max(180),
  }).nullable(),
});
export type SharedLessonGroup = NonNullable<z.infer<typeof sharedLessonReadReceiptSchema>["group"]>;

export const sharedLessonAdoptionRequestSchema = z.object({
  acao: z.literal("adopt_legacy"), expected_school_id: uuid, expected_actor_id: uuid,
  ano_letivo_id: uuid, turma_origem_id: uuid, turma_par_id: uuid, disciplina_id: uuid, confirmation: revision,
}).strict().refine(args => args.turma_origem_id !== args.turma_par_id);
export const sharedLessonAdoptionPreviewSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("none") }),
  z.object({ status: z.literal("blocked") }),
  z.object({
    status: z.literal("ready"), school_id: uuid, year_id: uuid, subject_id: uuid,
    anchor_id: uuid, professor_id: uuid, room_id: uuid.nullable(), confirmation: revision,
    occurrence_count: z.number().int().min(1).max(30),
    members: z.array(z.object({ turma_id: uuid, revision, official_id: uuid })).min(2).max(40),
    slots: z.array(occurrenceSlotSchema.extend({day:z.number().int().min(1).max(7),start:z.string(),end:z.string()})).min(2).max(1200),
  }),
]);
export type SharedLessonAdoptionPreview = z.infer<typeof sharedLessonAdoptionPreviewSchema>;
export function verifiedAdoptionPreview(data: unknown, school: string, body: z.infer<typeof sharedLessonReadSchema>) {
  const result = sharedLessonAdoptionPreviewSchema.safeParse(data);
  if (!result.success) return null;
  const plan = result.data;
  if (plan.status !== "ready") return plan;
  const memberIds = new Set(plan.members.map(m=>m.turma_id));
  if (plan.school_id!==school || plan.year_id!==body.ano_letivo_id || plan.subject_id!==body.disciplina_id ||
      !memberIds.has(body.turma_origem_id) || !memberIds.has(body.turma_par_id) || !memberIds.has(plan.anchor_id) ||
      memberIds.size!==plan.members.length || plan.slots.length!==plan.occurrence_count*memberIds.size) return null;
  for(let n=1;n<=plan.occurrence_count;n++){
    const slots=plan.slots.filter(s=>s.occurrence_no===n);
    if(slots.length!==memberIds.size || new Set(slots.map(s=>s.turma_id)).size!==memberIds.size ||
      slots.some(s=>!memberIds.has(s.turma_id)) ||
      new Set(slots.map(s=>JSON.stringify([s.day,s.start,s.end]))).size!==1)return null;
  }
  return plan;
}
export function sharedLessonAdoptionReceipt(data:unknown){
  const result=z.object({status:z.literal("adopted"),group_id:uuid}).safeParse(data);
  return result.success?{action:"adopt_legacy" as const,group_id:result.data.group_id}:null;
}

export function sharedLessonReadMatchesOrigin(
  group: SharedLessonGroup,
  args: z.infer<typeof sharedLessonReadSchema>,
): boolean {
  if (group.subject_id !== args.disciplina_id || group.primary_turma_id === group.secondary_turma_id) return false;
  if (!group.members.length) {
    const pair = [args.turma_origem_id, args.turma_par_id];
    return pair.includes(group.primary_turma_id) && pair.includes(group.secondary_turma_id);
  }
  const memberIds = new Set(group.members.map(member => member.turma_id));
  return memberIds.size === group.members.length &&
    memberIds.has(group.primary_turma_id) &&
    memberIds.has(group.secondary_turma_id) &&
    memberIds.has(args.turma_origem_id);
}

export function sharedLessonRpcArgs(school: string, request: Request) {
  return {
    p_school: school, p_year: request.ano_letivo_id,
    p_primary_turma: request.turma_origem_id, p_secondary_turma: request.turma_par_id,
    p_primary_revision: request.revisao_origem, p_secondary_revision: request.revisao_par,
    p_subject: request.disciplina_id, p_slots: request.tempos ?? [], p_action: request.acao,
    p_group: request.acao === "join" ? null : request.grupo_id,
    p_effective_from: request.acao === "separate" ? request.data_efectiva ?? null : null,
    p_teacher: request.acao === "edit" ? request.professor_id ?? null : null,
    // p_room NULL preserves the current optional room; never invent a room.
    p_room: request.acao === "edit" ? request.sala_id ?? null : null,
    p_revisions: request.acao === "join" ? null : request.revisoes ?? null,
  };
}

// Every reason the writer can refuse with, in plain language for the screen.
// The code stays in the API `code` field; the text never carries it.
const reasons: Record<string, { status: number; error: string }> = {
  CUTOVER_TOO_CLOSE: { status: 409, error: "A separação ficaria demasiado perto de uma aula. Escolha outra data para manter o horário intacto." },
  SCHEDULER_UNAVAILABLE: { status: 503, error: "O serviço de separações não está disponível agora. O horário mantém-se. Tente novamente mais tarde." },
  NEEDS_PUBLISHED_BOARDS: { status: 409, error: "Falta publicar o horário de uma das turmas, ou há um rascunho por publicar. Publique os horários antes de continuar." },
  OFFERING_OR_TEACHER_CHANGED: { status: 409, error: "O professor desta disciplina é diferente entre as turmas ou ainda não está atribuído numa delas. Confirme a atribuição do professor antes de repetir." },
  GROUP_EXISTS: { status: 409, error: "Uma destas turmas já faz parte de uma aula conjunta desta disciplina." },
  ANCHOR_ALREADY_SHARED: { status: 409, error: "Este tempo já está partilhado com outra turma." },
  NO_FREE_SLOT: { status: 409, error: "Não existe um tempo disponível para a turma, o professor e a sala no mesmo turno e com a mesma duração." },
  EFFECTIVE_IN_PAST: { status: 422, error: "A data escolhida para a separação já passou. Escolha uma data futura." },
  DESTINATION_BUSY: { status: 409, error: "O tempo de destino já está ocupado numa das turmas. Escolha outro tempo." },
  TIME_MISMATCH: { status: 409, error: "Os tempos seleccionados não coincidem entre as turmas. Actualize os quadros e escolha tempos com o mesmo dia e a mesma hora." },
  GROUP_STALE: { status: 409, error: "A aula conjunta mudou entretanto. Actualize a prévia antes de repetir." },
  SECONDARY_CHANGED: { status: 409, error: "O horário da outra turma mudou entretanto. Actualize os quadros antes de repetir." },
  ANCHOR_CHANGED: { status: 409, error: "O tempo principal da aula conjunta mudou entretanto. Actualize os quadros antes de repetir." },
  SLOT_STALE: { status: 409, error: "Um dos tempos seleccionados já não existe ou mudou. Actualize os quadros antes de repetir." },
  OFFICIAL_DETACHED: { status: 409, error: "Esta alteração desfaz a aula conjunta. Use «Separar» ou «Editar aula conjunta» para fazer a mudança." },
  SEPARATION_PENDING: { status: 409, error: "Já existe uma separação marcada para esta aula conjunta. Aguarde que ela entre em vigor antes de fazer outra alteração." },
  EFFECTIVE_TOO_FAR: { status: 422, error: "A data escolhida para a separação está fora do ano lectivo. Escolha uma data dentro do ano." },
  TEACHER_ASSIGN_UNAVAILABLE: { status: 503, error: "A alteração do professor ainda não está disponível. Tente novamente mais tarde." },
  INVALID_SLOTS: { status: 422, error: "Os tempos seleccionados não são válidos para estas turmas. Actualize os quadros e tente outra vez." },
};

export function sharedLessonWriteFailure(code: string | undefined, databaseMessage = "") {
  if (code === "PT409" && databaseMessage.includes("SHARED_LESSON_MEMBER_LIMIT")) return {status:409,code:"SHARED_LESSON_MEMBER_LIMIT",error:"Esta aula conjunta atingiu o limite de 40 turmas."};
  if (code === "PT409" && databaseMessage.includes("SHARED_LESSON_CLASS_MISMATCH")) return {status:409,code:"SHARED_LESSON_CLASS_MISMATCH",error:"As aulas conjuntas devem pertencer à mesma classe, mesmo em cursos diferentes."};
  if (code === "PT409" && /SHARED_LESSON_GROUP_REVIEW_REQUIRED|SHARED_LESSON_OFFICIAL_DETACHED/.test(databaseMessage)) return {status:409,code:"SHARED_LESSON_GROUP_REVIEW_REQUIRED",error:"A aula conjunta já está registada. Abra o seu cartão para rever as turmas e os tempos, sem alterar as restantes aulas."};
  for (const [reason, failure] of Object.entries(reasons)) {
    if (databaseMessage.includes(`SHARED_LESSON_${reason}`)) {
      return { status: failure.status, code: `SHARED_LESSON_${reason}`, error: failure.error };
    }
  }
  if (code === "42501") return { status: 403, code: "SHARED_LESSON_FORBIDDEN", error: "Sem permissão para alterar os horários destas turmas." };
  if ((code === "PT409" && databaseMessage === "SHARED_LESSON_STALE") || code === "40001" || code === "55P03") return { status: 409, code: "SHARED_LESSON_STALE", error: "Um dos horários mudou ou está a ser editado. Actualize os dois quadros antes de repetir." };
  if (code === "PGRST202" || code === "42883") return { status: 503, code: "SHARED_LESSON_UNAVAILABLE", error: "A gravação de aulas conjuntas ainda não está disponível." };
  if (/HORARIO_CONFLICT|SHARED_LESSON_(CONFLICT|DRAFT|MISMATCH|PENDING)/.test(databaseMessage) || code === "PT409" || code === "23514" || code === "23505") return {
    status: 409, code: "SHARED_LESSON_CONFLICT", error: "Não foi possível conciliar os dois horários. Reveja os tempos, a disciplina e o professor nos quadros.",
  };
  if (code === "22023" || code === "22P02") return { status: 422, code: "SHARED_LESSON_INVALID", error: "A combinação seleccionada não é válida para estas turmas." };
  return { status: 500, code: "SHARED_LESSON_WRITE_ERROR", error: "Não foi possível confirmar a alteração da aula conjunta." };
}
