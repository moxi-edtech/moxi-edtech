import { NextResponse } from "next/server";
import { createServiceRoleClient } from "@moxi/tenant-sdk";
import { requireSuperAdminRoute } from "@/lib/auth/requireSuperAdminRoute";
import { readOutboxSummary, readOutboxFailures } from "@/lib/server/super-admin-diagnostics";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function GET(request: Request) {
  const auth = await requireSuperAdminRoute();
  if (!auth.ok) return auth.response;
  try {
    const params = new URL(request.url).searchParams;
    if (params.get("view") === "failures") {
      const offset = Number(params.get("offset") ?? "0");
      const schoolId = params.get("school");
      if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000 || (schoolId && !UUID.test(schoolId))) {
        return NextResponse.json({ ok: false, error: "Filtro inválido" }, { status: 400 });
      }
      return NextResponse.json({ ok: true, ...await readOutboxFailures(offset, schoolId) }, { headers: { "Cache-Control": "private, no-store" } });
    }
    const admin = createServiceRoleClient();
    const [outbox, cronRuns] = await Promise.all([
      readOutboxSummary(), (admin as any).rpc("get_recent_cron_runs", { p_limit: 30 }),
    ]);
    if (cronRuns.error) throw new Error("CRON_UNAVAILABLE");
    return NextResponse.json({ ok: true, outbox, cronRuns: (cronRuns.data ?? []).map((run: any) => ({
      jobid: run.jobid, status: run.status, start_time: run.start_time, end_time: run.end_time,
      return_message: run.status === "failed" ? "Consultar logs do job" : null,
    })) }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ ok: false, error: "Não foi possível carregar o diagnóstico." }, { status: 500 });
  }
}
