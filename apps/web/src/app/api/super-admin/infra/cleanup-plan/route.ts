import { NextResponse } from "next/server";
import postgres from "postgres";

import { requireSuperAdminRoute } from "@/lib/auth/requireSuperAdminRoute";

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

type CountRow = { total: number | string | null };

export async function GET() {
  let sql: postgres.Sql | null = null;

  try {
    const auth = await requireSuperAdminRoute();
    if (!auth.ok) return auth.response;

    sql = postgres(resolveDbUrl(), { max: 1, prepare: false });

    const [
      cronSucceededRows,
      cronFailedRows,
      auditRows,
    ] = await Promise.all([
      sql<CountRow[]>`
        select count(*) as total
        from cron.job_run_details
        where status = 'succeeded'
          and start_time < now() - interval '14 days'
      `,
      sql<CountRow[]>`
        select count(*) as total
        from cron.job_run_details
        where status = 'failed'
          and start_time < now() - interval '60 days'
      `,
      sql<CountRow[]>`
        select count(*) as total
        from public.audit_logs
        where created_at < now() - interval '90 days'
      `,
    ]);

    return NextResponse.json({
      ok: true,
      plan: {
        retention_policy: {
          cron_succeeded_days: 14,
          cron_failed_days: 60,
          audit_logs_days: 90,
        },
        candidates: {
          cron_succeeded: Number(cronSucceededRows[0]?.total ?? 0),
          cron_failed: Number(cronFailedRows[0]?.total ?? 0),
          audit_logs: Number(auditRows[0]?.total ?? 0),
        },
      },
    });
  } catch {
    return NextResponse.json({ ok: false, error: "Não foi possível concluir a operação." }, { status: 500 });
  } finally {
    await sql?.end({ timeout: 1 }).catch(() => null);
  }
}
