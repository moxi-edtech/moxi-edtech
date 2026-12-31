import type { SupabaseClient } from "@supabase/supabase-js";

const UUID = /^[0-9a-fA-F-]{36}$/;
const MAX_ALUNOS = 500;
const ALUNOS_POR_CONSULTA = 100;

export const PESQUISA_DEMASIADO_AMPLA = "Há demasiados alunos com este nome. Escreva o nome mais completo.";

type Linha = { id: string; created_at: string | null };
type Resultado = PromiseLike<{ data: unknown; error: { message: string } | null }>;
type Consulta = Resultado & {
  eq(coluna: string, valor: string): Consulta;
  or(filtro: string): Consulta;
  in(coluna: string, valores: string[]): Consulta;
};

/** Vírgulas, parênteses e aspas separam condições no filtro `or`; não fazem parte de uma pesquisa. */
export function limparPesquisa(valor: string | null): string {
  return (valor ?? "").replace(/[,()"\\%*]/g, " ").trim().slice(0, 80);
}

/**
 * Mesma pesquisa para a lista e para a exportação: estado, método, referência ou nome do aluno.
 * `pagamentos.aluno_id` não tem chave estrangeira, logo o nome é resolvido antes. Cada bloco traz
 * os seus `limite` mais recentes, por isso a união ordenada contém os `limite` mais recentes de todos.
 */
export async function pesquisarPagamentos<T extends Linha>(
  s: SupabaseClient<any, any, any>,
  escolaId: string,
  q: string,
  limite: number,
  criarConsulta: () => unknown,
): Promise<{ data: T[]; error: string | null; demasiadoAmpla?: boolean }> {
  const nova = () => criarConsulta() as Consulta;
  if (!q || UUID.test(q)) {
    const { data, error } = await (q ? nova().eq("id", q) : nova());
    return { data: (data ?? []) as T[], error: error?.message ?? null };
  }

  const alunos = await s
    .from("alunos")
    .select("id")
    .eq("escola_id", escolaId)
    .ilike("nome", `%${q}%`)
    .order("id", { ascending: true })
    .limit(MAX_ALUNOS + 1);
  if (alunos.error) return { data: [], error: "Não foi possível pesquisar os pagamentos." };
  const ids = (alunos.data ?? []).map((aluno) => String(aluno.id));
  if (ids.length > MAX_ALUNOS) return { data: [], error: PESQUISA_DEMASIADO_AMPLA, demasiadoAmpla: true };

  const consultas: Resultado[] = [nova().or(`status.ilike.%${q}%,metodo.ilike.%${q}%,referencia.ilike.%${q}%`)];
  for (let i = 0; i < ids.length; i += ALUNOS_POR_CONSULTA) consultas.push(nova().in("aluno_id", ids.slice(i, i + ALUNOS_POR_CONSULTA)));
  const resultados = await Promise.all(consultas);
  const falha = resultados.find((resultado) => resultado.error);
  if (falha?.error) return { data: [], error: falha.error.message };

  const unicos = new Map<string, T>();
  for (const resultado of resultados) for (const linha of (resultado.data ?? []) as T[]) unicos.set(linha.id, linha);
  const data = [...unicos.values()].sort((a, b) => {
    const [x, y] = [a.created_at ?? "", b.created_at ?? ""];
    return x === y ? (a.id < b.id ? 1 : -1) : x < y ? 1 : -1;
  });
  return { data: data.slice(0, limite), error: null };
}
