import { getSecretariaOverdueCount } from "@/lib/secretaria/dashboard-tuition-count";
import SecretariaDashboardPage from "@/app/secretaria/(portal-secretaria)/page";
import { getDefaultK12PortalPathForRole } from "@/lib/permissions";
import { K12_OPERACOES_PRIMARY_ROLE } from "@/lib/roles";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import type { DBWithRPC } from "@/types/supabase-augment";
import { getLiveSecretariaAcademicCounts } from "@/lib/secretaria/dashboard-enrollment-counts";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { redirect } from "next/navigation";
import type { DashboardCounts, DashboardRecentes } from "@/app/secretaria/(portal-secretaria)/types";

type RecentEnrollment = DashboardRecentes["novas_matriculas"][number];
type RecentNotice = DashboardRecentes["avisos_recentes"][number];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isRecentEnrollment(value: unknown): value is RecentEnrollment {
  if (!isRecord(value) || !isRecord(value.aluno) || !isRecord(value.turma)) return false;
  return typeof value.id === "string" &&
    typeof value.created_at === "string" &&
    typeof value.aluno.nome === "string" &&
    typeof value.turma.nome === "string";
}

function isRecentNotice(value: unknown): value is RecentNotice {
  return isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.titulo === "string" &&
    typeof value.resumo === "string" &&
    typeof value.data === "string";
}

export default async function SecretariaLandingPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ aluno?: string; view?: string; modo?: string }>;
}) {
  const { id: escolaParam } = await params;
  const sp = searchParams ? await searchParams : undefined;
  const supabase = await supabaseServerTyped<DBWithRPC>();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/redirect");

  const metaEscolaId = (user.app_metadata as { escola_id?: string | null } | null)?.escola_id ?? null;
  const resolvedEscolaId = await resolveEscolaIdForUser(
    supabase,
    user.id,
    escolaParam,
    metaEscolaId ? String(metaEscolaId) : null
  );

  if (!resolvedEscolaId) redirect("/redirect");

  const { data: vinculo } = await supabase
    .from("escola_users")
    .select("papel")
    .eq("escola_id", resolvedEscolaId)
    .eq("user_id", user.id)
    .maybeSingle();

  const papel = (vinculo?.papel ?? null) as string | null;

  const normalizedPapel = String(papel ?? "").trim().toLowerCase();
  if (normalizedPapel === K12_OPERACOES_PRIMARY_ROLE || normalizedPapel === "admin_secretaria") {
    const qp = new URLSearchParams(sp as Record<string, string> | undefined);
    const query = qp.toString();
    const dest = `/escola/${escolaParam}/operacoes/dashboard`;
    redirect(`${dest}${query ? `?${query}` : ""}`);
  }

  if (normalizedPapel && normalizedPapel !== "secretaria" && normalizedPapel !== "secretaria_financeiro") {
    const qp = new URLSearchParams(sp as Record<string, string> | undefined);
    const query = qp.toString();
    const dest = getDefaultK12PortalPathForRole(normalizedPapel, escolaParam);
    redirect(`${dest}${query ? `?${query}` : ""}`);
  }

  const [recentesRes, anoLetivoRes] = await Promise.all([
    supabase.from("vw_secretaria_dashboard_kpis").select("pendencias_importacao, novas_matriculas, avisos_recentes").eq("escola_id", resolvedEscolaId).maybeSingle(),
    supabase.from("anos_letivos").select("id, ano").eq("escola_id", resolvedEscolaId).eq("ativo", true).order("created_at", { ascending: false }).limit(1).maybeSingle(),
  ]);

  if (anoLetivoRes.error) throw anoLetivoRes.error;
  const anoLetivo = anoLetivoRes.data?.ano ?? null;
  const anoLetivoId = anoLetivoRes.data?.id ?? null;
  const [liveCounts, propinasEmAtraso] = await Promise.all([
    getLiveSecretariaAcademicCounts(supabase, resolvedEscolaId, anoLetivo, anoLetivoId),
    getSecretariaOverdueCount(supabase, resolvedEscolaId, anoLetivo),
  ]);

  const dashboardCounts: DashboardCounts = {
    alunos: liveCounts.alunos,
    matriculas: liveCounts.matriculasHoje,
    anoLetivo,
    anoLetivoId,
    turmas: liveCounts.turmas,
    propinasEmAtraso,
    pendencias: recentesRes.error ? 0 : Number(recentesRes.data?.pendencias_importacao ?? 0),
  };

  const dashboardRecentes: DashboardRecentes | null = recentesRes.error ? null : {
    pendencias: Number(recentesRes.data?.pendencias_importacao ?? 0),
    novas_matriculas: Array.isArray(recentesRes.data?.novas_matriculas) ? recentesRes.data.novas_matriculas.filter(isRecentEnrollment) : [],
    avisos_recentes: Array.isArray(recentesRes.data?.avisos_recentes) ? recentesRes.data.avisos_recentes.filter(isRecentNotice) : [],
    fecho_trimestre: null,
  };

  return <SecretariaDashboardPage initialCounts={dashboardCounts} initialRecentes={dashboardRecentes} escolaId={resolvedEscolaId} />;
}
