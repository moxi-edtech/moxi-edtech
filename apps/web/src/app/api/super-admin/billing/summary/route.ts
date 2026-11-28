import { NextResponse } from "next/server";
import { requireSuperAdminRoute } from "@/lib/auth/requireSuperAdminRoute";
import { supabaseRouteClient } from "@/lib/supabaseServer";
import type { DBWithRPC } from "@/types/supabase-augment";
import { parseBillingSummary } from "@/lib/super-admin/billing-summary";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";
const headers = { "Cache-Control": "private, no-store" };
export async function GET() {
  const auth = await requireSuperAdminRoute();
  if (!auth.ok) return auth.response;
  try {
    const db = await supabaseRouteClient<DBWithRPC>();
    const result = await db.rpc("klasse_command_center_report", { p_section: "billing", p_offset: 0, p_days: 30 });
    const summary = result.error ? null : parseBillingSummary(result.data);
    if (!summary) return NextResponse.json({ ok: false, error: "Resumo de subscrições indisponível." }, { status: 503, headers });
    return NextResponse.json({ ok: true, summary }, { headers });
  } catch {
    return NextResponse.json({ ok: false, error: "Resumo de subscrições indisponível." }, { status: 503, headers });
  }
}
