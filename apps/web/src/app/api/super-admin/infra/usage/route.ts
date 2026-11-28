import { NextResponse } from "next/server";
import postgres from "postgres";

import { requireSuperAdminRoute } from "@/lib/auth/requireSuperAdminRoute";
import { configuredLimit, metricInteger } from "@/lib/super-admin/infra-metrics";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

function resolveDbUrl() {
  const dbUrl =
    process.env.DB_URL?.trim() ||
    process.env.DATABASE_URL?.trim() ||
    process.env.SUPABASE_DB_URL?.trim() ||
    "";

  if (!dbUrl) {
    throw new Error("DB_URL/DATABASE_URL/SUPABASE_DB_URL não definido.");
  }

  return dbUrl;
}

type SizeRow = { bytes: number | string | null };
type TopTableRow = { table_name: string; bytes: number | string | null };
type PortalRow = { portal: string | null; total: number | string | null };
type CronCountRow = CountRow & { failed: number | string };
type CountRow = {
  total: number | string | null;
  oldest: string | null;
  newest: string | null;
};

export async function GET() {
  let sql: postgres.Sql | null = null;
  const auth = await requireSuperAdminRoute();
  if (!auth.ok) return auth.response;

  try {
    const format = "json";
    sql = postgres(resolveDbUrl(), { max: 1, prepare: false });

    const [
      dbSizeRows,
      topTableRows,
      storageRows,
      cronSizeRows,
      cronCountRows,
      auditSizeRows,
      auditCountRows,
      auditPortalRows,
    ] = await Promise.all([
      sql<SizeRow[]>`select pg_database_size(current_database()) as bytes`,
      sql<TopTableRow[]>`
        select
          n.nspname || '.' || c.relname as table_name,
          pg_total_relation_size(c.oid) as bytes
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where c.relkind in ('r', 'm')
          and n.nspname not in ('pg_catalog', 'information_schema')
        order by pg_total_relation_size(c.oid) desc
        limit 8
      `,
      sql<SizeRow[]>`
        select coalesce(sum((metadata->>'size')::bigint), 0) as bytes
        from storage.objects
      `,
      sql<SizeRow[]>`
        select pg_total_relation_size('cron.job_run_details'::regclass) as bytes
      `,
      sql<CronCountRow[]>`
        select
          count(*) as total,
          count(*) filter (where status = 'failed') as failed,
          min(start_time)::text as oldest,
          max(start_time)::text as newest
        from cron.job_run_details
      `,
      sql<SizeRow[]>`
        select pg_total_relation_size('public.audit_logs'::regclass) as bytes
      `,
      sql<CountRow[]>`
        select
          count(*) as total,
          min(created_at)::text as oldest,
          max(created_at)::text as newest
        from public.audit_logs
      `,
      sql<PortalRow[]>`
        select case when portal in ('super_admin','admin_escola','secretaria','financeiro','professor','aluno','outro') then portal else 'por_classificar' end as portal, count(*) as total
        from public.audit_logs
        group by 1
        order by count(*) desc
      `,
    ]);

    const dbLimitMb = configuredLimit(process.env.SUPABASE_DB_LIMIT_MB);
    const storageLimitMb = configuredLimit(process.env.SUPABASE_STORAGE_LIMIT_MB);

    const dbSizeBytes = metricInteger(dbSizeRows[0]?.bytes);
    const storageBytes = metricInteger(storageRows[0]?.bytes);
    const cronBytes = metricInteger(cronSizeRows[0]?.bytes);
    const auditBytes = metricInteger(auditSizeRows[0]?.bytes);

    const dbSizeMb = dbSizeBytes / (1024 * 1024);
    const storageMb = storageBytes / (1024 * 1024);
    const cronMb = cronBytes / (1024 * 1024);
    const auditMb = auditBytes / (1024 * 1024);

    const cronTotal = metricInteger(cronCountRows[0]?.total);
    const auditTotal = metricInteger(auditCountRows[0]?.total);
    const cronFailed = metricInteger(cronCountRows[0]?.failed);

    const recommendations: string[] = [];
    if (dbLimitMb !== null && dbSizeMb >= dbLimitMb * 0.9) {
      recommendations.push("Verificar a quota e o crescimento; rever a retenção antes de qualquer limpeza.");
    }
    if (cronMb >= 150) {
      recommendations.push("Reduzir retenção de cron.job_run_details para 7-14 dias em sucessos e 30-60 dias em falhas.");
    }
    if (auditMb >= 40) {
      recommendations.push("Criar política de retenção/arquivo para audit_logs e cortar ruído operacional.");
    }
    if (cronFailed >= 1000) {
      recommendations.push("Investigar jobs com alta taxa de falha para reduzir crescimento de job_run_details.");
    }

    const payload = {
      ok: true,
      metrics: {
        db_size_mb: dbSizeMb,
        db_size_limit_mb: dbLimitMb,
        storage_mb: storageMb,
        storage_limit_mb: storageLimitMb,
        api_calls_24h: null,
        api_calls_limit: null,
        bandwidth_mb: null,
        bandwidth_limit_mb: configuredLimit(process.env.SUPABASE_BANDWIDTH_LIMIT_MB),
        top_tables: topTableRows.map((row) => ({
          name: row.table_name,
          size_mb: metricInteger(row.bytes) / (1024 * 1024),
        })),
        cron_job_run_details_mb: cronMb,
        cron_runs_total: cronTotal,
        cron_failed_total: cronFailed,
        cron_oldest_at: cronCountRows[0]?.oldest ?? null,
        cron_newest_at: cronCountRows[0]?.newest ?? null,
        audit_logs_mb: auditMb,
        audit_logs_total: auditTotal,
        audit_oldest_at: auditCountRows[0]?.oldest ?? null,
        audit_newest_at: auditCountRows[0]?.newest ?? null,
        audit_by_portal: auditPortalRows.map((row) => ({
          portal: row.portal ?? "sem_portal",
          total: metricInteger(row.total),
        })),
        recommendations,
      },
    };

    if (format === "json") {
      const res = NextResponse.json(payload, { headers: { "Cache-Control": "private, no-store" } });
      res.headers.set(
        "Content-Disposition",
        `attachment; filename="super_admin_infra_snapshot_${new Date().toISOString().replace(/[:.]/g, "-")}.json"`
      );
      return res;
    }

    return NextResponse.json(payload, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ ok: false, error: "Não foi possível concluir a operação." }, { status: 500 });
  } finally {
    await sql?.end({ timeout: 1 }).catch(() => null);
  }
}
