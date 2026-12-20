import { NextResponse } from "next/server";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { hasPedagogicalCapability } from "@/lib/institutional-access/authority.server";
import { authorizeTimetableManage, authorizeTurmasManage } from "@/lib/escola/disciplinas";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { HorarioPdfError, renderHorarioTurmaPdfBuffer } from "@/lib/horarios/renderHorarioTurmaPdf";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

const NO_STORE = { "Cache-Control": "private, no-store" };

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const supabase = await supabaseServerTyped<any>();
    const { data: userRes } = await supabase.auth.getUser();
    const user = userRes?.user;
    if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401, headers: NO_STORE });

    const { id: turmaId } = await ctx.params;
    const { data: turmaScope, error: turmaScopeError } = await supabase
      .from("turmas")
      .select("escola_id,ano_letivo_id")
      .eq("id", turmaId)
      .maybeSingle();

    if (turmaScopeError) {
      return NextResponse.json({ ok: false, error: "Não foi possível consultar a turma." }, { status: 503, headers: NO_STORE });
    }

    if(!turmaScope?.escola_id)return NextResponse.json({ok:false,error:"Turma indisponível."},{status:404,headers:NO_STORE});
    const escolaId = await resolveEscolaIdForUser(supabase as any, user.id, turmaScope.escola_id);
    if (!escolaId) return NextResponse.json({ ok: false, error: "Escola não encontrada" }, { status: 403, headers: NO_STORE });

    const { searchParams } = new URL(req.url);
    let versionId=searchParams.get("versao_id");
    const anoLetivoId=searchParams.get("ano_letivo_id");
    if (anoLetivoId && anoLetivoId!==turmaScope.ano_letivo_id) {
      return NextResponse.json({ok:false,error:"O ano lectivo indicado não corresponde a esta turma."},{status:409,headers:NO_STORE});
    }
    if (escolaId!==turmaScope.escola_id) {
      return NextResponse.json({ok:false,error:"Turma indisponível."},{status:404,headers:NO_STORE});
    }
    // Exportar o horário publicado é leitura: não exigir escrita a quem tem
    // schedules.read (Secretaria/Direcção Pedagógica) nem aos papéis de
    // horário; a versão continua validada como publicada no renderizador.
    const [authz, timetableAuthz, canReadSchedules] = await Promise.all([
      authorizeTurmasManage(supabase as any, escolaId, user.id),
      authorizeTimetableManage(supabase as any, escolaId, user.id),
      hasPedagogicalCapability(supabase,escolaId,"schedules.read",user.id),
    ]);
    if (!authz.allowed && !timetableAuthz.allowed && !canReadSchedules) {
      if(!turmaScope.ano_letivo_id||!await hasPedagogicalCapability(supabase,escolaId,"schedules.manage",user.id))return NextResponse.json({ok:false,error:"Sem permissão"},{status:403,headers:NO_STORE});
      const {data:scope,error}=await supabase.rpc("pedagogical_timetable_editor_v1",{p_escola_id:escolaId,p_turma_id:turmaId,p_ano_letivo_id:turmaScope.ano_letivo_id});
      if(error||!scope)return NextResponse.json({ok:false,error:"Horário indisponível."},{status:error?.code==="42501"?403:409,headers:NO_STORE});
      // The delegated editor exports the official version, never an arbitrary draft.
      if(!scope.official_id||(versionId&&versionId!==scope.official_id))return NextResponse.json({ok:false,error:"Apenas o horário oficial pode ser exportado."},{status:409,headers:NO_STORE});
      versionId=scope.official_id;
    }
    const { buffer, filename } = await renderHorarioTurmaPdfBuffer({
      supabase: supabase as any,
      escolaId,
      turmaId,
      versaoId: versionId,
      anoLetivoId,
    });

    return new NextResponse(buffer as any, {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${searchParams.get("inline") === "1" ? "inline" : "attachment"}; filename="${filename}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (e) {
    if (e instanceof HorarioPdfError) {
      return NextResponse.json({ ok: false, error: e.message }, { status: e.status, headers: NO_STORE });
    }
    console.error("[secretaria/turmas/horario/pdf] error:", e instanceof Error ? `${e.name}: ${e.message}` : String(e));
    return NextResponse.json({ ok: false, error: "Não foi possível gerar o horário." }, { status: 503, headers: NO_STORE });
  }
}
