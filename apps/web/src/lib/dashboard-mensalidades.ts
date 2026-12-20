import type { SupabaseClient } from "@supabase/supabase-js";

export type MensalidadesStatusRow = { status_operacional: string | null; total: number | null };
export type MensalidadesResumo = { pago: number; pendente: number; inadimplente: number; ajuste: number };

type DashboardCoreCounts = {
  alunos_ativos: number;
  turmas_total: number;
  professores_total: number;
  avaliacoes_total: number;
};
type DashboardCore = { counts: DashboardCoreCounts | null; mensalidades_status: MensalidadesStatusRow[] };

/** Both consumers use the installed, tenant-checked RPC; never fall back to an unscoped read. */
export async function readDashboardCore(supabase: SupabaseClient, escolaId: string) {
  const result = await supabase.rpc("klasse_dashboard_core_v1", { p_escola_id: escolaId });
  return { data: result.data as DashboardCore | null, error: result.error };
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
