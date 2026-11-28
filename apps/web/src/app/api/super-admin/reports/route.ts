import { NextResponse } from "next/server";
import { requireSuperAdminRoute } from "@/lib/auth/requireSuperAdminRoute";
import { sections, reportSchema } from "@/lib/super-admin/operational-report";
import { supabaseRouteClient } from "@/lib/supabaseServer";
import type { DBWithRPC } from "@/types/supabase-augment";

export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const auth = await requireSuperAdminRoute();
  if (!auth.ok) return auth.response;
  const params = new URL(request.url).searchParams;
  const section = sections.safeParse(params.get("section"));
  const offsetText = params.get("offset") ?? "0";
  const offset = Number(offsetText);
  const daysText = params.get("days") ?? "30";
  const days = Number(daysText);
  const headers = { "Cache-Control": "private, no-store" };
  if (!section.success || ["section","offset","days"].some(key => params.getAll(key).length > 1) || !/^\d{1,6}$/.test(offsetText) || !["1","7","30"].includes(daysText) || offset < 0 || offset > 100000 || offset % 25 !== 0 || (section.data !== "academic" && offset !== 0) || (section.data !== "usage" && days !== 30))
    return NextResponse.json({ error: "Filtro inválido." }, { status: 400, headers });
  try {
  const db = await supabaseRouteClient<DBWithRPC>();
  const { data, error } = await db.rpc("klasse_command_center_report", { p_section: section.data, p_offset: offset, p_days: days });
  const result = reportSchema.safeParse({ section: section.data, data });
  if (error || !result.success) return NextResponse.json({ error: "Indicador indisponível." }, { status: 503, headers });
  return NextResponse.json(result.data, { headers });
  } catch { return NextResponse.json({ error: "Indicador indisponível." }, { status: 503, headers }); }
}
