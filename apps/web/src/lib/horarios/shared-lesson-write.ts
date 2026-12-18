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
export const sharedLessonWriteSchema = z.discriminatedUnion("acao", [
  z.object({
    ...fields, acao: z.literal("join"),
    tempos: z.array(z.object({
      primary_slot_id: uuid, secondary_slot_id: uuid, secondary_from_slot_id: uuid.optional(),
    }).strict()).min(1).max(30),
  }).strict(),
  z.object({
    ...fields, acao: z.literal("separate"), grupo_id: uuid,
    tempos: z.array(z.object({ primary_slot_id: uuid, secondary_slot_id: uuid }).strict()).max(30).default([]),
  }).strict(),
]).superRefine((body, ctx) => {
  const distinct = (list: readonly string[]) => new Set(list).size === list.length;
  if (body.turma_origem_id === body.turma_par_id) ctx.addIssue({
    code: "custom", path: ["turma_par_id"], message: "Seleccione outra turma.",
  });
  if (!distinct(body.tempos.map(time => time.primary_slot_id)) || !distinct(body.tempos.map(time => time.secondary_slot_id)) ||
      (body.acao === "join" && !distinct(body.tempos.flatMap(time => time.secondary_from_slot_id ? [time.secondary_from_slot_id] : [])))) {
    ctx.addIssue({ code: "custom", path: ["tempos"], message: "O mesmo tempo não pode entrar duas vezes." });
  }
});

type Request = z.infer<typeof sharedLessonWriteSchema>;
export const sharedLessonReceiptSchema = z.object({
  group_id: uuid,
  action: z.enum(["join","separate"]),
  valid_from: instant,
  valid_until: instant.nullable(),
  primary_revision: revision,
  secondary_revision: revision,
  primary_official_id: uuid,
  secondary_official_id: uuid,
});

export const sharedLessonReadSchema = z.object({
  ano_letivo_id: uuid, turma_origem_id: uuid, turma_par_id: uuid, disciplina_id: uuid,
}).strict().refine(args => args.turma_origem_id !== args.turma_par_id);
export const sharedLessonReadReceiptSchema = z.object({
  group: sharedLessonReceiptSchema.omit({ action:true }).extend({
    primary_turma_id: uuid, secondary_turma_id: uuid, subject_id: uuid,
    professor_id: uuid, room_id: uuid.nullable(),
    slots: z.array(z.object({primary_slot_id:uuid,secondary_slot_id:uuid})).min(1).max(30),
  }).nullable(),
});

export function sharedLessonRpcArgs(school: string, request: Request) {
  return {
    p_school: school, p_year: request.ano_letivo_id,
    p_primary_turma: request.turma_origem_id, p_secondary_turma: request.turma_par_id,
    p_primary_revision: request.revisao_origem, p_secondary_revision: request.revisao_par,
    p_subject: request.disciplina_id, p_slots: request.tempos, p_action: request.acao,
    ...(request.acao === "separate" ? { p_group: request.grupo_id } : {}),
  };
}

export function sharedLessonWriteFailure(code: string | undefined, databaseMessage = "") {
  if (code === "42501") return { status:403, code:"SHARED_LESSON_FORBIDDEN", error:"Sem permissão para alterar os horários destas turmas." };
  if (code === "40001" || code === "55P03") return { status:409, code:"SHARED_LESSON_STALE", error:"Um dos horários mudou ou está a ser editado. Actualize os dois quadros antes de repetir." };
  if (code === "PGRST202" || code === "42883") return { status:503, code:"SHARED_LESSON_UNAVAILABLE", error:"A gravação de aulas conjuntas ainda não está disponível." };
  if (databaseMessage.includes("SHARED_LESSON_NO_FREE_SLOT")) return {status:409,code:"SHARED_LESSON_NO_FREE_SLOT",error:"Não existe um tempo disponível para a turma, o professor e a sala no mesmo turno e com a mesma duração."};
  if (databaseMessage.includes("SHARED_LESSON_NEEDS_PUBLISHED_BOARDS")) return {status:409,code:"SHARED_LESSON_NEEDS_PUBLISHED_BOARDS",error:"Os dois horários precisam estar publicados e sem rascunhos por publicar."};
  if (/HORARIO_CONFLICT|SHARED_LESSON_(CONFLICT|DRAFT|MISMATCH|PENDING)/.test(databaseMessage) || code === "PT409" || code === "23514" || code === "23505") return {
    status:409, code:"SHARED_LESSON_CONFLICT", error:"Não foi possível conciliar os dois horários. Reveja os tempos, a disciplina e o professor nos quadros.",
  };
  if (code === "22023" || code === "22P02") return {status:422,code:"SHARED_LESSON_INVALID",error:"A combinação seleccionada não é válida para estas turmas."};
  return {status:500,code:"SHARED_LESSON_WRITE_ERROR",error:"Não foi possível confirmar a alteração da aula conjunta."};
}
