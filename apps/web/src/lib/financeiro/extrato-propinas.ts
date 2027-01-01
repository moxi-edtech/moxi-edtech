import type { SupabaseClient } from "@supabase/supabase-js";
import { schoolCalendarDate } from "@/lib/academico/grade-period-context";

export type PropinaExtrato = {
  id: string;
  mes: number | null;
  ano: number | null;
  vencimento: string | null;
  estado: "pago" | "isento" | "cancelado" | "atraso" | "aberto";
  valor: number;
  saldo: number;
  pagamentoId: string | null;
};
export type ExtratoPropinas = { alunoNome: string; propinas: PropinaExtrato[] };

/** Propinas do aluno, para a janela do painel e para o balcão. `null` = falhou; `"inexistente"` = não é desta escola. */
export async function lerExtratoPropinas(supabase: SupabaseClient<any>, escolaId: string, alunoId: string): Promise<ExtratoPropinas | "inexistente" | null> {
  const [alunoRes, mensalidadesRes] = await Promise.all([
    supabase.from("alunos").select("nome_completo, nome").eq("escola_id", escolaId).eq("id", alunoId).maybeSingle(),
    supabase.from("mensalidades")
      .select("id, mes_referencia, ano_referencia, data_vencimento, status, valor, valor_previsto, valor_pago_total")
      .eq("escola_id", escolaId).eq("aluno_id", alunoId).eq("antes_do_inicio", false)
      .order("ano_referencia", { ascending: false }).order("mes_referencia", { ascending: false }).order("id"),
  ]);
  if (alunoRes.error || mensalidadesRes.error) return null;
  if (!alunoRes.data) return "inexistente";

  const linhas = (mensalidadesRes.data ?? []) as any[];
  const pagas = linhas.filter((item) => item.status === "pago" || item.status === "pago_parcial").map((item) => item.id);
  const pagamentosRes = pagas.length
    ? await supabase.from("pagamentos").select("id, mensalidade_id")
        .eq("escola_id", escolaId).in("mensalidade_id", pagas).in("status", ["settled", "concluido", "pago"])
        .order("created_at", { ascending: true }).order("id")
    : { data: [], error: null };
  if (pagamentosRes.error) return null;
  const pagamentoDe = new Map<string, string>((pagamentosRes.data ?? []).map((row: any): [string, string] => [row.mensalidade_id, row.id]));
  const hoje = schoolCalendarDate(new Date());

  return {
    alunoNome: alunoRes.data.nome_completo || alunoRes.data.nome || "Aluno",
    propinas: linhas.map((item) => {
      const valor = Number(item.valor_previsto ?? item.valor ?? 0);
      const status = String(item.status);
      return {
        id: item.id,
        mes: item.mes_referencia,
        ano: item.ano_referencia,
        vencimento: item.data_vencimento,
        estado: status === "pago" ? "pago"
          : status === "isento" ? "isento"
          : status === "cancelado" || status === "anulado" ? "cancelado"
          : item.data_vencimento && item.data_vencimento.slice(0, 10) < hoje ? "atraso" : "aberto",
        valor,
        saldo: Math.max(0, valor - Number(item.valor_pago_total ?? 0)),
        pagamentoId: pagamentoDe.get(item.id) ?? null,
      };
    }),
  };
}
