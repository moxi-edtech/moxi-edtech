import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { lerDividaActual } from "@/lib/financeiro/divida-actual";
import { resolveAnoLetivoScope } from "@/lib/financeiro/resolveAnoLetivoScope";
import type { InadimplenciaTopRow, PagamentoRecenteRow } from "@/components/layout/escola-admin/dashboard.types";

// Callers must verify the session and resolve the explicit school before calling.
// The original RLS-protected views remain the only source of these reads.
export async function readEstadoHoje(supabase: SupabaseClient<any>, escolaId: string) {
  const { data, error } = await supabase.from("vw_escola_estado_hoje")
    .select("*").eq("escola_id", escolaId).maybeSingle();
  if (error) throw error;
  return data;
}

export function dashboardLocalDayKey(date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Luanda", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

export async function readPagamentosRecentes(supabase: SupabaseClient<any>, escolaId: string, dayKey: string, limit: number): Promise<PagamentoRecenteRow[]> {
  const { data, error } = await supabase.from("vw_pagamentos_recentes_humanized")
    .select("id, aluno_id, aluno_nome, valor_pago, metodo, metodo_label, status, status_label, created_at")
    .eq("escola_id", escolaId).eq("day_key", dayKey)
    .order("created_at", { ascending: false }).order("id", { ascending: true }).limit(limit);
  if (error) throw error;
  return (data ?? []).map(row => ({
    id: row.id, aluno_id: row.aluno_id ?? null, aluno_nome: row.aluno_nome ?? null,
    valor_pago: row.valor_pago ?? null, metodo: row.metodo_label ?? row.metodo ?? null,
    status: row.status_label ?? row.status ?? null, created_at: row.created_at ?? null,
  }));
}

export async function readInadimplenciaTop(supabase: SupabaseClient<any>, escolaId: string, anoLetivoId: string | null, limit: number) {
  const anoScope = await resolveAnoLetivoScope(supabase, escolaId, { anoLetivoId });
  if (!anoScope?.id) return null;
  const { data, error } = await supabase.from("vw_financeiro_inadimplencia_top_ano")
    .select("aluno_id, aluno_nome, valor_em_atraso, dias_em_atraso")
    .eq("escola_id", escolaId).eq("ano_letivo_id", anoScope.id)
    .order("valor_em_atraso", { ascending: false }).order("aluno_id", { ascending: true }).limit(Math.min(limit + 10, 50));
  if (error) throw error;
  const lidos: InadimplenciaTopRow[] = (data ?? []).map(row => ({
    aluno_id: row.aluno_id, aluno_nome: row.aluno_nome || "Aluno",
    valor_em_atraso: Number(row.valor_em_atraso ?? 0), dias_em_atraso: Number(row.dias_em_atraso ?? 0),
  }));
  // Quem pagou depois do último cálculo sai já da lista. Sem acesso às propinas, fica o que foi calculado.
  const agora = await lerDividaActual(supabase, escolaId, Number(anoScope.ano), lidos.map((row) => row.aluno_id), dashboardLocalDayKey()).catch(() => null);
  const rows = lidos.flatMap((row) => {
    const divida = agora?.get(row.aluno_id);
    if (!divida) return [row];
    return divida.emAtraso > 0 ? [{ ...row, valor_em_atraso: divida.emAtraso, dias_em_atraso: divida.dias }] : [];
  }).sort((a, b) => b.valor_em_atraso - a.valor_em_atraso).slice(0, limit);
  return { anoLetivoId: anoScope.id, anoLetivo: anoScope.ano, data: rows };
}

// Optional reads must distinguish unavailable from empty, without leaking database details.
export async function optionalDashboardRead<T>(read: () => Promise<T>): Promise<T | null> {
  try { return await read(); } catch { return null; }
}
