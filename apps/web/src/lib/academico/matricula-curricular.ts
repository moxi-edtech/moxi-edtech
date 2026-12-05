import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "~types/supabase";

const itemSchema = z.object({
  offering_id: z.string().uuid(), disciplina_id: z.string().uuid(), nome: z.string(),
  obrigatoria: z.boolean(), selected: z.boolean(),
});
export const curricularSelectionSchema = z.object({
  enabled: z.boolean(), revision: z.string().uuid().nullable(), items: z.array(itemSchema),
}).refine(value => value.items.every(item => !item.obrigatoria || item.selected), "Disciplina obrigatória excluída");
export type CurricularSelection = z.infer<typeof curricularSelectionSchema>;
export function curricularSelectionEnabled() {
  return process.env.KLASSE_CURRICULAR_SELECTION_V1 === "true";
}
export function selectedOfferIds(selection: CurricularSelection) {
  return new Set(selection.items.filter(item => item.selected).map(item => item.offering_id));
}
export function selectedSubjectIds(selection: CurricularSelection) {
  return new Set(selection.items.filter(item => item.selected).map(item => item.disciplina_id));
}
export async function loadCurricularSelection(db: SupabaseClient<Database>, escolaId: string, matriculaId: string) {
  if (!curricularSelectionEnabled()) return null;
  const { data, error } = await (db as any).rpc("matricula_curricular_get_v1", {
    p_escola_id: escolaId, p_matricula_id: matriculaId,
  });
  if (error) throw error;
  const selection = curricularSelectionSchema.parse(data);
  if (!selection.enabled) throw new Error("CURRICULAR_SELECTION_NOT_ENABLED");
  return selection;
}
export async function filterCurricularRoster(db: SupabaseClient<Database>, escolaId: string, offeringId: string, ids: string[]) {
  if (!curricularSelectionEnabled() || !ids.length) return new Set(ids);
  const { data, error } = await (db as any).rpc("professor_curricular_roster_v1", {
    p_escola_id: escolaId, p_turma_disciplina_id: offeringId, p_matriculas: ids,
  });
  if (error) throw error;
  const allowed = new Set(z.array(z.string().uuid()).parse(data));
  if ([...allowed].some(id => !ids.includes(id))) throw new Error("CURRICULAR_ROSTER_SCOPE_MISMATCH");
  return allowed;
}
