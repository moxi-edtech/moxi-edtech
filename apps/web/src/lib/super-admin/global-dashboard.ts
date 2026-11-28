import "server-only";
import { notFound, redirect } from "next/navigation";
import { createServiceRoleClient } from "@moxi/tenant-sdk";
import { supabaseServer } from "@/lib/supabaseServer";
import { isSuperAdminRole } from "@/lib/auth/requireSuperAdminAccess";
import { calcularSaudeEscola } from "./escola-saude-utils";
import { exactCount, parseSchools, parsePaymentStatuses, sumCounts, type GlobalDashboardData } from "./global-metrics";

function fulfilled<T>(result: PromiseSettledResult<T>): T | undefined {
  return result.status === "fulfilled" ? result.value : undefined;
}

/** Global read only. Never resolve the current tenant or a school academic year. */
export async function getGlobalDashboardData() {
  const supabase = await supabaseServer();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) redirect("/redirect");
  const { data: profile, error: profileError } = await supabase.from("profiles")
    .select("role").eq("user_id", user.id).is("deleted_at", null).maybeSingle();
  if (profileError || !isSuperAdminRole(profile?.role)) notFound();

  // Only exact scalar counts use the existing server-only service client:
  // profile RLS must not silently restrict this global total to the caller.
  const counts = async () => {
    const admin = createServiceRoleClient();
    return Promise.allSettled([
      admin.from("escolas").select("id", { count: "exact", head: true }).eq("status", "ativa"),
      admin.from("profiles").select("user_id", { count: "exact", head: true }).is("deleted_at", null),
    ] as const);
  };
  const payments = async () => {
    // The existing payment view has its own global/tenant predicate.
    const global = await supabase.rpc("is_super_or_global_admin");
    if (global.error || global.data !== true) return undefined;
    return supabase.from("vw_pagamentos_status").select("status, total", { count: "exact" });
  };
  const results = await Promise.allSettled([
    counts(),
    supabase.rpc("admin_get_escola_health_metrics"),
    payments(),
    supabase.from("audit_logs").select("id, created_at, action, entity, escola_id, escolas(nome)")
      .neq("action", "PAGE_VIEW").neq("action", "CLIENT_REPORTED_PASSWORD_CHANGE").order("created_at", { ascending: false }).limit(8),
  ] as const);
  const countsResult = fulfilled(results[0]);
  const schoolCount = exactCount(countsResult ? fulfilled(countsResult[0]) : undefined);
  const profiles = exactCount(countsResult ? fulfilled(countsResult[1]) : undefined);
  const healthRows = fulfilled(results[1]);
  const schools = healthRows && !healthRows.error ? parseSchools(healthRows.data, schoolCount) : undefined;
  const paymentRows = fulfilled(results[2]);
  const charts = paymentRows && !paymentRows.error ? parsePaymentStatuses(paymentRows.data, exactCount(paymentRows)) : undefined;
  const students = schools ? sumCounts(schools.map(school => school.alunos_ativos)) : undefined;
  const now = Date.now();
  const health = schools?.length ? {
    escolasEmRisco: schools.filter(school => !school.ultimo_acesso || now - Date.parse(school.ultimo_acesso) > 5 * 86400000).length,
    scoreMedio: Math.round(schools.reduce((sum, school) => sum + calcularSaudeEscola({ ...school, turmas_total: school.turmas }), 0) / schools.length),
  } : undefined;
  const audit = fulfilled(results[3]);
  const activities = audit && !audit.error && audit.data ? audit.data.map(log => ({
    id: String(log.id),
    titulo: (log.escolas as unknown as { nome?: string } | null)?.nome ?? "Sistema Central",
    resumo: `${log.action} · ${log.entity}`,
    data: log.created_at ?? "",
  })) : undefined;
  const dashboard: GlobalDashboardData = { escolas: schoolCount, usuarios: profiles, matriculas: students, financeiro: charts?.eficiencia };
  return { dashboard, charts, health, activities, schools };
}
