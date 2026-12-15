import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "~types/supabase";

export type RuleSource = "own" | "inherited" | "catalog" | "missing";

export type DomainImpactItem = {
  curso_id: string;
  classe_id: string;
  rule_source: RuleSource;
  rule_id: string | null;
  matriculas_activas: number;
  missing_type: string | null;
};

export type DomainIntelligence = {
  ok: true;
  escola_id: string;
  ano_letivo: number;
  snapshot_version: string;
  impact: {
    ofertas_totais: number;
    ofertas_com_regra_propria: number;
    ofertas_herdadas: number;
    ofertas_catalogo: number;
    ofertas_sem_configuracao: number;
    matriculas_activas_abrangidas: number;
    pendencias_preco: number;
  };
  items: DomainImpactItem[];
};

/**
 * Única porta de entrada da inteligência operacional do KLASSE Assist.
 * PostgreSQL é a fonte única de verdade. Nunca estima quantidades.
 * Reutiliza o fence de tenant/sessão/papel e a classificação canónica da #694.
 */
export async function getDomainIntelligence(
  client: SupabaseClient<Database>,
  escolaId: string,
  anoLetivoInput?: number | string | null
): Promise<DomainIntelligence> {
  const raw = anoLetivoInput == null ? null : String(anoLetivoInput).trim();
  const match = raw === null ? null : /^(\d{4})(?:\s*\/\s*\d{4})?$/.exec(raw);
  const requestedYear = match ? Number(match[1]) : null;

  if (raw !== null && (requestedYear === null || requestedYear < 1900 || requestedYear > 3000)) {
    throw Object.assign(new Error("Ano lectivo inválido."), { code: "22023" });
  }

  const { data, error } = await (client as unknown as SupabaseClient).rpc(
    "get_school_domain_intelligence",
    {
      p_escola_id: escolaId,
      p_ano_letivo: requestedYear,
    }
  );

  if (error) throw error;

  if (!data?.ok || typeof data.ano_letivo !== "number") {
    throw new Error("Inteligência de domínio indisponível.");
  }

  return data as DomainIntelligence;
}
