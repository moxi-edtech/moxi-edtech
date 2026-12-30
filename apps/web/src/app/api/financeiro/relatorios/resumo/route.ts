import { NextResponse } from "next/server";
import { requireRoleInSchool } from "@/lib/authz";
import { K12_RELATORIOS_FINANCEIROS_ROLE_GROUP } from "@/lib/roles";
import { resumirFluxoCaixa } from "@/lib/financeiro/fluxo-caixa";
import { resolveAnoLetivoScope } from "@/lib/financeiro/resolveAnoLetivoScope";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import type { Database } from "~types/supabase";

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
    const supabase = await supabaseServerTyped<Database>();
    const { data: userRes } = await supabase.auth.getUser();

    if (!userRes?.user) {
      return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });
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

    let propinasRows: Array<{
      qtd_mensalidades: number | null;
      qtd_em_atraso: number | null;
      qtd_pagas_adiantadas: number | null;
      qtd_parciais: number | null;
      total_previsto: number | null;
      total_pago: number | null;
      total_pago_adiantado: number | null;
      total_parcial_em_aberto: number | null;
      total_em_atraso: number | null;
    }> = [];

    const { data: propinas, error: propinasError } = await supabase
      .from("vw_financeiro_propinas_mensal_escola")
      .select(
        "qtd_mensalidades, qtd_em_atraso, qtd_pagas_adiantadas, qtd_parciais, total_previsto, total_pago, total_pago_adiantado, total_parcial_em_aberto, total_em_atraso"
      )
      .eq("escola_id", escolaId)
      .eq("ano_letivo", anoLetivo);

    if (propinasError && !isMissingReadModelError(propinasError)) {
      return NextResponse.json(
        { ok: false, error: "Erro ao carregar resumo de propinas", details: propinasError.message },
        { status: 500 }
      );
    }

    propinasRows = propinas ?? [];

    // Caixa agregada na base de dados: sem truncagem e sem confundir dívida com saídas.
    let caixa = resumirFluxoCaixa([]);
    if (anoScope?.id) {
      const { data: fluxo, error: fluxoError } = await (supabase as any)
        .from("vw_relatorio_financeiro_escolar_fluxo_mensal")
        .select("mes_ref, saldo_anterior, entradas_total, saidas_total")
        .eq("escola_id", escolaId)
        .eq("ano_letivo_id", anoScope.id)
        .order("mes_ref", { ascending: true });
      if (fluxoError) {
        return NextResponse.json(
          { ok: false, error: "Erro ao carregar fluxo de caixa do período", details: fluxoError.message },
          { status: 500 }
        );
      }
      caixa = resumirFluxoCaixa(fluxo ?? []);
    }

    const resumo = propinasRows.reduce(
      (acc, row) => {
        acc.mensalidades += Number(row.qtd_mensalidades ?? 0);
        acc.emAtraso += Number(row.qtd_em_atraso ?? 0);
        acc.pagasAdiantadas += Number(row.qtd_pagas_adiantadas ?? 0);
        acc.parciais += Number(row.qtd_parciais ?? 0);
        acc.previsto += Number(row.total_previsto ?? 0);
        acc.pago += Number(row.total_pago ?? 0);
        acc.pagoAdiantado += Number(row.total_pago_adiantado ?? 0);
        acc.parcialEmAberto += Number(row.total_parcial_em_aberto ?? 0);
        acc.atraso += Number(row.total_em_atraso ?? 0);
        return acc;
      },
      {
        mensalidades: 0,
        emAtraso: 0,
        pagasAdiantadas: 0,
        parciais: 0,
        previsto: 0,
        pago: 0,
        pagoAdiantado: 0,
        parcialEmAberto: 0,
        atraso: 0,
      }
    );

    return NextResponse.json({
      ok: true,
      anoLetivo,
      anoLetivoId: anoScope?.id ?? null,
      periodo: {
        inicio: anoScope?.dataInicio ?? null,
        fim: anoScope?.dataFim ?? null,
      },
      resumo: {
        ...resumo,
        ...caixa,
        taxaAtrasoPct:
          resumo.mensalidades > 0 ? Number(((resumo.emAtraso / resumo.mensalidades) * 100).toFixed(1)) : 0,
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Erro inesperado ao carregar resumo";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
