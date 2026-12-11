import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "~types/supabase";

type NotaDb = {
  valor: number | null;
  avaliacao: { nome: string | null; tipo: string | null; trimestre: number | null; turma_disciplina_id: string | null } | null;
};
type TurmaDisciplinaDb = {
  id: string;
  curso_matriz: { disciplina_id: string | null; disciplinas_catalogo: { nome: string | null } | null } | null;
};

export type AvaliacaoPublicada = { nome: string; tipo: string; nota: number; trimestre: number };
export type DisciplinaBoletim = { id: string; nome: string; avaliacoes: AvaliacaoPublicada[] };

export function organizarNotasLancadas(notas: NotaDb[], turmaDisciplinas: TurmaDisciplinaDb[]): DisciplinaBoletim[] {
  const porTurmaDisciplina = new Map(turmaDisciplinas.map((td) => [td.id, td]));
  const disciplinas = new Map<string, DisciplinaBoletim>();
  for (const nota of notas) {
    if (nota.valor === null || !Number.isFinite(Number(nota.valor))) continue;
    const avaliacao = nota.avaliacao;
    if (!avaliacao?.turma_disciplina_id || !avaliacao.trimestre || avaliacao.trimestre < 1 || avaliacao.trimestre > 3) continue;
    const td = porTurmaDisciplina.get(avaliacao.turma_disciplina_id);
    const id = td?.curso_matriz?.disciplina_id;
    if (!id) continue;
    const disciplina = disciplinas.get(id) ?? {
      id,
      nome: td?.curso_matriz?.disciplinas_catalogo?.nome || "Disciplina",
      avaliacoes: [],
    };
    disciplina.avaliacoes.push({
      nome: avaliacao.nome || avaliacao.tipo || "Avaliação",
      tipo: avaliacao.tipo || avaliacao.nome || "Avaliação",
      nota: Number(nota.valor),
      trimestre: avaliacao.trimestre,
    });
    disciplinas.set(id, disciplina);
  }
  return [...disciplinas.values()]
    .map((disciplina) => ({ ...disciplina, avaliacoes: disciplina.avaliacoes.sort((a, b) => a.trimestre - b.trimestre || a.nome.localeCompare(b.nome)) }))
    .sort((a, b) => a.nome.localeCompare(b.nome));
}

// Consultar as notas efectivamente lançadas, não a MV do boletim (actualizada por cron).
export async function loadNotasLancadas(
  supabase: SupabaseClient<Database>,
  scope: { escolaId: string; matriculaId: string; turmaId: string },
): Promise<DisciplinaBoletim[]> {
  const [notasResult, turmaResult] = await Promise.all([
    supabase.from("notas")
      .select("valor, avaliacao:avaliacoes(nome, tipo, trimestre, turma_disciplina_id)")
      .eq("escola_id", scope.escolaId)
      .eq("matricula_id", scope.matriculaId)
      .order("created_at", { ascending: false })
      .limit(2000),
    supabase.from("turma_disciplinas")
      .select("id, curso_matriz:curso_matriz_id(disciplina_id, disciplinas_catalogo:disciplina_id(nome))")
      .eq("escola_id", scope.escolaId)
      .eq("turma_id", scope.turmaId)
      .limit(250),
  ]);
  if (notasResult.error || turmaResult.error) throw new Error("Não foi possível consultar as notas lançadas.");
  return organizarNotasLancadas(
    (notasResult.data ?? []) as unknown as NotaDb[],
    (turmaResult.data ?? []) as unknown as TurmaDisciplinaDb[],
  );
}

