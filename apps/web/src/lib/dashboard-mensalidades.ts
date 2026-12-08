import type { SupabaseClient } from "@supabase/supabase-js";

export type MensalidadesStatusRow = { status_operacional: string | null; total: number | null };
export type MensalidadesResumo = { pago: number; pendente: number; inadimplente: number; ajuste: number };

export async function readMensalidadesStatus(supabase: SupabaseClient, escolaId: string) {
  return supabase.from("vw_mensalidades_operacional_status_ano_ativo")
    .select("status_operacional, total")
    .eq("escola_id", escolaId)
    .order("status_operacional", { ascending: true })
    .limit(50);
}

/** Null means unavailable, never an empty successful result. */
export function summarizeMensalidadesStatus(
  result: { data: MensalidadesStatusRow[] | null; error: unknown },
  hasActiveYear: boolean,
): MensalidadesResumo | null {
  if (result.error || !Array.isArray(result.data) || !hasActiveYear) return null;
  const summary = { pago: 0, pendente: 0, inadimplente: 0, ajuste: 0 };
  for (const row of result.data) {
    const status = row.status_operacional?.toLowerCase();
    if (typeof row.total !== "number" || !Number.isSafeInteger(row.total) || row.total < 0) return null;
    if (status !== "pago" && status !== "pendente" && status !== "inadimplente" && status !== "ajuste") continue;
    summary[status] += row.total;
  }
  return summary;
}
