import type { SupabaseClient } from "@supabase/supabase-js";

export type EstadoPropina = "pendente" | "paga" | "atrasada" | "cancelada" | "isenta";

/** Uma propina isenta não se cobra: nunca passa a pendente nem a atrasada. */
export function estadoPropina(status: string | null | undefined, vencimento: Date | null, hoje: Date): EstadoPropina {
  const valor = (status ?? "pendente").toLowerCase();
  if (valor === "pago" || valor === "paga") return "paga";
  if (valor === "cancelado" || valor === "cancelada") return "cancelada";
  if (valor === "isento" || valor === "isenta") return "isenta";
  if (!vencimento) return valor === "atrasado" || valor === "atrasada" ? "atrasada" : "pendente";
  return vencimento.getTime() < hoje.getTime() ? "atrasada" : vencimento.getTime() > hoje.getTime() ? "pendente" : valor === "atrasado" || valor === "atrasada" ? "atrasada" : "pendente";
}

export type DividaActual = { emAtraso: number; emAberto: number; atrasadas: number; dias: number };
type Propina = { aluno_id: string | null; status: string | null; valor: number | null; valor_previsto: number | null; valor_pago_total: number | null; data_vencimento: string | null };

export function somarDivida(propinas: Propina[], hoje: string): Map<string, DividaActual> {
  const alunos = new Map<string, DividaActual>();
  for (const p of propinas) {
    if (!p.aluno_id) continue;
    const d = alunos.get(p.aluno_id) ?? { emAtraso: 0, emAberto: 0, atrasadas: 0, dias: 0 };
    alunos.set(p.aluno_id, d);
    const saldo = Number(p.valor_previsto ?? p.valor ?? 0) - Number(p.valor_pago_total ?? 0);
    if (saldo <= 0 || !["pendente", "atrasado", "parcial", "pago_parcial"].includes(p.status ?? "pendente")) continue;
    d.emAberto += saldo;
    if (!p.data_vencimento || p.data_vencimento >= hoje) continue;
    d.emAtraso += saldo;
    d.atrasadas += 1;
    d.dias = Math.max(d.dias, Math.round((Date.parse(hoje) - Date.parse(p.data_vencimento)) / 86_400_000));
  }
  return alunos;
}

/**
 * As listas de devedores são calculadas de tempos a tempos; isto lê a dívida do momento, para quem
 * acabou de pagar sair logo. Um aluno que não venha no resultado não foi lido: não quer dizer que nada deva.
 */
export async function lerDividaActual(supabase: SupabaseClient<any>, escolaId: string, ano: number, alunoIds: string[], hoje: string) {
  if (alunoIds.length === 0) return new Map<string, DividaActual>();
  const { data, error } = await supabase.from("mensalidades")
    .select("aluno_id, status, valor, valor_previsto, valor_pago_total, data_vencimento")
    .eq("escola_id", escolaId).eq("ano_letivo", String(ano)).in("aluno_id", alunoIds.slice(0, 50))
    .order("id", { ascending: true }).limit(1000);
  if (error) throw error;
  return somarDivida((data ?? []) as Propina[], hoje);
}
