import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceRoleClient } from "@moxi/tenant-sdk";
import { requireSuperAdminRoute } from "@/lib/auth/requireSuperAdminRoute";
import { readOutboxSummary, readOutboxFailures } from "@/lib/server/super-admin-diagnostics";
import { parseFailureFilters } from "@/lib/super-admin/outbox-diagnostics";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";
export async function GET(request: Request) {
  const auth = await requireSuperAdminRoute();
  if (!auth.ok) return auth.response;
  try {
    const params = new URL(request.url).searchParams;
    if (params.get("view") === "failures") {
      const filters = parseFailureFilters(params, Date.now());
      if (!filters) return NextResponse.json({ ok: false, error: "Filtro inválido" }, { status: 400, headers: { "Cache-Control": "private, no-store" } });
      return NextResponse.json({ ok: true, ...await readOutboxFailures(filters) }, { headers: { "Cache-Control": "private, no-store" } });
    }
    if (params.get("view") === "summary") {
      return NextResponse.json({ ok: true, outbox: await readOutboxSummary() }, { headers: { "Cache-Control": "private, no-store" } });
    }
    const admin = createServiceRoleClient();
    const [outbox, cronRuns, sms] = await Promise.all([
      readOutboxSummary(), admin.rpc("get_recent_cron_runs", { p_limit: 30 }),
      process.env.KLASSE_CONNECT_ENABLED === "true" ? Promise.resolve((admin as unknown as SupabaseClient).rpc("klasse_sms_super_admin_summary")).then(r=>r.error?null:r.data).catch(()=>null) : Promise.resolve(null),
    ]);
    if (cronRuns.error) throw new Error("CRON_UNAVAILABLE");
    return NextResponse.json({ ok: true, outbox, sms, cronRuns: (cronRuns.data ?? []).map((run) => ({
      jobid: run.jobid, status: run.status, start_time: run.start_time, end_time: run.end_time,
      return_message: run.status === "failed" ? "Consultar logs do job" : null,
    })) }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ ok: false, error: "Não foi possível carregar o diagnóstico." }, { status: 500 });
  }
}
