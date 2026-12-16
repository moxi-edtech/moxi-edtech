import { NextRequest, NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { findClassesSemPreco } from "@/lib/financeiro/missing-pricing";

export async function GET(req: NextRequest) {
  const s = await supabaseServer();
  const { searchParams } = new URL(req.url);
  const { data: { user } } = await s.auth.getUser();
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  const escolaId = await resolveEscolaIdForUser(s, user.id, searchParams.get("escola_id") ?? searchParams.get("escolaId"));
  if (!escolaId) return NextResponse.json({ error: "Escola não identificada" }, { status: 403 });
  const anoLetivoParam = searchParams.get("anoLetivo");

  let kpiQuery = s
    .from("vw_financeiro_kpis_geral")
    .select(
      "matriculados_total, inadimplentes_total, risco_total, pagos_total, pagos_valor, pendentes_total, pendentes_valor, receita_mes_total, receita_mes_paga"
    );
  if (escolaId) {
    kpiQuery = kpiQuery.eq("escola_id", escolaId);
  }

  const { data: kpiData, error: kpiError } = await kpiQuery.limit(1).maybeSingle();
  if (kpiError) {
    console.error("❌ Erro ao carregar KPIs financeiros:", kpiError.message);
    return NextResponse.json(
      { error: `Erro DB (Financeiro KPIs): ${kpiError.message}` },
      { status: 500 }
    );
  }

  const totalMatriculados = Number(kpiData?.matriculados_total ?? 0);
  const totalInadimplentes = Number(kpiData?.inadimplentes_total ?? 0);
  const totalEmRisco = Number(kpiData?.risco_total ?? 0);
  const valorConfirmado = Number(kpiData?.pagos_valor ?? 0);
  const valorPendente = Number(kpiData?.pendentes_valor ?? 0);
  const confirmadosTotal = Number(kpiData?.pagos_total ?? 0);
  const pendentesTotal = Number(kpiData?.pendentes_total ?? 0);
  const receitaMesTotal = Number(kpiData?.receita_mes_total ?? 0);
  const receitaMesPaga = Number(kpiData?.receita_mes_paga ?? 0);

  const percentualInadimplencia =
    totalMatriculados > 0 ? (totalInadimplentes / totalMatriculados) * 100 : 0;

  // 4) Cursos sem tabela de preços por escola/ano
  const cursosPendentes = {
    total: null as number | null,
    totalPorEscola: {} as Record<string, number>,
    porEscolaAno: {} as Record<string, Record<string, number>>,
    available: false,
  };

  if (escolaId) {
    try {
      const { anoLetivo, items } = await findClassesSemPreco(s as Awaited<ReturnType<typeof supabaseServer>>, escolaId, anoLetivoParam);
      const total = items.length;

      cursosPendentes.total = total;
      cursosPendentes.available = true;
      cursosPendentes.totalPorEscola[escolaId] = total;
      cursosPendentes.porEscolaAno[escolaId] = {
        [String(anoLetivo)]: total,
      };
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : String(e);
      console.warn("⚠️ Falha ao calcular preços pendentes:", message);
    }
  }

  return NextResponse.json({
    matriculados: { total: totalMatriculados ?? 0 },
    inadimplencia: { total: totalInadimplentes, percentual: percentualInadimplencia },
    risco: { total: totalEmRisco },
    confirmados: { total: confirmadosTotal, valor: valorConfirmado },
    pendentes: { total: pendentesTotal, valor: valorPendente },
    mensal: { previsto: receitaMesTotal, pago: receitaMesPaga },
    cursosPendentes,
  });
}
