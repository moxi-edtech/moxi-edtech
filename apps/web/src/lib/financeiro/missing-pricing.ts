import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "~types/supabase";
import { operationalTuitionPendingCount } from "@/lib/setupStateContract";

const TYPES = ["sem_configuracao", "gratuidade_por_confirmar", "propina_e_vencimento", "propina_ausente", "vencimento_ausente"] as const;
export type MissingPricingItem = {
  curso_id: string | null;
  classe_id: string | null;
  curso_nome: string | null;
  classe_nome: string | null;
  missing_type: typeof TYPES[number];
};

/** Compatibility reader: PostgreSQL alone determines the annual tuition gaps.
 * Never fall back to another classifier, even when the RPC is unavailable. */
export async function findClassesSemPreco(
  client: SupabaseClient<Database>,
  escolaId: string,
  anoLetivoInput: number | string | null | undefined
): Promise<{ anoLetivo: number; items: MissingPricingItem[] }> {
  const raw = anoLetivoInput == null ? null : String(anoLetivoInput).trim();
  const match = raw === null ? null : /^(\d{4})(?:\s*\/\s*\d{4})?$/.exec(raw);
  const requestedYear = match ? Number(match[1]) : null;
  if (raw !== null && (requestedYear === null || requestedYear < 1900 || requestedYear > 3000)) {
    throw Object.assign(new Error("Ano lectivo inválido."), { code: "22023" });
  }
  const { data, error } = await (client as unknown as SupabaseClient).rpc("get_school_tuition_readiness", {
    p_escola_id: escolaId, p_ano_letivo: requestedYear,
  });
  if (error) throw error;
  const year = data?.ano_letivo;
  const count = typeof year === "number" && Number.isInteger(year)
    ? operationalTuitionPendingCount(data, escolaId, requestedYear ?? year) : null;
  if (count === null || !Array.isArray(data?.items) || data.items.length !== count ||
      !data.items.every((item: MissingPricingItem) => item && TYPES.includes(item.missing_type))) {
    throw new Error("Diagnóstico de propinas indisponível.");
  }
  return { anoLetivo: year, items: data.items as MissingPricingItem[] };
}
