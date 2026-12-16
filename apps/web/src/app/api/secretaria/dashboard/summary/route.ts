import { getSecretariaOverdueCount } from "@/lib/secretaria/dashboard-tuition-count";
import { effectiveGradeDeadline } from "@/lib/academico/grade-period-context";
import { NextResponse } from "next/server";
import { performance } from "node:perf_hooks";
import { createRouteClient } from "@/lib/supabase/route-client";
import { requireRoleInSchool } from "@/lib/authz";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { parsePlanTier } from "@/config/plans";
import { AlunoStatusSchema } from "@moxi/tenant-sdk/aluno";
import { getLiveSecretariaAcademicCounts } from "@/lib/secretaria/dashboard-enrollment-counts";

export const dynamic = "force-dynamic";
export const revalidate = 0;

type ResumoStatusItem = {
  status?: string | null;
  total?: number | string | null;
};

function isResumoStatusItem(value: unknown): value is ResumoStatusItem {
  return typeof value === "object" && value !== null;
}

function normalizeStatus(status: string) {
  const parsedStatus = AlunoStatusSchema.safeParse(status);
  if (!parsedStatus.success) {
    return { label: status || "Indefinido", context: "neutral" as const };
  }

  switch (parsedStatus.data) {
    case "ativo":
      return { label: "Ativo", context: "success" as const };
    case "concluido":
      return { label: "Concluído", context: "muted" as const };
    case "transferido":
    case "pendente":
      return { label: "Pendente", context: "alert" as const };
    case "inativo":
    case "suspenso":
    case "trancado":
    case "desistente":
      return { label: "Irregular", context: "alert" as const };
    default:
      return { label: status || "Indefinido", context: "neutral" as const };
  }
}

