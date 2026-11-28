import { NextResponse } from "next/server";
import { requireSuperAdminRoute } from "@/lib/auth/requireSuperAdminRoute";
import { createServiceRoleClient } from "@moxi/tenant-sdk";
import { summarizeBilling } from "@/lib/super-admin/billing-summary";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";
const headers = { "Cache-Control": "private, no-store" };
export async function GET() {
  const auth = await requireSuperAdminRoute();
  if (!auth.ok) return auth.response;
  try {
    const result = await createServiceRoleClient().from("assinaturas")
      .select("escola_id,status,ciclo,valor_kz,data_inicio,data_renovacao", { count: "exact" })
      .in("status", ["activa", "pendente"]).limit(1000);
    const summary = result.error ? null : summarizeBilling(result.data, result.count, Date.now());
    if (!summary) return NextResponse.json({ ok: false, error: "Resumo de subscrições indisponível." }, { status: 503, headers });
    return NextResponse.json({ ok: true, summary }, { headers });
  } catch {
    return NextResponse.json({ ok: false, error: "Resumo de subscrições indisponível." }, { status: 503, headers });
  }
}
