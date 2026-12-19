import {
  resolverTerritorioEscola,
  TERRITORIO_VAZIO,
  type TerritorioEscola,
} from "./escolaTerritorio";

/**
 * Sem `import "server-only"`: leitores de documentos importados
 * por specs unitárias (roster/pauta) rebentariam em Node puro.
 * O cliente Supabase vem do chamador autenticado; sem segredos aqui.
 *
 * Leitor canónico do território da escola para documentos.
 * Pré-SQL (colunas ainda não aplicadas) ou sem permissão: devolve
 * vazio e o cabeçalho omite a tutela — nunca quebra nem inventa.
 * Nunca usa naturalidade/província do aluno.
 */
export async function lerTerritorioEscola(
  supabase: any,
  escolaId: string,
): Promise<TerritorioEscola & { disponivel: boolean }> {
  try {
    const { data, error } = await supabase
      .from("escolas")
      .select("provincia_codigo, municipio_codigo")
      .eq("id", escolaId)
      .maybeSingle();
    if (error || !data) return { ...TERRITORIO_VAZIO, disponivel: false };
    return {
      ...resolverTerritorioEscola(data.provincia_codigo, data.municipio_codigo),
      disponivel: true,
    };
  } catch {
    return { ...TERRITORIO_VAZIO, disponivel: false };
  }
}
