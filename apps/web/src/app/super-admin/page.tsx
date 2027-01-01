import { readOutboxSummary } from "@/lib/server/super-admin-diagnostics";
import { notFound, redirect } from "next/navigation";
import { DashboardHeader } from "@/components/dashboard/DashboardHeader";
import CommandCenterWorkspace from "@/components/super-admin/CommandCenterWorkspace";
import OperationalReport from "@/components/super-admin/OperationalReport";
import SchoolsSection from "@/components/super-admin/SchoolsSection";
import { calcularSaudeEscola } from "@/lib/super-admin/escola-saude-utils";
import { isSuperAdminRole } from "@/lib/auth/requireSuperAdminAccess";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import type { DBWithRPC } from "@/types/supabase-augment";
import { createServiceRoleClient } from "@moxi/tenant-sdk";
import { deferDashboardRead, exactCount, parseSchools, sumCounts } from "@/lib/super-admin/global-metrics";

export const dynamic = "force-dynamic";


const billingLabels: Record<string, string> = {
  BILLING_SUBSCRIPTION_UPDATED: "Subscrição actualizada", BILLING_SUBSCRIPTION_SUSPENDED: "Subscrição suspensa",
  BILLING_SUBSCRIPTION_REACTIVATED: "Subscrição reactivada", BILLING_RECEIPT_CONFIRMED: "Comprovativo confirmado",
  BILLING_RECEIPT_REJECTED: "Comprovativo rejeitado",
};
const numberFormat = new Intl.NumberFormat("pt-AO");
const format = (value: number | null | undefined) => value == null ? "—" : numberFormat.format(value);

function fulfilled<T>(result: PromiseSettledResult<T>): T | undefined {
  return result.status === "fulfilled" ? result.value : undefined;
}

// Capture the clock at the authenticated data-loading boundary, once per request.
async function loadDashboardSnapshot() {
  const supabase = await supabaseServerTyped<DBWithRPC>();
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError || !auth.user) redirect("/redirect");
  const { data: profile, error: profileError } = await supabase
    .from("profiles").select("role").eq("user_id", auth.user.id).is("deleted_at", null).single();
  if (profileError || !isSuperAdminRole(profile?.role)) notFound();

  // Exact global HEAD counts, authorized by the active global profile above.
  // Other readers keep their existing explicit authorization boundary.
  const counts = () => createServiceRoleClient();
  const results = await Promise.allSettled([
    deferDashboardRead(() => counts().from("escolas").select("id", { count: "exact", head: true }).eq("status", "ativa")),
    deferDashboardRead(() => counts().from("profiles").select("user_id", { count: "exact", head: true }).is("deleted_at", null)),
    deferDashboardRead(() => supabase.rpc("admin_get_escola_health_metrics")),
    deferDashboardRead(() => counts().from("audit_logs").select("id, created_at, action, entity, escola_id, escolas(nome)")
      .eq("command_center_source", "server_operation").order("created_at", { ascending: false }).limit(8)),
    deferDashboardRead(() => supabase.rpc("klasse_admin_active_users", { p_limit: 0, p_offset: 0, p_search: "" })),
    deferDashboardRead(readOutboxSummary),
  ] as const);

  return { results, now: Date.now() };
}

export default async function SuperAdminDashboard() {
  const { results, now } = await loadDashboardSnapshot();
  const active = fulfilled(results[0]);
  const people = fulfilled(results[1]);
  const health = fulfilled(results[2]);
  const logs = fulfilled(results[3]);
  const presence = fulfilled(results[4]);
  const outbox = fulfilled(results[5]);
  const failedProcessing = outbox ? sumCounts([outbox.failed?.total ?? 0, outbox.dead?.total ?? 0]) ?? null : null;
  const presenceData = presence?.data;
  const activeUsers = !presence?.error && presenceData && typeof presenceData === "object" && !Array.isArray(presenceData) && typeof presenceData.total === "number" && Number.isSafeInteger(presenceData.total) && presenceData.total >= 0 ? presenceData.total : null;

  const schools = health && !health.error ? parseSchools(health.data, exactCount(active)) : undefined;
  const risk = schools?.filter(s => {
    const access = s.ultimo_acesso ? Date.parse(s.ultimo_acesso) : NaN;
    return !Number.isFinite(access) || now - access > 5 * 86400000;
  }).length;
  const score = schools?.length ? Math.round(schools.reduce((sum, s) => sum + calcularSaudeEscola({ ...s, turmas_total: s.turmas }, now), 0) / schools.length) : undefined;
  const pending = schools?.filter(s => !s.onboarding_finalizado).length;
  const studentTotal = schools ? sumCounts(schools.map(s => s.alunos_ativos)) : undefined;

  const metrics = {
    schools: format(exactCount(active)),
    students: format(studentTotal),
    users: format(exactCount(people)),
    health: score == null ? "—" : format(score) + "%",
  };
  const date = new Intl.DateTimeFormat("pt-AO", { timeZone: "Africa/Luanda", weekday: "long", day: "numeric", month: "long" }).format(new Date(now));

  return (
    <div data-testid="super-admin-command-center" className="min-w-0 space-y-6">
      <DashboardHeader title="Visão geral" description="Gestão da plataforma KLASSE" largeDesktopTitle />
      <CommandCenterWorkspace identityAdminEnabled={process.env.KLASSE_IDENTITY_ADMIN_READ === "true"} date={date} pending={pending} risk={risk} activeUsers={activeUsers} failedProcessing={failedProcessing} networkStatus={risk == null ? "Estado da rede indisponível" : schools?.length === 0 ? "Sem escolas para avaliar" : risk > 0 ? format(risk) + " escolas sem registo de actividade nos últimos 5 dias" : "Todas as escolas activas com registo de actividade nos últimos 5 dias"} metrics={metrics} finance={<OperationalReport section="billing" />} schools={schools ? <SchoolsSection escolas={schools.map(s => ({ ...s, semActividadeRecente: !s.ultimo_acesso || now - Date.parse(s.ultimo_acesso) > 5 * 86400000 }))} /> : <p className="text-sm text-muted-foreground">Não foi possível carregar as escolas.</p>} activity={
      <section aria-labelledby="super-admin-activity-title" className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-4">
        <h2 id="super-admin-activity-title" className="text-base font-semibold text-foreground">Operações de cobrança registadas pelo servidor</h2>
        {!logs || logs.error || !logs.data ? <p className="text-sm text-muted-foreground">Não foi possível carregar a actividade.</p> :
          logs.data.length === 0 ? <p className="text-sm text-muted-foreground">Nenhuma actividade registada.</p> :
          <div className="divide-y divide-border">
            {logs.data.map(log => (
              <div key={log.id} className="flex flex-wrap items-start justify-between gap-2 py-2.5 text-sm">
                <span className="min-w-0 break-words text-foreground"><span className="block font-medium">{(log.escolas as unknown as { nome?: string } | null)?.nome ?? "Sistema Central"}</span><span className="text-xs text-muted-foreground">{billingLabels[log.action ?? ""] ?? "Operação de cobrança"}</span></span>
                <time className="shrink-0 text-xs text-muted-foreground" dateTime={log.created_at ?? undefined}>{log.created_at ? new Date(log.created_at).toLocaleString("pt-AO", { timeZone: "Africa/Luanda", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—"}</time>
              </div>
            ))}
          </div>}
      </section>
      } />
    </div>
  );
}
