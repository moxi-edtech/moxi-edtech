import { NextRequest, NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { createSchoolRoleGuard } from "@/lib/authz";
import { applyKf2ListInvariants } from "@/lib/kf2";
import { readMensalidadesStatus, summarizeMensalidadesStatus } from "@/lib/dashboard-mensalidades";

export const dynamic = "force-dynamic";
export const revalidate = 0;

function last12MonthsLabels(): string[] {
  const months = ["Jan","Fev","Mar","Abr","Mai","Jun","Jul","Ago","Set","Out","Nov","Dez"];
  const now = new Date();
  const arr: string[] = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    arr.push(months[d.getMonth()]);
  }
  return arr;
}

function monthKeyFromIsoDate(value: string): string {
  const match = /^(\d{4})-(\d{2})/.exec(value);
  if (match) return `${match[1]}-${match[2]}`;
  const d = new Date(value);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export async function GET(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id: escolaId } = await context.params; 

  try {
    const supabase = await supabaseServer();
    const guard = await createSchoolRoleGuard(supabase);
    const user = guard.user;
    if (!user) {
      return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });
    }

    const metaEscolaId = (user.app_metadata as { escola_id?: string | null } | null)?.escola_id ?? null;
    const resolvedEscolaId = await resolveEscolaIdForUser(
      supabase as any,
      user.id,
      escolaId,
      metaEscolaId ? String(metaEscolaId) : null
    );

    if (!resolvedEscolaId) {
      return NextResponse.json({ ok: false, error: "Sem permissão" }, { status: 403 });
    }

    const { error: roleError } = await guard.requireRoleInSchool({
      escolaId: resolvedEscolaId,
      roles: ["admin", "admin_escola", "staff_admin", "secretaria", "admin_financeiro"],
    });
    if (roleError) return roleError;

    const now = new Date();

    let matriculasMesQuery = supabase
      .from('vw_admin_matriculas_por_mes' as any)
      .select('mes, total')
      .eq('escola_id', resolvedEscolaId)
      .order('mes', { ascending: true });
    matriculasMesQuery = applyKf2ListInvariants(matriculasMesQuery, { 
      defaultLimit: 50,
      tieBreakerColumn: 'mes'
    });

    const [
      countsRes,
      pagamentosRes,
      matriculasMesRes,
      anoLetivoRes,
    ] = await Promise.all([
      supabase
        .from('vw_admin_dashboard_counts' as any)
        .select('alunos_ativos, turmas_total, professores_total, avaliacoes_total')
        .eq('escola_id', resolvedEscolaId)
        .maybeSingle(),
      readMensalidadesStatus(supabase, resolvedEscolaId),
      matriculasMesQuery,
      supabase.from("anos_letivos").select("ano").eq("escola_id", resolvedEscolaId).eq("ativo", true).maybeSingle(),
    ]);

    const pagamentos = summarizeMensalidadesStatus(pagamentosRes, anoLetivoRes.data?.ano != null && !anoLetivoRes.error);
    if (countsRes.error || pagamentosRes.error || matriculasMesRes.error || anoLetivoRes.error ||
        !countsRes.data || (anoLetivoRes.data?.ano != null && pagamentos === null)) {
      console.error("[admin-dashboard] read unavailable", {
        counts: countsRes.error?.code, payments: pagamentosRes.error?.code,
        enrollments: matriculasMesRes.error?.code, academicYear: anoLetivoRes.error?.code,
      });
      return NextResponse.json({ ok: false, error: "Indicadores temporariamente indisponíveis." }, { status: 503 });
    }

    // KPI: Gráfico de Matrículas
    const monthsLabels = last12MonthsLabels();
    const counts = new Array(12).fill(0);
    const monthKeys: string[] = [];
    for (let i = 11; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      monthKeys.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
    }
    (matriculasMesRes.data || []).forEach((row: any) => {
      const key = monthKeyFromIsoDate(String(row.mes ?? ""));
      const idx = monthKeys.indexOf(key);
      if (idx >= 0) counts[idx] = Number(row.total || 0);
    });

    const avisos: Array<{ id: string; titulo: string; dataISO: string }> = [];

    const countsData = countsRes.data as
      | {
          alunos_ativos?: number | null
          turmas_total?: number | null
          professores_total?: number | null
          avaliacoes_total?: number | null
        }
      | null;

    return NextResponse.json({
      ok: true,
      kpis: {
        alunos: countsData?.alunos_ativos ?? 0,
        turmas: countsData?.turmas_total ?? 0,
        professores: countsData?.professores_total ?? 0,
        avaliacoes: countsData?.avaliacoes_total ?? 0,
      },
      avisos,
      eventos: [], // Se tiveres tabela de eventos, adiciona ao Promise.all
      charts: {
        meses: monthsLabels,
        alunosPorMes: counts,
        pagamentos,
        pagamentosDisponiveis: pagamentos !== null
      },
    });

  } catch (e: any) {
    console.error("Erro Dashboard:", e);
    return NextResponse.json({ ok: false, error: e?.message || 'Erro interno' }, { status: 500 });
  }
}
