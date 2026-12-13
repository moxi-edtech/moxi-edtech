import { NextResponse } from "next/server";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { hasPedagogicalCapability } from "@/lib/institutional-access/authority.server";
import { authorizeTurmasManage } from "@/lib/escola/disciplinas";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { renderHorarioTurmaPdfBuffer } from "@/lib/horarios/renderHorarioTurmaPdf";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const supabase = await supabaseServerTyped<any>();
    const { data: userRes } = await supabase.auth.getUser();
    const user = userRes?.user;
    if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });

    const { id: turmaId } = await ctx.params;
    const { data: turmaScope, error: turmaScopeError } = await supabase
      .from("turmas")
      .select("escola_id,ano_letivo_id")
      .eq("id", turmaId)
      .maybeSingle();

    if (turmaScopeError) {
      return NextResponse.json({ ok: false, error: turmaScopeError.message }, { status: 400 });
    }

    if(!turmaScope?.escola_id)return NextResponse.json({ok:false,error:"Turma indisponível."},{status:404});
    const escolaId = await resolveEscolaIdForUser(supabase as any, user.id, turmaScope.escola_id);
    if (!escolaId) return NextResponse.json({ ok: false, error: "Escola não encontrada" }, { status: 403 });

    const authz = await authorizeTurmasManage(supabase as any, escolaId, user.id);
    const { searchParams } = new URL(req.url);
    let versionId=searchParams.get("versao_id");
    if (!authz.allowed) {
      if(escolaId!==turmaScope.escola_id||!turmaScope.ano_letivo_id||!await hasPedagogicalCapability(supabase,escolaId,"schedules.manage",user.id))return NextResponse.json({ok:false,error:"Sem permissão"},{status:403});
      const {data:scope,error}=await supabase.rpc("pedagogical_timetable_editor_v1",{p_escola_id:escolaId,p_turma_id:turmaId,p_ano_letivo_id:turmaScope.ano_letivo_id});
      if(error||!scope)return NextResponse.json({ok:false,error:"Horário indisponível."},{status:error?.code==="42501"?403:409});
      // The delegated editor exports the official version, never an arbitrary draft.
      if(!scope.official_id||(versionId&&versionId!==scope.official_id))return NextResponse.json({ok:false,error:"Apenas o horário oficial pode ser exportado."},{status:409});
      versionId=scope.official_id;
    }
    const { buffer, filename } = await renderHorarioTurmaPdfBuffer({
      supabase: supabase as any,
      escolaId,
      turmaId,
      versaoId: versionId,
    });

    return new NextResponse(buffer as any, {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${searchParams.get("inline") === "1" ? "inline" : "attachment"}; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[secretaria/turmas/horario/pdf] error:", e);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