export async function GET(request: Request) {
  try {
    const shouldLog = process.env.NODE_ENV !== "production";
    const logId = shouldLog
      ? `secretaria.summary.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`
      : "";
    const totalStart = shouldLog ? performance.now() : 0;
    const log = (label: string, durationMs: number) => {
      if (shouldLog) {
        console.log(`${logId}.${label}: ${durationMs.toFixed(1)}ms`);
      }
    };

    const clientStart = shouldLog ? performance.now() : 0;
    const supabase = await createRouteClient();
    if (shouldLog) log("client", performance.now() - clientStart);

    const authStart = shouldLog ? performance.now() : 0;
    const { data: userRes } = await supabase.auth.getUser();
    const user = userRes?.user ?? null;
    if (shouldLog) log("auth", performance.now() - authStart);
    if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });

    const metaEscolaId = (user.app_metadata as { escola_id?: string | null } | null)?.escola_id ?? undefined;
    const requestedEscolaId = new URL(request.url).searchParams.get("escolaId");
    const resolveStart = shouldLog ? performance.now() : 0;
    const escolaId = await resolveEscolaIdForUser(
      supabase,
      user.id,
      requestedEscolaId,
      metaEscolaId ? String(metaEscolaId) : null
    );
    if (shouldLog) log("resolve", performance.now() - resolveStart);

    if (!escolaId) {
      if (requestedEscolaId) {
        return NextResponse.json({ ok: false, error: "Escola não autorizada" }, { status: 403 });
      }
      if (shouldLog) log("total", performance.now() - totalStart);
      return NextResponse.json({
        ok: true,
        counts: { alunos: 0, matriculas: 0, turmas: 0, pendencias: 0 },
        recentes: { pendencias: 0, novas_matriculas: [], avisos_recentes: [], fecho_trimestre: null },
        escola: { nome: null, plano: null, status: null },
      });
    }

    const { error: roleError } = await requireRoleInSchool({
      supabase,
      escolaId,
      roles: [
        "secretaria",
        "secretaria_financeiro",
        "admin_financeiro",
        "admin",
        "admin_escola",
        "staff_admin",
      ],
    });
    if (roleError) return roleError;

    const nowIso = new Date().toISOString();
    const queryStart = shouldLog ? performance.now() : 0;
    const [recentesRes, escolaRes, anoLetivoRes, slugRes] = await Promise.all([
      supabase
        .from("vw_secretaria_dashboard_kpis")
        .select("pendencias_importacao, resumo_status, novas_matriculas, avisos_recentes")
        .eq("escola_id", escolaId)
        .maybeSingle(),
      supabase
        .from("vw_escola_info")
        .select("nome, plano_atual, status")
        .eq("escola_id", escolaId)
        .maybeSingle(),
      supabase
        .from("anos_letivos")
        .select("id, ano")
        .eq("escola_id", escolaId)
        .eq("ativo", true)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase
        .from("escolas")
        .select("slug")
        .eq("id", escolaId)
        .maybeSingle(),
    ]);
    if (shouldLog) log("queries.parallel", performance.now() - queryStart);

    if (recentesRes.error) {
      return NextResponse.json({ ok: false, error: recentesRes.error.message }, { status: 500 });
    }
    if (escolaRes.error) {
      return NextResponse.json({ ok: false, error: escolaRes.error.message }, { status: 500 });
    }
    if (anoLetivoRes.error) {
      return NextResponse.json({ ok: false, error: anoLetivoRes.error.message }, { status: 500 });
    }
    if (slugRes.error) {
      return NextResponse.json({ ok: false, error: slugRes.error.message }, { status: 500 });
    }

    const resumoStatus = Array.isArray(recentesRes.data?.resumo_status)
      ? recentesRes.data?.resumo_status.filter(isResumoStatusItem)
      : [];
    const pendenciasMatriculas = resumoStatus
      .filter((item) => normalizeStatus(String(item.status ?? "")).context === "alert")
      .reduce((acc, item) => acc + Number(item.total ?? 0), 0);
    const pendenciasImportacao = Number(recentesRes.data?.pendencias_importacao ?? 0);
    const pendencias = pendenciasMatriculas + pendenciasImportacao;
    const anoLetivoId = anoLetivoRes.data?.id ?? null;
    const anoLetivo = anoLetivoRes.data?.ano ?? null;
    const [liveCounts, propinasEmAtraso] = await Promise.all([
      getLiveSecretariaAcademicCounts(supabase, escolaId, anoLetivo, anoLetivoId),
      getSecretariaOverdueCount(supabase, escolaId, anoLetivo),
    ]);
    const periodoStart = shouldLog ? performance.now() : 0;
    const { data: periodosFecho, error: periodoError } = anoLetivoId
      ? await supabase.from("periodos_letivos").select("numero,data_fim,trava_notas_em")
          .eq("escola_id",escolaId).eq("ano_letivo_id",anoLetivoId).eq("tipo","TRIMESTRE").is("offering_id",null)
          .order("numero",{ascending:true}).limit(4)
      : {data:[],error:null};
    const periodoFecho=(periodosFecho??[]).length===3 && [1,2,3].every(n=>(periodosFecho??[]).some(p=>p.numero===n))
      ? (periodosFecho??[]).map(row=>({numero:row.numero,trava_notas_em:effectiveGradeDeadline(row)}))
          .filter(row=>row.trava_notas_em!==null&&Date.parse(row.trava_notas_em)>Date.parse(nowIso))
          .sort((a,b)=>Date.parse(a.trava_notas_em!)-Date.parse(b.trava_notas_em!))[0]??null
      : null;
    if (shouldLog) log("periodo", performance.now() - periodoStart);

    if (periodoError) {
      return NextResponse.json({ ok: false, error: periodoError.message }, { status: 500 });
    }

    const response = NextResponse.json({
      ok: true,
      counts: {
        alunos: liveCounts.alunos,
        matriculas: liveCounts.matriculasHoje,
        anoLetivoId,
        anoLetivo,
        turmas: liveCounts.turmas,
        propinasEmAtraso,
        pendencias,
      },
      recentes: {
        pendencias,
        novas_matriculas: Array.isArray(recentesRes.data?.novas_matriculas)
          ? recentesRes.data?.novas_matriculas
          : [],
        avisos_recentes: Array.isArray(recentesRes.data?.avisos_recentes)
          ? recentesRes.data?.avisos_recentes
          : [],
        fecho_trimestre: periodoFecho?.trava_notas_em
          ? {
              numero: Number(periodoFecho.numero ?? 0),
              trava_notas_em: String(periodoFecho.trava_notas_em),
            }
          : null,
      },
      escola: {
        nome: escolaRes.data?.nome ?? null,
        slug: slugRes.data?.slug ?? null,
        plano: escolaRes.data?.plano_atual ? parsePlanTier(escolaRes.data.plano_atual) : null,
        status: escolaRes.data?.status ?? null,
      },
    });
    if (shouldLog) log("total", performance.now() - totalStart);
    return response;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
