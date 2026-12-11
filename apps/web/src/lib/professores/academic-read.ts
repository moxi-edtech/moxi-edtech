import type { SupabaseClient } from "@supabase/supabase-js";

/** Minimal query projection for the existing teacher list. Authorization belongs
 * to the API's live teachers.read decision; all queries retain request RLS. */
export const ACADEMIC_TEACHER_FIELDS = "id,profile_id,nome_completo,habilitacoes,area_formacao,turnos_disponiveis,carga_horaria_maxima,carga_lectiva_limite_minutos";

export async function readAcademicTeachers(client: SupabaseClient, escolaId: string, options: { q?: string; page?: number; pageSize?: number }) {
  const page = Number.isSafeInteger(options.page) && options.page! > 0 ? options.page! : 1;
  const limit = Math.min(50, Math.max(1, Number.isSafeInteger(options.pageSize) ? options.pageSize! : 20));
  const offset = (page - 1) * limit;
  if (!Number.isSafeInteger(offset) || offset > 10000) throw new Error("Página inválida.");
  let query = client.from("teachers").select(ACADEMIC_TEACHER_FIELDS)
    .eq("escola_id", escolaId).order("nome_completo", { ascending: true, nullsFirst: false }).order("id");
  const q = options.q?.trim();
  if (q) {
    if (q.length > 80) throw new Error("Pesquisa demasiado longa.");
    query = query.ilike("nome_completo", `%${q.replace(/[\\%_]/g, "\\$&")}%`);
  }
  const { data, error } = await query.range(offset, offset + limit - 1);
  if (error) throw error;
  const profiles = (data ?? []).map(row => row.profile_id).filter(Boolean);
  if (!profiles.length) return { items: [], page: { limit, offset, hasMore: false } };
  const [legacy, memberships] = await Promise.all([
    client.from("professores").select("id,profile_id").eq("escola_id", escolaId).in("profile_id", profiles),
    client.from("escola_users").select("id,user_id").eq("escola_id", escolaId).eq("tenant_type", "k12")
      .eq("papel", "professor").in("user_id", profiles),
  ]);
  if (legacy.error) throw legacy.error;
  if (memberships.error) throw memberships.error;
  const professorIds = new Map((legacy.data ?? []).map(row => [row.profile_id, row.id]));
  const membershipIds = new Map((memberships.data ?? []).map(row => [row.user_id, row.id]));
  const items = (data ?? []).filter(row => membershipIds.has(row.profile_id)).map(row => ({
    id: membershipIds.get(row.profile_id), user_id: row.profile_id,
    teacher_id: row.id, professor_id: professorIds.get(row.profile_id) ?? null,
    nome: row.nome_completo, nome_completo: row.nome_completo, cargo: "professor",
    habilitacoes: row.habilitacoes, area_formacao: row.area_formacao,
    turnos_disponiveis: row.turnos_disponiveis ?? [],
    carga_horaria_maxima: row.carga_horaria_maxima,
    carga_lectiva_limite_minutos: row.carga_lectiva_limite_minutos,
  }));
  return { items, page: { limit, offset, hasMore: (data ?? []).length === limit } };
}
