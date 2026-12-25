import { NextResponse } from "next/server";
import { z } from "zod";
import { acessoLeituraFinanceira, falhaLeitura } from "@/lib/financeiro/leitura";
import { todayLuanda } from "@/lib/secretaria/expediente";
import { resolveAnoLetivoScope } from "@/lib/financeiro/resolveAnoLetivoScope";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const querySchema = z.object({
  mes: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
  ano_letivo_id: z.string().uuid().optional(),
});

export async function GET(request: Request) {
  try {
    const acesso = await acessoLeituraFinanceira(request);
    if (acesso.response) return acesso.response;
    const { supabase, escolaId, params } = acesso;
    const parsed = querySchema.safeParse({ mes: params.get("mes") || undefined, ano_letivo_id: params.get("ano_letivo_id") || undefined });
    if (!parsed.success) return falhaLeitura("Parâmetros inválidos", 400);
    const ano = await resolveAnoLetivoScope(supabase, escolaId, { anoLetivoId: parsed.data.ano_letivo_id });
    if (!ano) return falhaLeitura("Ano lectivo não encontrado", 400);

    // As duas vistas são actualizadas em conjunto; a dívida vem sempre da mesma linha que o número de alunos.
    const [mes, divida] = await Promise.all([
      supabase.from("vw_financeiro_kpis_mes_ano")
        .select("previsto_total, pago_competencia_total, realizado_total")
        .eq("escola_id", escolaId).eq("ano_letivo_id", ano.id).eq("mes_ref", `${parsed.data.mes ?? todayLuanda().slice(0, 7)}-01`).maybeSingle(),
      supabase.from("vw_financeiro_dashboard_ano")
        .select("total_inadimplente, alunos_inadimplentes, alunos_em_dia, sync_updated_at")
        .eq("escola_id", escolaId).eq("ano_letivo_id", ano.id).maybeSingle(),
    ]);
    if (mes.error || divida.error) {
      console.error("[financeiro/resumo]", mes.error?.message ?? divida.error?.message);
      return falhaLeitura("Não foi possível carregar o resumo financeiro.");
    }

    const previsto = Number(mes.data?.previsto_total ?? 0);
    const pagoDoMes = Number(mes.data?.pago_competencia_total ?? 0);
    return NextResponse.json({
      ok: true,
      data: {
        previsto,
        pago_do_mes: pagoDoMes,
        recebido_no_mes: Number(mes.data?.realizado_total ?? 0),
        percent_pago: previsto > 0 ? Math.round((pagoDoMes / previsto) * 100) : 0,
        inadimplencia: Number(divida.data?.total_inadimplente ?? 0),
        alunos_inadimplentes: Number(divida.data?.alunos_inadimplentes ?? 0),
        alunos_em_dia: Number(divida.data?.alunos_em_dia ?? 0),
        actualizado_em: divida.data?.sync_updated_at ?? null,
      },
    });
  } catch (e) {
    console.error("[financeiro/resumo]", e);
    return falhaLeitura("Não foi possível carregar o resumo financeiro.");
  }
}
