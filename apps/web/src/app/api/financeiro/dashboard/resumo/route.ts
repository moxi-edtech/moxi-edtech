// @kf2 allow-scan
import { NextResponse } from "next/server";
import { requireRoleInSchool } from "@/lib/authz";
import { K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP } from "@/lib/roles";
import { z } from "zod";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { AcademicYearContextError, resolveAcademicYearContext } from "@/lib/academic-year/context";
import type { Database } from "~types/supabase";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const querySchema = z.object({
  range_start: z.string().optional(),
  range_end: z.string().optional(),
  ano_letivo_id: z.string().uuid().optional(),
});

const normalizeDate = (value?: string | null) => {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
};

const toMonthStart = (value: string | null) => {
  if (!value) return null;
  return `${value.slice(0, 7)}-01`;
};

export async function GET(request: Request) {
  try {
    const supabase = await supabaseServer();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const escolaId = await resolveEscolaIdForUser(supabase as any, user.id, searchParams.get("escolaId"));
    if (!escolaId) {
      return NextResponse.json({ ok: false, error: "Escola não identificada" }, { status: 403 });
    }

    const roleCheck = await requireRoleInSchool({ supabase: supabase as any, escolaId, roles: [...K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP, "diretor"] });
    if (roleCheck.error) return roleCheck.error;
    const { data: tenantId, error: tenantError } = await supabase.rpc("current_tenant_escola_id");
    if (tenantError) return NextResponse.json({ ok: false, error: "Não foi possível confirmar o contexto da escola" }, { status: 503 });
    if (tenantId !== escolaId) return NextResponse.json({ ok: false, error: "A escola seleccionada não corresponde à sessão activa" }, { status: 403 });

    const parsed = querySchema.safeParse({
      range_start: searchParams.get("range_start") || undefined,
      range_end: searchParams.get("range_end") || undefined,
      ano_letivo_id: searchParams.get("ano_letivo_id") || undefined,
    });

    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: "Parâmetros inválidos" }, { status: 400 });
    }

    const academicContext = await resolveAcademicYearContext(supabase, {
      userId: user.id,
      requestedEscolaId: escolaId,
      requestedAcademicYearId: parsed.data.ano_letivo_id,
      operation: "READ",
    });
    const { data: academicYearRow, error: academicYearError } = academicContext
      ? await supabase
          .from("anos_letivos")
          .select("data_inicio, data_fim")
          .eq("id", academicContext.anoLetivoId)
          .eq("escola_id", escolaId)
          .maybeSingle()
      : { data: null, error: null };
    if (academicYearError) {
      return NextResponse.json({ ok: false, error: academicYearError.message }, { status: 500 });
    }
    const academicStart = academicYearRow?.data_inicio ?? null;
    const academicEnd = academicYearRow?.data_fim ?? null;

    const start = toMonthStart(normalizeDate(parsed.data.range_start));
    const end = toMonthStart(normalizeDate(parsed.data.range_end));

    // Previsto/realizado respeitam o intervalo pedido (o dashboard usa o mês atual).
    // Inadimplência é estoque vencido: deve carregar competências anteriores do mesmo
    // ano letivo até o fim do intervalo, senão no início de um mês novo a dívida do
    // mês anterior desaparece do KPI "Em atraso".
    let periodKpisQuery = (supabase as any)
      .from("vw_financeiro_kpis_mes_ano")
      .select("escola_id, mes_ref, previsto_total, realizado_total")
      .eq("escola_id", escolaId)
      .eq("ano_letivo_id", academicContext?.anoLetivoId ?? "");

    if (start) periodKpisQuery = periodKpisQuery.gte("mes_ref", start);
    if (end) periodKpisQuery = periodKpisQuery.lte("mes_ref", end);
    if (academicStart) periodKpisQuery = periodKpisQuery.gte("mes_ref", toMonthStart(academicStart));
    if (academicEnd) periodKpisQuery = periodKpisQuery.lte("mes_ref", academicEnd);

    const overdueEnd = end ?? toMonthStart(new Date().toISOString().slice(0, 10));
    let overdueKpisQuery = (supabase as any)
      .from("vw_financeiro_kpis_mes_ano")
      .select("mes_ref, inadimplencia_total")
      .eq("escola_id", escolaId)
      .eq("ano_letivo_id", academicContext?.anoLetivoId ?? "");

    if (academicStart) overdueKpisQuery = overdueKpisQuery.gte("mes_ref", toMonthStart(academicStart));
    if (overdueEnd) overdueKpisQuery = overdueKpisQuery.lte("mes_ref", overdueEnd);
    if (academicEnd) overdueKpisQuery = overdueKpisQuery.lte("mes_ref", academicEnd);

    const [
      { data: kpis, error: kpisError },
      { data: overdueKpis, error: overdueKpisError },
    ] = await Promise.all([periodKpisQuery, overdueKpisQuery]);

    if (kpisError || overdueKpisError) {
      return NextResponse.json(
        { ok: false, error: kpisError?.message ?? overdueKpisError?.message ?? "Falha ao carregar resumo financeiro" },
        { status: 500 }
      );
    }

    const previsto = (kpis ?? []).reduce(
      (acc: number, row: { previsto_total: number | null }) => acc + Number(row.previsto_total ?? 0),
      0
    );
    const realizado = (kpis ?? []).reduce(
      (acc: number, row: { realizado_total: number | null }) => acc + Number(row.realizado_total ?? 0),
      0
    );
    const inadimplencia = (overdueKpis ?? []).reduce(
      (acc: number, row: { inadimplencia_total: number | null }) => acc + Number(row.inadimplencia_total ?? 0),
      0
    );

    const percentRealizado = previsto ? Math.round((realizado / previsto) * 100) : 0;

    const { data: dashboardRow, error: dashboardError } = await (supabase as any)
      .from("vw_financeiro_dashboard_ano")
      .select("alunos_inadimplentes, alunos_em_dia")
      .eq("escola_id", escolaId)
      .eq("ano_letivo_id", academicContext?.anoLetivoId ?? "")
      .maybeSingle();

    const { count: inadimplentesCount, error: countError } = await (supabase as any)
      .from("vw_financeiro_inadimplencia_top_ano")
      .select("aluno_id", { count: "exact", head: true })
      .eq("escola_id", escolaId)
      .eq("ano_letivo_id", academicContext?.anoLetivoId ?? "");

    if (dashboardError || countError) {
      return NextResponse.json({ ok: false, error: "Não foi possível carregar os indicadores de alunos" }, { status: 503 });
    }

    const alunosInadimplentesCount = Number(
      inadimplentesCount ?? dashboardRow?.alunos_inadimplentes ?? 0
    );
    const alunosEmDia = Number(dashboardRow?.alunos_em_dia ?? 0);

    return NextResponse.json({
      ok: true,
      data: {
        previsto,
        realizado,
        inadimplencia,
        percent_realizado: percentRealizado,
        alunos_inadimplentes: alunosInadimplentesCount,
        alunos_em_dia: alunosEmDia,
      },
    });
  } catch (e) {
    if (e instanceof AcademicYearContextError) return NextResponse.json({ ok: false, error: e.message, code: e.code }, { status: e.status });
    const message = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
