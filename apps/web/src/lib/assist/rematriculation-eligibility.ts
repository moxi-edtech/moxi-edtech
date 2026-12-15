import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "~types/supabase";

export type RematriculationEligibility = {
  ok: true;
  escola_id: string;
  aluno_id: string;
  ano_destino: number;
  eligible: boolean;
  already_enrolled_in_target: boolean;
  source: {
    matricula_id: string;
    ano_letivo: number;
    status: string;
    turma_id: string | null;
    ativo: boolean | null;
  } | null;
  servico_rematricula: {
    codigo: string;
    valor_base: number | null;
    ativo: boolean;
  } | null;
  snapshot_version: string;
};

/**
 * Target-year rematriculation eligibility only.
 * Does not mutate historical payments or create enrolments.
 * Complements the existing resolveRematriculaSource reader.
 */
export async function checkRematriculationEligibility(
  client: SupabaseClient<Database>,
  escolaId: string,
  alunoId: string,
  anoDestino: number
): Promise<RematriculationEligibility> {
  if (!Number.isInteger(anoDestino) || anoDestino < 1900 || anoDestino > 3000) {
    throw Object.assign(new Error("Ano lectivo de destino inválido."), { code: "22023" });
  }

  const { data, error } = await (client as unknown as SupabaseClient).rpc(
    "get_rematriculation_eligibility",
    {
      p_escola_id: escolaId,
      p_aluno_id: alunoId,
      p_ano_destino: anoDestino,
    }
  );

  if (error) throw error;
  if (!data?.ok) {
    throw new Error("Elegibilidade de rematrícula indisponível.");
  }
  return data as RematriculationEligibility;
}
