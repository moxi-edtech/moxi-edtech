import { NextResponse } from "next/server";
import { requireRoleInSchool } from "@/lib/authz";
import { K12_RELATORIOS_FINANCEIROS_ROLE_GROUP } from "@/lib/roles";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { applyKf2ListInvariants } from "@/lib/kf2";
import { resumirFluxoCaixa } from "@/lib/financeiro/fluxo-caixa";
import { resolveAnoLetivoScope } from "@/lib/financeiro/resolveAnoLetivoScope";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";

export const dynamic = "force-dynamic";

function isMissingReadModelError(error: unknown): boolean {
  const code = typeof error === "object" && error !== null && "code" in error
    ? String((error as { code?: unknown }).code ?? "")
    : "";
  const message = typeof error === "object" && error !== null && "message" in error
    ? String((error as { message?: unknown }).message ?? "")
    : "";

  return (
    code === "42P01" ||
    code === "PGRST205" ||
    /does not exist|relation .* does not exist|schema cache|Could not find .* in the schema cache/i.test(message)
  );
}

export async function GET(req: Request) {
  try {
    const supabase = await supabaseServerTyped<any>();
    const { data: userRes } = await supabase.auth.getUser();

    if (!userRes?.user) {
      return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const requestedEscolaId = searchParams.get("escolaId") || searchParams.get("escola_id") || null;
    const escolaId = await resolveEscolaIdForUser(supabase, userRes.user.id, requestedEscolaId);
    
    if (!escolaId) {
      return NextResponse.json({ ok: false, error: "Perfil sem escola vinculada" }, { status: 400 });
    }

    const { error: roleError } = await requireRoleInSchool({
      supabase: supabase as any,
      escolaId,
      roles: [...K12_RELATORIOS_FINANCEIROS_ROLE_GROUP],
    });
    if (roleError) return roleError;

    const anoLetivoId = searchParams.get("ano_letivo_id") || searchParams.get("session_id") || null;
    const anoParam = searchParams.get("ano");
    if (anoParam !== null && !/^\d{4}$/.test(anoParam)) {
      return NextResponse.json({ ok: false, code: "ACADEMIC_YEAR_INVALID", error: "Ano lectivo inválido." }, { status: 400 });
    }
    const anoScope = await resolveAnoLetivoScope(supabase, escolaId, {
      anoLetivoId,
      ano: anoParam === null ? null : Number(anoParam),
    });
    // Nunca trocar um ano inexistente pelo ano civil em silêncio.
    if (!anoScope) {
      return NextResponse.json({ ok: false, code: "ACADEMIC_YEAR_NOT_FOUND", error: "Ano lectivo não encontrado nesta escola." }, { status: 404 });
    }
    if (anoParam !== null && Number(anoParam) !== anoScope.ano) {
      return NextResponse.json({ ok: false, code: "CROSS_YEAR_FILTER_MISMATCH", error: "Os filtros de ano não correspondem." }, { status: 409 });
    }
    const anoLetivo = anoScope.ano;
    const sessionId = anoScope.id;

    // Orquestração de Queries Paralelas
    const [
      propinasMensalRes,
      propinasTurmaRes,
      captacaoRes,
      fluxoMensalRes,
      inadimplenciaClasseRes
    ] = await Promise.all([
      // 2. Propinas Mensal
      applyKf2ListInvariants(
        supabase.from("vw_financeiro_propinas_mensal_escola").select("*").eq("escola_id", escolaId).eq("ano_letivo", anoLetivo),
        { defaultLimit: 50, order: [{ column: "ano", ascending: true }, { column: "mes", ascending: true }], tieBreakerColumn: "competencia_mes" }
      ),

      // 3. Propinas por Turma
      applyKf2ListInvariants(
        supabase.from("vw_financeiro_propinas_por_turma").select("*").eq("escola_id", escolaId).eq("ano_letivo", anoLetivo),
        { defaultLimit: 50, order: [{ column: "inadimplencia_pct", ascending: false }, { column: "total_em_atraso", ascending: false }], tieBreakerColumn: "turma_id" }
      ),

      // 4. Captação (Nova View)
      sessionId 
        ? supabase.from("vw_relatorio_financeiro_escolar_capitacao_mensal").select("*").eq("escola_id", escolaId).eq("ano_letivo", anoLetivo)
        : Promise.resolve({ data: [], error: null }),

      // 6. Fluxo Mensal
      sessionId 
        ? supabase.from("vw_relatorio_financeiro_escolar_fluxo_mensal").select("*").eq("escola_id", escolaId).eq("ano_letivo_id", sessionId)
        : Promise.resolve({ data: [], error: null }),

      // 7. Inadimplência por Classe
      sessionId 
        ? supabase.from("vw_relatorio_financeiro_escolar_inadimplencia_classe").select("*").eq("escola_id", escolaId).eq("ano_letivo_id", sessionId)
        : Promise.resolve({ data: [], error: null })
    ]);

    // Uma consulta falhada não pode ser apresentada como "sem dados".
    const falhas = Object.entries({
      "propinas mensais": propinasMensalRes.error,
      "propinas por turma": propinasTurmaRes.error,
      "captação": captacaoRes.error,
      "fluxo mensal": fluxoMensalRes.error,
      "inadimplência por classe": inadimplenciaClasseRes.error,
    }).filter(([, error]) => error);
    if (falhas.length > 0) {
      console.error("[financeiro/relatorios/escolar/full] consultas falhadas", falhas);
      return NextResponse.json(
        { ok: false, error: `Não foi possível carregar: ${falhas.map(([nome]) => nome).join(", ")}. Tente novamente.` },
        { status: 500 }
      );
    }

    // Processamento Propinas
    const mensal = (propinasMensalRes.data || []).map(row => {
      const date = new Date(row.ano, row.mes - 1, 1);
      const labelMes = date.toLocaleDateString("pt-PT", { month: "short", year: "numeric" })
        .replace(".", "")
        .replace(" de ", "/");
      
      return {
        anoLetivo: row.ano_letivo,
        ano: row.ano,
        mes: row.mes,
        labelMes: labelMes.charAt(0).toUpperCase() + labelMes.slice(1),
        competenciaMes: row.competencia_mes,
        qtdMensalidades: Number(row.qtd_mensalidades || 0),
        qtdEmAtraso: Number(row.qtd_em_atraso || 0),
        qtdPagasAdiantadas: Number(row.qtd_pagas_adiantadas || 0),
        qtdParciais: Number(row.qtd_parciais || 0),
        totalPrevisto: Number(row.total_previsto || 0),
        totalPago: Number(row.total_pago || 0),
        totalPagoAdiantado: Number(row.total_pago_adiantado || 0),
        totalParcialEmAberto: Number(row.total_parcial_em_aberto || 0),
        totalEmAtraso: Number(row.total_em_atraso || 0),
        inadimplenciaPct: Number(row.inadimplencia_pct || 0),
      };
    });

    const porTurma = (propinasTurmaRes.data || []).map(row => ({
      turmaId: row.turma_id,
      turmaNome: row.turma_nome,
      classe: row.classe_label,
      turno: row.turno,
      anoLetivo: row.ano_letivo,
      qtdMensalidades: Number(row.qtd_mensalidades || 0),
      qtdEmAtraso: Number(row.qtd_em_atraso || 0),
      totalPrevisto: Number(row.total_previsto || 0),
      totalPago: Number(row.total_pago || 0),
      totalPagoAdiantado: Number(row.total_pago_adiantado || 0),
      totalParcialEmAberto: Number(row.total_parcial_em_aberto || 0),
      totalEmAtraso: Number(row.total_em_atraso || 0),
      inadimplenciaPct: Number(row.inadimplencia_pct || 0),
      qtdPagasAdiantadas: Number(row.qtd_pagas_adiantadas || 0),
      qtdParciais: Number(row.qtd_parciais || 0),
    }));

    // Processamento Captação
    const captacaoMap: Record<string, any> = {};
    (captacaoRes.data || []).forEach(row => {
      const classeId = row.classe_id;
      if (!captacaoMap[classeId]) {
        captacaoMap[classeId] = {
          classeId,
          label: row.classe_label,
          matriculas: 0,
          confirmacoes: 0,
          bolsistas: 0,
          total: 0,
          detalhes_mensais: {},
        };
      }
      captacaoMap[classeId].matriculas += row.matriculas_qtd;
      captacaoMap[classeId].confirmacoes += row.confirmacoes_qtd;
      captacaoMap[classeId].bolsistas += row.bolsistas_qtd;
      captacaoMap[classeId].total += row.total_qtd;
      captacaoMap[classeId].detalhes_mensais[row.mes_ref.slice(0, 7)] = {
        matriculas: row.matriculas_qtd,
        confirmacoes: row.confirmacoes_qtd,
        bolsistas: row.bolsistas_qtd
      };
    });

    // Resumo: propinas pela vista mensal, caixa pelo fluxo mensal.
    const soma = (campo: keyof (typeof mensal)[number]) =>
      mensal.reduce((total, row) => total + Number(row[campo] ?? 0), 0);
    const mensalidades = soma("qtdMensalidades");
    const emAtraso = soma("qtdEmAtraso");
    const resumo = sessionId ? {
      mensalidades,
      emAtraso,
      pagasAdiantadas: soma("qtdPagasAdiantadas"),
      parciais: soma("qtdParciais"),
      previsto: soma("totalPrevisto"),
      pago: soma("totalPago"),
      pagoAdiantado: soma("totalPagoAdiantado"),
      parcialEmAberto: soma("totalParcialEmAberto"),
      atraso: soma("totalEmAtraso"),
      ...resumirFluxoCaixa(fluxoMensalRes.data || []),
      taxaAtrasoPct: mensalidades > 0 ? Number(((emAtraso / mensalidades) * 100).toFixed(1)) : 0,
    } : null;

    return NextResponse.json({
      ok: true,
      anoLetivo,
      resumo,
      mensal,
      porTurma,
      captacao: Object.values(captacaoMap),
      // O KLASSE ainda não tem registo de despesas: indisponível, não zero.
      despesas: [],
      totalDespesas: null,
      despesasDisponivel: false,
      fluxoMensal: (fluxoMensalRes.data || []).map(f => ({
        mesRef: f.mes_ref,
        saldoAnterior: Number(f.saldo_anterior || 0),
        entradasTotal: Number(f.entradas_total || 0),
        saidasTotal: Number(f.saidas_total || 0),
        diferenca: Number(f.diferenca || 0),
        saldoFinal: Number(f.saldo_final || 0),
      })),
      inadimplenciaClasse: (inadimplenciaClasseRes.data || []).map(i => ({
        mesRef: i.mes_ref,
        classeId: i.classe_id,
        classeLabel: i.classe_label,
        qtdEmAtraso: Number(i.qtd_em_atraso || 0),
        valorUnitarioMedio: Number(i.valor_unitario_medio || 0),
        totalEmAtraso: Number(i.total_em_atraso || 0),
        qtdParciais: Number(i.qtd_parciais || 0),
        totalParcialEmAberto: Number(i.total_parcial_em_aberto || 0),
      }))
    });

  } catch (err: any) {
    console.error("[financeiro/relatorios/escolar/full] fatal", err);
    return NextResponse.json({ ok: false, error: "Erro ao carregar relatório consolidado" }, { status: 500 });
  }
}
