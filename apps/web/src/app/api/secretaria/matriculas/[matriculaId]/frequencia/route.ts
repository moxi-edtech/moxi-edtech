import { loadAlunoDossierData, DossierReadError } from "@/lib/aluno/load-dossier-data";
import { NextResponse } from "next/server";
import { authorizeMatriculasManage, authorizePedagogicalOperation } from "@/lib/escola/disciplinas";
import { z } from "zod";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(req: Request, ctx: { params: Promise<{ matriculaId: string }> }) {
  const supabase = await supabaseServerTyped<any>();
  const { data: auth } = await supabase.auth.getUser();
  const user = auth?.user;
  if (!user) {
    return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });
  }

  const escolaId = await resolveEscolaIdForUser(supabase as any, user.id);
  if (!escolaId) {
    return NextResponse.json({ ok: false, error: "Escola não identificada" }, { status: 403 });
  }

  const operation = await authorizePedagogicalOperation(supabase, escolaId, user.id, "attendance.read", []);
  const authz = operation.pedagogical ? operation : await authorizeMatriculasManage(supabase, escolaId, user.id);
  if (!authz.allowed) {
    return NextResponse.json({ ok: false, error: authz.reason || "Sem permissão" }, { status: 403 });
  }

  const { matriculaId } = await ctx.params;
  const query = new URL(req.url).searchParams;
  const period = query.get("periodo_letivo_id");
  const page = z.coerce.number().int().min(1).max(10000).safeParse(query.get("page") ?? 1);
  const limit = z.coerce.number().int().min(1).max(50).safeParse(query.get("limit") ?? 50);
  if (!z.string().uuid().safeParse(matriculaId).success || (period && !z.string().uuid().safeParse(period).success) || !page.success || !limit.success) {
    return NextResponse.json({ ok: false, error: "Selecção inválida" }, { status: 400 });
  }
  // Scope the parent before evidence; the database enforces turma/year/polo too.
  let parent:{data:{id:string;turma_id:string;session_id:string}|null;error:unknown};
  if(operation.pedagogical){
    const studentId=query.get("aluno_id"),requestedSchool=query.get("escola_id");
    if(!studentId||!z.string().uuid().safeParse(studentId).success||requestedSchool!==escolaId)
      return NextResponse.json({ok:false,error:"Selecção académica inválida."},{status:400});
    try{
      const dossier=await loadAlunoDossierData({supabase,escolaId,alunoId:studentId,pedagogical:true});
      const enrollment=dossier&&"academicEnrollments" in dossier?dossier.academicEnrollments?.find(m=>m.id===matriculaId):null;
      if(!enrollment)return NextResponse.json({ok:false,error:"Matrícula não encontrada."},{status:404});
      const year=await supabase.from("anos_letivos").select("id").eq("escola_id",escolaId).eq("ano",enrollment.year).maybeSingle();
      if(year.error||!year.data)return NextResponse.json({ok:false,error:"Ano lectivo indisponível."},{status:503});
      parent={data:{id:matriculaId,turma_id:enrollment.turmaId,session_id:year.data.id},error:null};
    }catch(error){
      return NextResponse.json({ok:false,error:"Consulta académica indisponível."},{status:error instanceof DossierReadError?error.status:503});
    }
  }else{
    parent=await supabase.from("matriculas").select("id,turma_id,session_id")
      .eq("escola_id", escolaId).eq("id", matriculaId).maybeSingle();
  }
  if (parent.error) return NextResponse.json({ ok: false, error: "Não foi possível consultar a matrícula." }, { status: 400 });
  if (!parent.data) return NextResponse.json({ ok: false, error: "Matrícula não encontrada." }, { status: 404 });
  if (period) {
    const scope = await supabase.from("periodos_letivos").select("id").eq("escola_id", escolaId)
      .eq("ano_letivo_id", parent.data.session_id).eq("id", period).maybeSingle();
    if (scope.error || !scope.data) return NextResponse.json({ ok: false, error: "Período não disponível nesta matrícula." }, { status: 404 });
  }
  let evidence = supabase.from("frequencias").select("id,data,status,periodo_letivo_id,aula_id")
    .eq("escola_id", escolaId).eq("matricula_id", matriculaId);
  let summary = supabase.from("frequencia_status_periodo")
    .select("id,periodo_letivo_id,aulas_previstas,presencas,faltas,atrasos,percentual_presenca,frequencia_min_percent,abaixo_minimo,updated_at")
    .eq("escola_id", escolaId).eq("matricula_id", matriculaId).eq("turma_id", parent.data.turma_id);
  if (period) { evidence = evidence.eq("periodo_letivo_id", period); summary = summary.eq("periodo_letivo_id", period); }
  const offset = (page.data - 1) * limit.data;
  const [entries, totals] = await Promise.all([
    evidence.order("data", { ascending: false }).order("id").range(offset, offset + limit.data - 1),
    summary.order("periodo_letivo_id").order("id").limit(50),
  ]);
  if (entries.error || totals.error) return NextResponse.json({ ok: false, error: "Não foi possível consultar a frequência." }, { status: 400 });
  return NextResponse.json({ ok: true, items: entries.data ?? [], resumos: totals.data ?? [],
    page: { limit: limit.data, offset, nextOffset: entries.data?.length === limit.data ? offset + limit.data : null } },
    { headers: { "Cache-Control": "private, no-store" } });
}
