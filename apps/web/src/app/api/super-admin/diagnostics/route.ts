import { NextResponse } from "next/server";
import { createServiceRoleClient } from "@moxi/tenant-sdk";
import { requireSuperAdminRoute } from "@/lib/auth/requireSuperAdminRoute";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

const noStore = { headers: { "Cache-Control": "private, no-store" } };

export async function GET() {
  const auth = await requireSuperAdminRoute();
  if (!auth.ok) return auth.response;

  try {
    const admin = createServiceRoleClient();
    const [outbox, cron] = await Promise.all([
      admin.rpc("get_outbox_status_summary"),
      admin.rpc("get_recent_cron_runs", { p_limit: 30 }),
    ]);
    if (outbox.error || cron.error || !Array.isArray(outbox.data) || !Array.isArray(cron.data)) {
      throw new Error("DIAGNOSTICS_UNAVAILABLE");
    }
    const summary: Record<string, { total: number; oldest_age_minutes: number | null }> = {};
    const now = Date.now();
    for (const row of outbox.data) {
      const total = Number(row.total);
      if (row.total == null || !Number.isSafeInteger(total) || total < 0) {
        throw new Error("INVALID_OUTBOX_COUNT");
      }
      const oldest = row.oldest ? Date.parse(row.oldest) : NaN;
      summary[row.status] = {
        total,
        oldest_age_minutes: Number.isFinite(oldest) ? Math.max(0, Math.floor((now - oldest) / 60000)) : null,
      };
    }
    return NextResponse.json({
      ok: true,
      outbox: summary,
      cronRuns: cron.data.map(run => ({
        jobid: run.jobid, status: run.status, start_time: run.start_time, end_time: run.end_time,
        return_message: run.status === "failed" ? "Consultar logs do job" : null,
      })),
    }, noStore);
  } catch {
    return NextResponse.json({ ok: false, error: "Não foi possível carregar o diagnóstico." }, { status: 500, ...noStore });
  }
}
