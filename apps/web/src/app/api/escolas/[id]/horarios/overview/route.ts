import { hasPedagogicalCapability, readInstitutionalAuthority } from "@/lib/institutional-access/authority.server";
import { NextResponse } from "next/server";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { authorizeTimetableManage, authorizeTeacherManage, authorizePedagogicalManage } from "@/lib/escola/disciplinas";
import { timetablePublicationState } from "@/lib/horarios/timetable-publication-state";

export const dynamic = "force-dynamic";
export const revalidate = 0;

// Read only. Unlike the legacy turma selector, this endpoint returns the
// complete active-year roster and never creates a draft to calculate status.
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const supabase = await supabaseServerTyped<any>();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth?.user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });
  const { id } = await ctx.params;
  const escolaId = await resolveEscolaIdForUser(supabase, auth.user.id, id, id);
  const legacy=escolaId?await authorizeTimetableManage(supabase,escolaId,auth.user.id):null;
  if (!escolaId || (!legacy?.allowed && (escolaId!==id || !await hasPedagogicalCapability(supabase, escolaId, "schedules.read", auth.user.id))))
    return NextResponse.json({ ok: false, error: "Sem permissão" }, { status: 403 });
  const { data: year, error: yearError } = await supabase.from("anos_letivos")
    .select("id, ano, data_inicio, data_fim").eq("escola_id", escolaId).eq("ativo", true).maybeSingle();
  if (yearError || !year) return NextResponse.json({ ok: false, error: "Não foi possível identificar o ano lectivo activo." }, { status: 409 });
  const params=new URL(req.url).searchParams;
  const copyFor=params.get("copy_for");
  let copyScope:{curso_id:string;classe_id:string;turno:string}|null=null;
  if(copyFor!==null){
    if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(copyFor)||params.get("ano_letivo_id")!==year.id)return NextResponse.json({ok:false,error:"Turma ou ano lectivo inválido."},{status:400});
    if(!legacy?.allowed){
      if(!await hasPedagogicalCapability(supabase,escolaId,"schedules.manage",auth.user.id))return NextResponse.json({ok:false,error:"Sem permissão"},{status:403});
      const {data:scope,error:scopeError}=await supabase.rpc("pedagogical_timetable_editor_v1",{p_escola_id:escolaId,p_turma_id:copyFor,p_ano_letivo_id:year.id});
      if(scopeError||!scope)return NextResponse.json({ok:false,error:"Não foi possível confirmar a turma."},{status:scopeError?.code==="42501"?403:409});
    }
    const {data:target,error:targetError}=await supabase.from("turmas").select("curso_id,classe_id,turno").eq("escola_id",escolaId).eq("id",copyFor).eq("ano_letivo_id",year.id).eq("session_id",year.id).eq("status_validacao","ativo").eq("status_fecho","ABERTO").maybeSingle();
    if(targetError||!target?.curso_id||!target.classe_id||!target.turno)return NextResponse.json({ok:false,error:"Turma incompatível."},{status:409});
    copyScope={curso_id:target.curso_id,classe_id:target.classe_id,turno:target.turno};
  }
  let rosterQuery = supabase.from("turmas")
    .select("id, nome, turma_codigo, turma_code, turno, sala, classe_id, curso_id, ano_letivo_id, ano_letivo, session_id, updated_at, classe:classe_id(nome), curso:curso_id(nome)", { count: "exact" })
    .eq("escola_id", escolaId).eq("ano_letivo_id", year.id).eq("session_id",year.id).eq("ano_letivo",year.ano).eq("status_validacao", "ativo").eq("status_fecho","ABERTO")
    .order("nome").order("id").limit(1000);
  if(copyScope&&copyFor)rosterQuery=rosterQuery.eq("curso_id",copyScope.curso_id).eq("classe_id",copyScope.classe_id).eq("turno",copyScope.turno).neq("id",copyFor);
  const {data:turmas,count,error}=await rosterQuery;
  if (error || count !== (turmas || []).length)
    return NextResponse.json({ ok: false, error: "Não foi possível carregar todas as turmas." }, { status: 503 });
  const versionsByTurma = new Map<string, Array<{id: string; status: string}>>();
  const ids = (turmas || []).map((t: {id: string}) => t.id);
  for (let i = 0; i < ids.length; i += 50) {
    const { data: versions, count: versionCount, error: versionError } = await supabase.from("horario_versoes")
      .select("id, turma_id, status", { count: "exact" })
      .eq("escola_id", escolaId).in("turma_id", ids.slice(i,i+50))
      .in("status", ["draft","publicada"]).order("id").limit(1000);
    if (versionError || versionCount !== (versions || []).length)
      return NextResponse.json({ ok: false, error: "Não foi possível consultar todos os estados de publicação." }, { status: 503 });
    for (const version of versions || []) {
      const rows = versionsByTurma.get(version.turma_id) || [];
      rows.push(version);
      versionsByTurma.set(version.turma_id, rows);
    }
  }
  const items = (turmas || []).map((t: any) => ({
    ...t, turma_nome: t.nome,
    classe: Array.isArray(t.classe) ? t.classe[0] ?? null : t.classe,
    curso: Array.isArray(t.curso) ? t.curso[0] ?? null : t.curso,
    horario_status: timetablePublicationState(versionsByTurma.get(t.id) || []),
  }));
  const authority=await readInstitutionalAuthority(supabase,escolaId,auth.user.id);
  const exactDP=authority?.membershipRole==="diretor_pedagogico";
  const [teachers,loads]=exactDP?[null,null]:await Promise.all([authorizeTeacherManage(supabase,escolaId,auth.user.id),authorizePedagogicalManage(supabase,escolaId,auth.user.id)]);
  const assign=exactDP?authority.capabilities.includes("teachers.assign"):teachers?.allowed===true;
  const fillLoads=loads?.allowed===true;
  const replace=exactDP?authority.capabilities.includes("teachers.replace"):assign;
  const canEdit=exactDP?authority.capabilities.includes("schedules.manage"):legacy?.allowed===true;
  const canManageCurriculum=exactDP?authority.capabilities.includes("curriculum.manage"):legacy?.allowed===true;
  return NextResponse.json({ ok: true, permissions:{assign,fillLoads,replace,canEdit,canManageCurriculum,syncTimetable:exactDP&&authority.capabilities.includes("schedules.sync_assignments")}, items:copyFor?items.filter(t=>t.horario_status==="publicado"):items, year }, { headers: { "Cache-Control": "no-store" } });
}
