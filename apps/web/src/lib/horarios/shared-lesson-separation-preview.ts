import { z } from "zod";

const uuid = z.string().uuid();
const instant = z.string().datetime({ offset: true });
const revision = z.string().regex(/^[a-f0-9]{32}$/);
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?$|^24:00(?::00(?:\.0+)?)?$/);
const window = z.object({ day: z.number().int().min(1).max(7), start: clock, end: clock });

export const sharedLessonSeparationPreviewQuery = z.object({
  ano_letivo_id: uuid,
  grupo_id: uuid,
  turma_a_separar_id: uuid,
  data_efectiva: instant,
}).strict();

export const sharedLessonSeparationPreviewReceipt = z.object({
  group_id: uuid,
  primary_turma_id: uuid,
  leaving_turma_id: uuid,
  effective_from: instant,
  revisions: z.record(uuid,revision),
  counts_by_turma: z.record(uuid,z.number().int().nonnegative()),
  remaining_turma_ids: z.array(uuid).min(1).max(59),
  dissolves_group: z.boolean(),
  new_anchor_turma_id: uuid.nullable(),
  tempos: z.array(z.object({
    occurrence_no: z.number().int().positive(),
    primary_slot_id: uuid,
    secondary_slot_id: uuid,
    source: window,
    destination: window.extend({ first_at: instant }),
  })).min(1).max(30),
}).superRefine((plan, ctx) => {
  const has = (id: string) => Object.prototype.hasOwnProperty.call(plan.revisions,id);
  const remaining = new Set(plan.remaining_turma_ids);
  const counted = new Set(Object.keys(plan.counts_by_turma));
  if (plan.primary_turma_id === plan.leaving_turma_id || !has(plan.primary_turma_id) || !has(plan.leaving_turma_id) ||
    remaining.size!==plan.remaining_turma_ids.length || remaining.has(plan.leaving_turma_id) || !remaining.has(plan.primary_turma_id) ||
    remaining.size+1!==Object.keys(plan.revisions).length || [...remaining].some(id=>!has(id)||!counted.has(id)) ||
    counted.size!==remaining.size+1 || !counted.has(plan.leaving_turma_id) ||
    plan.dissolves_group!==(remaining.size===1) ||
    (plan.new_anchor_turma_id!==null && (plan.dissolves_group || !remaining.has(plan.new_anchor_turma_id))) ||
    new Set(plan.tempos.map(row=>row.occurrence_no)).size !== plan.tempos.length ||
    new Set(plan.tempos.map(row=>row.primary_slot_id)).size !== plan.tempos.length ||
    new Set(plan.tempos.map(row=>row.secondary_slot_id)).size !== plan.tempos.length ||
    plan.tempos.some(row=>Date.parse(row.destination.first_at)<Date.parse(plan.effective_from))) {
    ctx.addIssue({code:"custom",message:"Prévia de separação incoerente."});
  }
});
export type SharedLessonSeparationPlan = z.infer<typeof sharedLessonSeparationPreviewReceipt>;
type Query = z.infer<typeof sharedLessonSeparationPreviewQuery>;

export function matchSharedLessonSeparationPreview(value: unknown, query: Query): SharedLessonSeparationPlan | null {
  const parsed = sharedLessonSeparationPreviewReceipt.safeParse(value);
  if (!parsed.success) return null;
  const plan = parsed.data;
  return plan.group_id === query.grupo_id && plan.leaving_turma_id === query.turma_a_separar_id &&
    Date.parse(plan.effective_from) === Date.parse(query.data_efectiva) ? plan : null;
}

export async function readSharedLessonSeparationPreview(schoolId: string, query: Query, signal: AbortSignal) {
  const params = new URLSearchParams({ acao: "prever_separacao", ...query });
  const response = await fetch(`/api/escolas/${encodeURIComponent(schoolId)}/horarios/aulas-partilhadas?${params}`, { cache: "no-store", signal });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result?.ok) throw new Error(result?.error ?? "Não foi possível confirmar os tempos de destino.");
  const plan = matchSharedLessonSeparationPreview(result.data, query);
  if (!plan) throw new Error("O horário mudou. Actualize o quadro e tente novamente.");
  return plan;
}