/** Paid progress bulletin only. Never use this projection for official results. */
export async function loadBoletimAcompanhamento(
  supabase: SupabaseClient<Database>,
  scope: { escolaId: string; alunoId: string; matriculaId: string; turmaId: string },
): Promise<DisciplinaBoletim[]> {
  // Narrow contract for the incremental, authenticated RPC; no fallback
  // to a privileged client or to the publication-gated direct read.
  const client = supabase as unknown as {
    rpc(name: "aluno_boletim_acompanhamento", args: {
      p_escola_id: string; p_aluno_id: string; p_matricula_id: string; p_turma_id: string;
    }): PromiseLike<{ data: unknown; error: unknown }>;
  };
  const { data, error } = await client.rpc("aluno_boletim_acompanhamento", {
    p_escola_id: scope.escolaId, p_aluno_id: scope.alunoId,
    p_matricula_id: scope.matriculaId, p_turma_id: scope.turmaId,
  });
  if (error || !Array.isArray(data)) throw new Error("Não foi possível consultar o boletim de acompanhamento.");
  const byDisciplina = new Map<string, DisciplinaBoletim>();
  for (const item of data as unknown[]) {
    if (!item || typeof item !== "object") {
      throw new Error("Resposta inválida do boletim de acompanhamento.");
    }
    const row = item as Record<string, unknown>;
    if (typeof row.disciplina_id !== "string" || typeof row.nota !== "number"
      || !Number.isFinite(row.nota) || typeof row.trimestre !== "number" || !Number.isInteger(row.trimestre)
      || row.trimestre < 1 || row.trimestre > 3) {
      throw new Error("Resposta inválida do boletim de acompanhamento.");
    }
    const label = (value: unknown) => typeof value === "string" ? value.trim() : "";
    const disciplina: DisciplinaBoletim = byDisciplina.get(row.disciplina_id) ?? {
      id: row.disciplina_id, nome: label(row.disciplina_nome) || "Disciplina", avaliacoes: [],
    };
    disciplina.avaliacoes.push({
      nome: label(row.avaliacao_nome) || label(row.avaliacao_tipo) || "Avaliação",
      tipo: label(row.avaliacao_tipo) || label(row.avaliacao_nome) || "Avaliação",
      nota: row.nota, trimestre: row.trimestre,
    });
    byDisciplina.set(disciplina.id, disciplina);
  }
  return [...byDisciplina.values()];
}

/** Classification produced by the school's configured assessment engine.
 * This materialized view may lag recent launches; never invent a final value
 * from partial MAC/NPT/other evaluation entries in the student portal.
 */
export type ClassificacaoTrimestral = {
  trimestre: number;
  nota: number | null;
  status: "disponivel" | "pendente";
};
export type DisciplinaClassificacoes = {
  id: string;
  classificacoes: ClassificacaoTrimestral[];
};
export function normalizeClassificacoesRows(rows: Array<{
  disciplina_id: string | null;
  trimestre: number | null;
  nota_final: number | null;
  status: string | null;
  has_missing: boolean | null;
  needs_config: boolean | null;
  total_notas: number | null;
}>): DisciplinaClassificacoes[] {
  const byDisciplina = new Map<string, ClassificacaoTrimestral[]>();
  for (const row of rows) {
    if (!row.disciplina_id || !Number.isInteger(row.trimestre)
      || (row.trimestre ?? 0) < 1 || (row.trimestre ?? 0) > 3) continue;
    const nota = row.nota_final === null ? null : Number(row.nota_final);
    const ready = row.status == null && row.has_missing === false
      && row.needs_config !== true && Number(row.total_notas) > 0
      && nota !== null && Number.isFinite(nota);
    const item: ClassificacaoTrimestral = {
      trimestre: row.trimestre!,
      nota: ready ? nota : null,
      status: ready ? "disponivel" : "pendente",
    };
    const existing = byDisciplina.get(row.disciplina_id) ?? [];
    // Duplicate source rows for the same discipline and term must not reveal
    // a purported final unless the source is unambiguous.
    const duplicate = existing.find((entry) => entry.trimestre === item.trimestre);
    if (duplicate) {
      duplicate.status = "pendente";
      duplicate.nota = null;
    } else existing.push(item);
    byDisciplina.set(row.disciplina_id, existing);
  }
  return [...byDisciplina].map(([id, classificacoes]) => ({
    id, classificacoes: classificacoes.sort((a, b) => a.trimestre - b.trimestre),
  }));
}
export async function loadClassificacoesTrimestrais(
  supabase: SupabaseClient<Database>,
  scope: { escolaId: string; matriculaId: string; turmaId: string },
): Promise<DisciplinaClassificacoes[]> {
  const { data, error } = await supabase.from("vw_boletim_por_matricula")
    .select("disciplina_id, trimestre, nota_final, status, has_missing, needs_config, total_notas")
    .eq("escola_id", scope.escolaId)
    .eq("matricula_id", scope.matriculaId)
    .eq("turma_id", scope.turmaId)
    .limit(250);
  if (error) throw new Error("Não foi possível consultar as classificações trimestrais.");
  return normalizeClassificacoesRows((data ?? []) as unknown as Parameters<typeof normalizeClassificacoesRows>[0]);
}
