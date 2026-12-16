import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabaseServer";
import { findClassesSemPreco } from "@/lib/financeiro/missing-pricing";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const supabase = await supabaseServer();
    const { data, error } = await supabase.auth.getUser();
    if (error || !data?.user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });
    const url = new URL(req.url);
    const school = url.searchParams.get("escola_id") ?? url.searchParams.get("escolaId");
    const year = url.searchParams.get("ano_letivo") ?? url.searchParams.get("ano");
    const escolaId = await resolveEscolaIdForUser(supabase, data.user.id, school);
    if (!escolaId) return NextResponse.json({ ok: false, error: "Sem acesso à escola" }, { status: 403 });
    const result = await findClassesSemPreco(supabase, escolaId, year);
    return NextResponse.json({ ok: true, escolaId, ...result }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    const code = (e as { code?: string } | null)?.code;
    const status = code === "42501" ? 403 : code === "22023" ? 400 : 503;
    return NextResponse.json({ ok: false, error: status === 403 ? "Sem autorização para consultar o preçário" : status === 400 ? "Ano lectivo inválido ou inexistente" : "Não foi possível verificar o preçário." }, { status });
  }
}
