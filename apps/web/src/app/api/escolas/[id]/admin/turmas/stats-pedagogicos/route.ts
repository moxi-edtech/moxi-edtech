import { NextRequest, NextResponse } from "next/server";
import { createRouteClient } from "@/lib/supabase/route-client";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: escolaId } = await params;
  try {
    const supabase = await createRouteClient();
    const { data: auth } = await supabase.auth.getUser();
    const user = auth?.user;

    if (!user) {
      return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });
    }

    const userEscolaId = await resolveEscolaIdForUser(
      supabase as any,
      user.id,
      escolaId
    );

    if (!userEscolaId) {
      return NextResponse.json({ ok: false, error: "Sem permissão" }, { status: 403 });
    }

    // A RPC ainda devolve todas as turmas (contrato SQL por fechar,
    // ver docs/qa/TURMAS_ARQUIVADAS_NIVEL2_SQL.md); a superfície só
    // expõe turmas activas do ano lectivo activo.
    const [{ data, error }, { data: activeYear }] = await Promise.all([
      (supabase as any).rpc("get_turmas_pedagogico_stats", { p_escola_id: userEscolaId }),
      (supabase as any).from("anos_letivos").select("id").eq("escola_id", userEscolaId)
        .eq("ativo", true).order("data_inicio", { ascending: false }).limit(1).maybeSingle(),
    ]);
    if (error) {
      console.error("Error fetching pedagogical stats:", error);
      return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    }
    const { data: activeTurmas, error: turmasError } = activeYear?.id
      ? await (supabase as any).from("turmas").select("id")
          .eq("escola_id", userEscolaId).eq("session_id", activeYear.id)
          .eq("status_validacao", "ativo").limit(1000)
      : { data: [], error: null };
    if (turmasError) {
      return NextResponse.json({ ok: false, error: turmasError.message }, { status: 500 });
    }
    const activeIds = new Set((activeTurmas ?? []).map((row: any) => row.id));
    const items = (data || []).filter((row: any) => activeIds.has(row.turma_id));

    // Map the RPC results to a more convenient structure for the frontend if needed
    // The RPC already returns: turma_id, media_presenca, media_notas, alumnos_abaixo_presenca, alumnos_abaixo_notas, is_desescoberta, decomposicao_saude
    
    return NextResponse.json({ 
      ok: true, 
      items 
    });

  } catch (e: any) {
    console.error("Unexpected error in pedagogical stats API:", e);
    return NextResponse.json({ ok: false, error: e?.message || "Erro inesperado" }, { status: 500 });
  }
}
