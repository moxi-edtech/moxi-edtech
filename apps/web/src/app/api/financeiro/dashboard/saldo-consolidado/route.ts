import { NextResponse } from "next/server";
import { acessoLeituraFinanceira, falhaLeitura } from "@/lib/financeiro/leitura";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const soma = (rows: any[] | null, campo: string) =>
  (rows ?? []).reduce((total, row) => total + Math.round(Number(row[campo] ?? 0) * 100), 0) / 100;

/** Caixa, receita prevista e dívida, cada uma da sua vista. As três são actualizadas em conjunto. */
export async function GET(request: Request) {
  try {
    const acesso = await acessoLeituraFinanceira(request);
    if (acesso.response) return acesso.response;
    const { supabase, escolaId } = acesso;
    const [caixa, receita, divida] = await Promise.all([
      supabase.from("vw_financeiro_caixa_mes").select("recebido_total, servicos_total").eq("escola_id", escolaId),
      supabase.from("vw_financeiro_kpis_mes_ano").select("previsto_total").eq("escola_id", escolaId),
      supabase.from("vw_financeiro_dashboard_ano")
        .select("ano_letivo_id, ano_letivo, total_pendente, total_inadimplente, alunos_inadimplentes, sync_updated_at")
        .eq("escola_id", escolaId).order("ano_letivo"),
    ]);
    const erro = caixa.error ?? receita.error ?? divida.error;
    if (erro) {
      console.error("[financeiro/saldo-consolidado]", erro.message);
      return falhaLeitura("Não foi possível carregar os saldos.");
    }
    return NextResponse.json({
      ok: true,
      escola_id: escolaId,
      caixa: { recebido: soma(caixa.data, "recebido_total"), servicos: soma(caixa.data, "servicos_total") },
      receita: { propinas_previstas: soma(receita.data, "previsto_total") },
      divida: { em_aberto: soma(divida.data, "total_pendente"), vencida: soma(divida.data, "total_inadimplente") },
      por_ano_lectivo: (divida.data ?? []).map((row: any) => ({
        ano_letivo_id: row.ano_letivo_id,
        ano_letivo: row.ano_letivo,
        em_aberto: Number(row.total_pendente),
        vencida: Number(row.total_inadimplente),
        alunos_em_atraso: Number(row.alunos_inadimplentes),
      })),
      actualizado_em: divida.data?.[0]?.sync_updated_at ?? null,
    });
  } catch (e) {
    console.error("[financeiro/saldo-consolidado]", e);
    return falhaLeitura("Não foi possível carregar os saldos.");
  }
}
