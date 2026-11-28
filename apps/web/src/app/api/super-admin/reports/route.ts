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
  const offset = Number(params.get("offset") ?? 0);
  if (!section.success || !Number.isSafeInteger(offset) || offset < 0 || offset > 100000 || offset % 25 !== 0)
    return NextResponse.json({ error: "Filtro inválido." }, { status: 400 });
  const headers = { "Cache-Control": "private, no-store" };
  const db = await supabaseRouteClient<DBWithRPC>();
  const { data, error } = await db.rpc("klasse_command_center_report", { p_section: section.data, p_offset: offset });
  const result = reportSchema.safeParse({ section: section.data, data });
  if (error || !result.success) return NextResponse.json({ error: "Indicador indisponível." }, { status: 503, headers });
  return NextResponse.json(result.data, { headers });
}
