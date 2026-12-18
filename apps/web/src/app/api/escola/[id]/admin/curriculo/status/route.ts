import { canUsePedagogicalCourseInstallScope } from "@/lib/institutional-access/course-install-release.server";
import { readInstitutionalAuthority } from "@/lib/institutional-access/authority.server";
import { readLatestCurriculumStatusPages } from "@/lib/academico/curriculum-status-pages";
import { authorizeCurriculumOperation } from "@/lib/escola/disciplinas";
import { NextRequest, NextResponse } from "next/server";
import { createRouteClient } from "@/lib/supabase/route-client";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { applyKf2ListInvariants } from "@/lib/kf2";
import { observeCurriculumStatusGuard } from "@/lib/institutional-access/identity-shadow.server";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id: escolaId } = await context.params;
  try {
    const supabase = await createRouteClient();
    const { data: auth } = await supabase.auth.getUser();
    const user = auth?.user;
    if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });

    const userEscolaId = await resolveEscolaIdForUser(supabase as any, user.id, escolaId);
    if (!userEscolaId) {
      return NextResponse.json({ ok: false, error: "Sem permissão" }, { status: 403 });
    }

    const authority=await readInstitutionalAuthority(supabase as any,userEscolaId,user.id);
    const authz = await authorizeCurriculumOperation(supabase as any, userEscolaId, user.id, "read");
    const installStatusRead=!authz.allowed&&authority?.membershipRole==="diretor_pedagogico"&&
      userEscolaId===escolaId&&await canUsePedagogicalCourseInstallScope(supabase as any,authority,userEscolaId);
    await observeCurriculumStatusGuard(supabase, user.id, userEscolaId, authz.allowed || installStatusRead);
    if (!authz.allowed&&!installStatusRead) return NextResponse.json({ ok: false, error: "Sem permissão para esta operação curricular." }, { status: 403 });
    if(authority?.membershipRole==="diretor_pedagogico"){
      const db=supabase as any;
      const {data:years,error:yearError}=await db.from("anos_letivos").select("id,ano").eq("escola_id",userEscolaId).eq("ativo",true).is("arquivado_em",null).limit(2);
      if(yearError)return NextResponse.json({ok:false,error:"Não foi possível consultar o ano lectivo."},{status:503});
      if(years?.length!==1)return NextResponse.json({ok:false,error:"Ano lectivo activo não confirmado."},{status:409});
      const year=years[0];
      // No service-role reads and no new grants. Scan exact school/year and
      // retain latest version per course/class across all bounded pages.
      try{
        const curriculos=await readLatestCurriculumStatusPages(year.id,async(after,limit)=>{
          let q=db.from("curso_curriculos").select("id,curso_id,classe_id,status,version,ano_letivo_id").eq("escola_id",userEscolaId).eq("ano_letivo_id",year.id).order("id",{ascending:true}).limit(limit);
          if(after)q=q.gt("id",after);
          const {data,error}=await q;
          if(error||!data)throw new Error("CURRICULUM_STATUS_UNAVAILABLE");
          return data;
        });
        return NextResponse.json({ok:true,ano_letivo:year,curriculos},{headers:{"Cache-Control":"no-store"}});
      }catch{return NextResponse.json({ok:false,error:"Não foi possível carregar todos os estados curriculares."},{status:503});}
    }

    let anoLetivoQuery = (supabase as any)
      .from('anos_letivos')
      .select('id, ano')
      .eq('escola_id', userEscolaId)
      .eq('ativo', true)

    anoLetivoQuery = applyKf2ListInvariants(anoLetivoQuery, { defaultLimit: 1, order: [{ column: 'created_at', ascending: false }] })

    const { data: anoLetivo } = await anoLetivoQuery.maybeSingle();

    if (!anoLetivo) {
      return NextResponse.json({ ok: false, error: "Ano letivo ativo não encontrado" }, { status: 400 });
    }

    let curriculosQuery = (supabase as any)
      .from('curso_curriculos')
      .select('id, curso_id, classe_id, status, version, ano_letivo_id')
      .eq('escola_id', userEscolaId)
      .eq('ano_letivo_id', anoLetivo.id)

    curriculosQuery = applyKf2ListInvariants(curriculosQuery, {
      defaultLimit: 50,
      order: [{ column: 'version', ascending: false }],
    })

    const { data: curriculos, error } = await curriculosQuery;

    if (error) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    }

    const byCursoClasse = new Map<string, any>();
    (curriculos ?? []).forEach((row: any) => {
      const key = `${row.curso_id}:${row.classe_id ?? 'none'}`;
      if (!byCursoClasse.has(key)) {
        byCursoClasse.set(key, row);
      }
    });

    return NextResponse.json({
      ok: true,
      ano_letivo: anoLetivo,
      curriculos: Array.from(byCursoClasse.values()),
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Erro inesperado";
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
