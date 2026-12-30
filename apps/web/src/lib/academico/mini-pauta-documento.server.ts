import { lerTerritorioEscola } from "@/lib/documentos/escolaTerritorio.server";
import type { DocumentoMiniPauta } from "./mini-pauta-download";

/**
 * Metadados institucionais da mini-pauta para os leitores já
 * autorizados da Secretaria/Direcção-Geral (pauta-grid) e do
 * Director Pedagógico (roster). Lê com o cliente do utilizador
 * autenticado: sem permissão/ausência, o campo sai vazio e o
 * cabeçalho omite — nunca inventa escola, professor ou tutela.
 * Director Pedagógico só quando é único na escola.
 */
export async function lerDocumentoMiniPauta(
  supabase: any,
  escolaId: string,
  input: { turmaDisciplinaId?: string | null; anoLectivo?: string | null } = {},
): Promise<DocumentoMiniPauta> {
  const vazio: DocumentoMiniPauta = {
    escola: "", logo: "", anoLectivo: input.anoLectivo ?? "",
    professor: "", diretor: "", provincia: "", municipio: "",
    provinciaCodigo: null, municipioCodigo: null,
  };
  try {
    const [escolaRes, diretorRes, territorio, atribuicaoRes] = await Promise.all([
      supabase.from("escolas").select("nome, logo_url").eq("id", escolaId).maybeSingle(),
      supabase.from("escola_users").select("user_id").eq("escola_id", escolaId).eq("papel", "diretor_pedagogico").limit(2),
      lerTerritorioEscola(supabase, escolaId),
      input.turmaDisciplinaId
        ? supabase.from("turma_disciplinas").select("professor_id").eq("id", input.turmaDisciplinaId).eq("escola_id", escolaId).maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ]);
    const nomePerfil = async (userId: string | null | undefined) => {
      if (!userId) return "";
      const { data } = await supabase.from("profiles").select("nome").eq("user_id", userId).maybeSingle();
      return (data as { nome?: string | null } | null)?.nome ?? "";
    };
    let professorNome = "";
    const professorId = (atribuicaoRes.data as { professor_id?: string | null } | null)?.professor_id;
    if (professorId) {
      const { data } = await supabase.from("professores").select("profile_id").eq("id", professorId).eq("escola_id", escolaId).maybeSingle();
      professorNome = await nomePerfil((data as { profile_id?: string | null } | null)?.profile_id);
    }
    const diretorUserId =
      !diretorRes.error && diretorRes.data?.length === 1 ? diretorRes.data[0].user_id : null;
    return {
      escola: escolaRes.error ? "" : (escolaRes.data?.nome ?? ""),
      logo: escolaRes.error ? "" : (escolaRes.data?.logo_url ?? ""),
      anoLectivo: input.anoLectivo ?? "",
      professor: professorNome,
      diretor: await nomePerfil(diretorUserId),
      provincia: territorio.provincia ?? "",
      municipio: territorio.municipio ?? "",
      provinciaCodigo: territorio.provinciaCodigo ?? null,
      municipioCodigo: territorio.municipioCodigo ?? null,
    };
  } catch {
    return vazio;
  }
}
