import { NextResponse } from "next/server";
import { z } from "zod";
import { authorizeEscolaAction } from "@/lib/escola/disciplinas";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { buildCutoverHealthReport } from "@/lib/operacoes-academicas/cutover-health";
import type { Database } from "~types/supabase";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(request: Request) {
  const supabase = await supabaseServerTyped<Database>();
  const { data: auth } = await supabase.auth.getUser();
  const user = auth?.user;

  if (!user) {
    return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });
  }

  const escolaId = await resolveEscolaIdForUser(supabase, user.id);
  if (!escolaId) {
    return NextResponse.json({ ok: false, error: "Escola inválida" }, { status: 403 });
  }
  const authz = await authorizeEscolaAction(supabase as any, escolaId, user.id, ["configurar_escola"]);
  if (!authz.allowed) {
    return NextResponse.json({ ok: false, error: authz.reason || "Sem permissão" }, { status: 403 });
  }

  const params = new URL(request.url).searchParams;
  const selection = {
    from_session_id: params.get("from_session_id"),
    to_session_id: params.get("to_session_id"),
  };
  const selected = selection.from_session_id !== null || selection.to_session_id !== null;
  const parsed = z.object({ from_session_id: z.string().uuid(), to_session_id: z.string().uuid() }).safeParse(selection);
  if (selected && !parsed.success) {
    return NextResponse.json({ ok: false, code: "CUTOVER_CONTEXT_INVALID", error: "Seleccione o ano de origem e de destino." }, { status: 400 });
  }
  const report = await buildCutoverHealthReport(supabase, escolaId, parsed.success ? parsed.data : undefined);
  return NextResponse.json({ ok: true, report }, { headers: { "Cache-Control": "no-store" } });
}
