import { z } from "zod";
import { slotPermitidoParaDisciplina } from "./janela-disciplina";
import type { TimetableEditorSnapshot, TimetableScope } from "./timetable-editor-contract";

const uuid = z.string().uuid();
const revision = z.string().regex(/^[a-f0-9]{32}$/);
const revisions = z.record(uuid, revision);
const base = { expected_school_id: uuid, expected_actor_id: uuid, ano_letivo_id: uuid, turma_id: uuid, revisoes: revisions };

/** Aula conjunta por publicar: guarda nos rascunhos ou publica as turmas ligadas. */
export const jointDraftRequestSchema = z.discriminatedUnion("acao", [
  z.object({ acao: z.literal("rascunho_juntar"), ...base, disciplina_id: uuid, slot_id: uuid, sala_id: uuid.nullable(),
    turmas: z.array(z.object({ turma_id: uuid, from_slot_id: uuid.nullable() }).strict()).max(39) }).strict(),
  z.object({ acao: z.literal("rascunho_separar"), ...base, disciplina_id: uuid, slot_id: uuid }).strict(),
  z.object({ acao: z.literal("rascunho_publicar"), ...base }).strict(),
]);
export type JointDraftRequest = z.infer<typeof jointDraftRequestSchema>;

export const jointDraftReceiptSchema = z.object({
  turmas: z.array(z.object({ turma_id: uuid, revision, official_id: uuid.nullable(), draft_id: uuid.nullable() })).min(1),
});
export const jointDraftStateSchema = z.object({
  links: z.array(z.object({ slot_id: uuid, disciplina_id: uuid, professor_id: uuid.nullable(), sala_id: uuid.nullable(),
    ancora_id: uuid, turma_id: uuid, grupo: z.boolean() })),
  publicar: z.array(z.object({ turma_id: uuid, revision, completo: z.boolean(), disciplinas: z.array(z.object({ id: uuid, nome: z.string() })) })),
  revisoes: revisions,
});
export type JointDraftState = z.infer<typeof jointDraftStateSchema>;

export function jointDraftRpc(school: string, body: JointDraftRequest) {
  const scope = { p_school: school, p_year: body.ano_letivo_id, p_turma: body.turma_id, p_revisions: body.revisoes };
  if (body.acao === "rascunho_publicar") return { name: "pedagogical_shared_lesson_draft_publish_v1", args: scope };
  return { name: "pedagogical_shared_lesson_draft_v1", args: { ...scope, p_subject: body.disciplina_id, p_slot: body.slot_id,
    ...(body.acao === "rascunho_juntar" ? { p_action: "join", p_peers: body.turmas, p_room: body.sala_id } : { p_action: "leave", p_peers: [], p_room: null }) } };
}

const endpoint = (schoolId: string) => `/api/escolas/${encodeURIComponent(schoolId)}/horarios/aulas-partilhadas`;

/** null: esta escola ainda não tem a gravação em rascunho; tudo segue como antes. */
export async function readJointDraft(scope: TimetableScope, signal?: AbortSignal): Promise<JointDraftState | null> {
  const params = new URLSearchParams({ acao: "rascunho", turma_id: scope.turmaId, ano_letivo_id: scope.yearId });
  const response = await fetch(endpoint(scope.schoolId) + "?" + params, { cache: "no-store", signal });
  const body = await response.json().catch(() => null);
  if (body?.code === "SHARED_LESSON_UNAVAILABLE") return null;
  const state = jointDraftStateSchema.safeParse(body?.data);
  if (!response.ok || body?.ok !== true || !state.success) throw new Error(body?.error || "Não foi possível consultar as turmas juntas.");
  return state.data;
}

export async function postJointDraft(schoolId: string, body: JointDraftRequest) {
  const response = await fetch(endpoint(schoolId), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const result = await response.json().catch(() => null);
  const receipt = jointDraftReceiptSchema.safeParse(result?.data);
  if (!response.ok || result?.ok !== true || !receipt.success) throw new Error(result?.error || "Não foi possível confirmar. Reabra o quadro.");
  return receipt.data;
}

export type DraftPlacement = { fromSlotId: string | null; from?: { day: number; start: string } } | { reason: string };

/** Onde a aula fica na outra turma: já lá está, muda de hora, ou é nova. O
 * servidor volta a verificar tudo; aqui só se explica antes de escolher. */
export function draftPlacement(peer: TimetableEditorSnapshot, subjectId: string, professorId: string | undefined,
  at: { day: number; start: string; end: string }, linkedSlots: ReadonlySet<string> = new Set()): DraftPlacement | null {
  const subject = peer.subjects.find((row) => row.id === subjectId);
  if (!subject) return null;
  if (!professorId || !subject.professor_id) return { reason: "Professor por atribuir" };
  if (subject.professor_id !== professorId) return { reason: "Professor diferente" };
  const clock = (value: string) => value.slice(0, 5);
  const slots = new Map(peer.slots.map((slot) => [slot.id, slot]));
  const free = peer.slots.filter((slot) => slot.dia_semana === at.day && clock(slot.inicio) === clock(at.start) && clock(slot.fim) === clock(at.end)
    && (!peer.turno_turma || !slot.turno_id || slotPermitidoParaDisciplina({ turno_id: slot.turno_id, dia_semana: slot.dia_semana }, peer.turno_turma, subject.janela_horario)));
  if (!free.length) return { reason: "Sem tempo em comum" };
  const overlapping = peer.items.filter((item) => {
    const slot = slots.get(item.slot_id);
    return !!slot && slot.dia_semana === at.day && clock(slot.inicio) < clock(at.end) && clock(at.start) < clock(slot.fim);
  });
  const same = overlapping.find((item) => item.disciplina_id === subjectId && free.some((slot) => slot.id === item.slot_id));
  if (overlapping.some((item) => item !== same)) return { reason: "Hora ocupada" };
  if (same) return same.aula_conjunta_turma_id || linkedSlots.has(same.slot_id) ? { reason: "Já noutra aula conjunta" } : { fromSlotId: null };
  const placed = peer.items.filter((item) => item.disciplina_id === subjectId);
  // Só acrescenta um tempo enquanto a carga o permite; senão muda um que exista.
  if (!placed.length || (subject.carga != null && placed.length < subject.carga)) return { fromSlotId: null };
  const movable = placed.find((item) => !item.aula_conjunta_turma_id && !linkedSlots.has(item.slot_id));
  const from = movable && slots.get(movable.slot_id);
  return from ? { fromSlotId: from.id, from: { day: from.dia_semana, start: from.inicio } } : { reason: "Já noutra aula conjunta" };
}

/** O que sai com esta turma, em palavras: das outras só a disciplina junta. */
export function jointPublishLines(state: JointDraftState, turmaId: string, nameOf: (id: string) => string): string[] {
  return state.publicar.filter((row) => row.turma_id !== turmaId)
    .map((row) => `${nameOf(row.turma_id)}: ${row.completo ? "horário completo" : `só ${row.disciplinas.map((item) => item.nome).join(" e ")}`}`);
}
