import { NextResponse } from "next/server";
import { requireRoleInSchool } from "@/lib/authz";
import { K12_RELATORIOS_FINANCEIROS_ROLE_GROUP } from "@/lib/roles";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { applyKf2ListInvariants } from "@/lib/kf2";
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
      return NextResponse.json(
        { ok: false, error: "Não autenticado" },
        { status: 401 }
      );
    }

    const { searchParams } = new URL(req.url);
    const requestedEscolaId =
      searchParams.get("escolaId") ||
      searchParams.get("escola_id") ||
      null;
    const escolaId = await resolveEscolaIdForUser(
      supabase,
      userRes.user.id,
      requestedEscolaId
    );
    if (!escolaId) {
      return NextResponse.json({ ok: false, error: "Perfil sem escola vinculada" }, { status: 400 });
    }

    const { error: roleError } = await requireRoleInSchool({
      supabase: supabase as any,
      escolaId,
      roles: [...K12_RELATORIOS_FINANCEIROS_ROLE_GROUP],
    });
    if (roleError) return roleError;

    const anoLetivoId =
      searchParams.get("ano_letivo_id") ||
      searchParams.get("session_id") ||
      searchParams.get("sessionId") ||
      null;
    const anoParam = searchParams.get("ano");
    if (anoParam !== null && !/^\d{4}$/.test(anoParam)) {
      return NextResponse.json({ ok: false, code: "ACADEMIC_YEAR_INVALID", error: "Ano letivo inválido." }, { status: 400 });
    }
    const anoScope = await resolveAnoLetivoScope(supabase, escolaId, {
      anoLetivoId,
      ano: anoParam === null ? null : Number(anoParam),
    });
    // Nunca trocar um filtro inexistente pelo ano civil atual em silêncio.
    if (!anoScope) {
      return NextResponse.json({ ok: false, code: "ACADEMIC_YEAR_NOT_FOUND", error: "Ano letivo não encontrado nesta escola." }, { status: 404 });
    }
    if (anoParam !== null && Number(anoParam) !== anoScope.ano) {
      return NextResponse.json({ ok: false, code: "CROSS_YEAR_FILTER_MISMATCH", error: "Os filtros de ano não correspondem." }, { status: 409 });
    }
    const anoLetivo = anoScope.ano;

    // 1) Série mensal (para gráficos)
    let mensalQuery = supabase
      .from("vw_financeiro_propinas_mensal_escola")
      .select(
        `
        escola_id,
        ano_letivo,
        ano,
        mes,
        competencia_mes,
        qtd_mensalidades,
        qtd_em_atraso,
        qtd_pagas_adiantadas,
        qtd_parciais,
        total_previsto,
        total_pago,
        total_pago_adiantado,
        total_parcial_em_aberto,
        total_em_atraso,
        inadimplencia_pct
      `
      )
      .eq("ano_letivo", anoLetivo)
      .eq("escola_id", escolaId);

    mensalQuery = applyKf2ListInvariants(mensalQuery, {
      defaultLimit: 50,
      order: [
        { column: "ano", ascending: true },
        { column: "mes", ascending: true },
      ],
      tieBreakerColumn: "competencia_mes",
    });

    const { data: mensal, error: mensalError } = await mensalQuery;

    if (mensalError) {
      if (isMissingReadModelError(mensalError)) {
        return NextResponse.json(
          {
            ok: true,
            anoLetivo,
            mensal: [],
            porTurma: [],
            warning: "Read model de propinas indisponível; retornado vazio.",
          },
          { status: 200 }
        );
      }

      console.error("[financeiro/relatorios/propinas] mensalError", mensalError);
      return NextResponse.json(
        {
          ok: false,
          error: "Erro ao carregar resumo mensal de propinas.",
          details: mensalError.message,
        },
        { status: 500 }
      );
    }

    // 2) Ranking por turma (MV)
    let turmaQuery = supabase
      .from("vw_financeiro_propinas_por_turma")
      .select(
        `
        escola_id,
        ano_letivo,
        turma_id,
        turma_nome,
        classe_label,
        turno,
        qtd_mensalidades,
        qtd_em_atraso,
        qtd_pagas_adiantadas,
        qtd_parciais,
        total_previsto,
        total_pago,
        total_pago_adiantado,
        total_parcial_em_aberto,
        total_em_atraso,
        inadimplencia_pct
      `
      )
      .eq("escola_id", escolaId)
      .eq("ano_letivo", anoLetivo);

    turmaQuery = applyKf2ListInvariants(turmaQuery, {
      defaultLimit: 50,
      order: [
        { column: "inadimplencia_pct", ascending: false },
        { column: "total_em_atraso", ascending: false },
        { column: "turma_id", ascending: true },
      ],
      tieBreakerColumn: "turma_id",
    });

    const { data: porTurma, error: turmaError } = await turmaQuery;

    if (turmaError) {
      if (isMissingReadModelError(turmaError)) {
        return NextResponse.json(
          {
            ok: true,
            anoLetivo,
            mensal: [],
            porTurma: [],
            warning: "Read model de propinas por turma indisponível; retornado vazio.",
          },
          { status: 200 }
        );
      }

      console.error("[financeiro/relatorios/propinas] turmaError", turmaError);
      return NextResponse.json(
        {
          ok: false,
          error: "Erro ao carregar resumo de propinas por turma.",
          details: turmaError.message,
        },
        { status: 500 }
      );
    }

    // Normalização para o front
    const mensalSeries = (mensal ?? []).map((row) => ({
      anoLetivo: row.ano_letivo,
      ano: row.ano,
      mes: row.mes,
      labelMes: `${String(row.mes).padStart(2, "0")}/${row.ano}`,
      competenciaMes: row.competencia_mes,
      qtdMensalidades: Number(row.qtd_mensalidades ?? 0),
      qtdEmAtraso: Number(row.qtd_em_atraso ?? 0),
      qtdPagasAdiantadas: Number(row.qtd_pagas_adiantadas ?? 0),
      qtdParciais: Number(row.qtd_parciais ?? 0),
      totalPrevisto: Number(row.total_previsto ?? 0),
      totalPago: Number(row.total_pago ?? 0),
      totalPagoAdiantado: Number(row.total_pago_adiantado ?? 0),
      totalParcialEmAberto: Number(row.total_parcial_em_aberto ?? 0),
      totalEmAtraso: Number(row.total_em_atraso ?? 0),
      inadimplenciaPct: Number(row.inadimplencia_pct ?? 0),
    }));

    const rankingTurmas = (porTurma ?? []).map((row) => ({
      turmaId: row.turma_id,
      turmaNome: row.turma_nome,
      classe: row.classe_label,
      turno: row.turno,
      anoLetivo: row.ano_letivo,
      qtdMensalidades: Number(row.qtd_mensalidades ?? 0),
      qtdEmAtraso: Number(row.qtd_em_atraso ?? 0),
      qtdPagasAdiantadas: Number(row.qtd_pagas_adiantadas ?? 0),
      qtdParciais: Number(row.qtd_parciais ?? 0),
      totalPrevisto: Number(row.total_previsto ?? 0),
      totalPago: Number(row.total_pago ?? 0),
      totalPagoAdiantado: Number(row.total_pago_adiantado ?? 0),
      totalParcialEmAberto: Number(row.total_parcial_em_aberto ?? 0),
      totalEmAtraso: Number(row.total_em_atraso ?? 0),
      inadimplenciaPct: Number(row.inadimplencia_pct ?? 0),
    }));

    return NextResponse.json(
      {
        ok: true,
        anoLetivoId: anoScope?.id ?? null,
        anoLetivo,
        periodo: {
          inicio: anoScope?.dataInicio ?? null,
          fim: anoScope?.dataFim ?? null,
        },
        mensal: mensalSeries,
        porTurma: rankingTurmas,
      },
      { status: 200 }
    );
  } catch (err: any) {
    console.error("[financeiro/relatorios/propinas] fatal", err);
    return NextResponse.json(
      {
        ok: false,
        error: "Erro inesperado ao carregar relatório de propinas.",
      },
      { status: 500 }
    );
  }
}
