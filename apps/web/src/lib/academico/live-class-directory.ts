import { applyKf2ListInvariants } from "@/lib/kf2";
import { parseTurmaSearch } from "@/lib/ui/turma-search";

type DirectoryOptions = {
  schoolId: string;
  yearId: string;
  limit: number;
  cursor?: string | null;
  turno?: string | null;
  cursoId?: string | null;
  classeId?: string | null;
  status?: string | null;
  search?: string | null;
};

// A cursor's text is a value, not PostgREST filter grammar. Keep the existing
// name,id wire shape (including names containing commas), but validate/quote.
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const literal = (value: string) => '"' + value.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
export function classDirectoryCursor(cursor: string | null | undefined) {
  if (!cursor) return null;
  const comma = cursor.lastIndexOf(",");
  const name = cursor.slice(0, comma);
  const id = cursor.slice(comma + 1);
  if (comma < 1 || name.length > 512 || !uuid.test(id)) throw new Error("Cursor de turmas inválido.");
  return { name, id };
}

/** One bounded tenant/year roster read, with per-row embedded aggregates.
 * No global MV refresh, second roster source, service client or N+1. Both
 * SSR and the operational GET call this same reader after authorization.
 */
export async function readLiveClassDirectory(supabase: any, o: DirectoryOptions) {
  const cursor = classDirectoryCursor(o.cursor);
  const { value: search, valid } = parseTurmaSearch(o.search ?? null);
  if (!valid) throw new Error("Pesquisa de turmas inválida.");
  const limit = Number.isFinite(o.limit) ? Math.min(200, Math.max(1, Math.floor(o.limit))) : 100;
  const select = "id,nome,turma_codigo,turno,sala,capacidade_maxima,status_validacao,escola_id,curso_id,classe_id,session_id,ano_letivo,"
    + "curso:cursos!turmas_curso_id_fkey(nome),classe:classes!turmas_classe_id_fkey(nome),"
    + "ativas:matriculas!matriculas_turma_id_fkey(count),ultima:matriculas!matriculas_turma_id_fkey(created_at)"
    + (search ? ",curso_search:cursos!turmas_curso_id_fkey(),classe_search:classes!turmas_classe_id_fkey()" : "");
  let query = supabase.from("turmas").select(select)
    .eq("escola_id", o.schoolId).eq("session_id", o.yearId).eq("ano_letivo_id", o.yearId)
    .eq("status_validacao", "ativo")
    .eq("curso.escola_id", o.schoolId).eq("classe.escola_id", o.schoolId)
    .eq("ativas.escola_id", o.schoolId).eq("ativas.session_id", o.yearId).in("ativas.status", ["ativo","ativa"])
    .eq("ultima.escola_id", o.schoolId).eq("ultima.session_id", o.yearId)
    .order("created_at", { referencedTable: "ultima", ascending: false })
    .limit(1, { referencedTable: "ultima" });
  if (cursor) query = query.or(`nome.gt.${literal(cursor.name)},and(nome.eq.${literal(cursor.name)},id.gt.${cursor.id})`);
  if (o.turno) query = query.eq("turno", o.turno);
  if (o.cursoId) query = query.eq("curso_id", o.cursoId);
  if (o.classeId) query = query.eq("classe_id", o.classeId);
  // Preserve the existing operational directory's active-only view contract.
  if (o.status && o.status !== "todos") query = query.eq("status_validacao", o.status);
  if (search) {
    const pattern = `%${search}%`;
    query = query.eq("curso_search.escola_id", o.schoolId).eq("classe_search.escola_id", o.schoolId)
      .ilike("curso_search.nome", pattern).ilike("classe_search.nome", pattern)
      .or(`nome.ilike.${pattern},turma_codigo.ilike.${pattern},sala.ilike.${pattern},curso_search.not.is.null,classe_search.not.is.null`);
  }
  query = applyKf2ListInvariants(query, { limit: limit + 1, maxLimit: 201, order: [
    { column: "nome", ascending: true }, { column: "id", ascending: true }
  ] });
  const { data, error } = await query;
  if (error) throw error;
  if (!Array.isArray(data)) throw new Error("Lista de turmas indisponível.");
  const items = data.slice(0, limit).map((t: any) => {
    const { curso, classe, ativas, ultima, curso_search: _cs, classe_search: _gs, ...row } = t;
    // Absence of the aggregate is failure, not a confirmed zero.
    const count = ativas?.[0]?.count;
    if (count == null || !Number.isSafeInteger(Number(count)) || Number(count) < 0 || !Array.isArray(ultima))
      throw new Error("Não foi possível confirmar as matrículas da turma.");
    return {
      ...row, turma_nome: t.nome, nome: t.nome ?? "Sem Nome", turno: t.turno ?? "sem_turno",
      sala: t.sala ?? "", capacidade_maxima: t.capacidade_maxima ?? 70,
      curso_nome: curso?.nome ?? "", classe_nome: classe?.nome ?? "",
      status_validacao: t.status_validacao ?? "ativo", ocupacao_atual: Number(count),
      ultima_matricula: ultima[0]?.created_at ?? null, turma_codigo: t.turma_codigo ?? ""
    };
  });
  const byTurn = new Map<string, number>();
  let totalAlunos = 0;
  for (const t of items) {
    const key = String(t.turno).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    byTurn.set(key, (byTurn.get(key) ?? 0) + 1);
    totalAlunos += t.ocupacao_atual;
  }
  const last = items[items.length - 1];
  return { ok: true as const, items, total: items.length,
    stats: { totalTurmas: items.length, totalAlunos, porTurno: [...byTurn].map(([turno,total])=>({turno,total})) },
    next_cursor: data.length > limit && last ? `${last.turma_nome},${last.id}` : null };
}
