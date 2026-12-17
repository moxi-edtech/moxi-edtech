import { NextResponse } from "next/server";
import { z } from "zod";

import { loadAcademicResults, AcademicResultsReadError, readAcademicResultsAccess, resolveStaffAcademicEnrollment } from "@/lib/aluno/academic-results.server";
import { readInstitutionalAuthority } from "@/lib/institutional-access/authority.server";
import { requireRoleInSchool } from "@/lib/authz";
import { K12_SECRETARIA_OPERACIONAL_ROLE_GROUP } from "@/lib/roles";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { DossierReadError, loadAlunoDossierData } from "@/lib/aluno/load-dossier-data";
import { canCorrigirNomeAluno } from "@/lib/aluno/nome-permissions";
import { canManageBolsa } from "@/lib/aluno/bolsa-permissions";
import { carregarCicloVidaAluno } from "@/lib/matriculas/load-student-lifecycle";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: alunoId } = await params;
  if (!z.string().uuid().safeParse(alunoId).success) {
    return NextResponse.json({ ok: false, error: "Aluno inválido." }, { status: 400 });
  }

  const supabase = await supabaseServer();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (!user || authError) {
    return NextResponse.json({ ok: false, error: "Sessão expirada." }, { status: 401 });
  }

  // The operator's school comes from their authenticated membership, not
  // from an arbitrary client query parameter.
  const requestedEscolaId = new URL(request.url).searchParams.get("escola_id");
  if (requestedEscolaId && !z.string().uuid().safeParse(requestedEscolaId).success) {
    return NextResponse.json({ ok: false, error: "Escola inválida." }, { status: 400 });
  }
  const escolaId = await resolveEscolaIdForUser(supabase, user.id, requestedEscolaId);
  if (!escolaId) {
    return NextResponse.json({ ok: false, error: "Escola não identificada." }, { status: 403 });
  }

  // Academic mode uses the installed private projection. Never fall back to the
  // operational dossier, student lifecycle, financial enrichment or raw student tables.
  const query = new URL(request.url).searchParams;
  // Staff use the exact same grade presentation, with their own live RLS reader.
  // A grade-only request cannot fall through to the operational/financial dossier.
  if(query.get("section")==="grades"&&query.get("context")!=="academic"){
    const reply=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store, max-age=0"}});
    if(requestedEscolaId!==escolaId||await readAcademicResultsAccess(supabase,escolaId,user.id)!=="staff")return reply({ok:false,error:"Acesso não autorizado."},403);
    const parsed=z.object({matricula:z.string().uuid(),page:z.coerce.number().int().min(1).max(1000),term:z.coerce.number().int().min(1).max(3).nullable(),year:z.coerce.number().int().min(1900).max(2200).nullable()}).safeParse({matricula:query.get("matricula_id"),page:query.get("page")??1,term:query.get("term"),year:query.get("ano")});
    if(!parsed.success)return reply({ok:false,error:"Selecção inválida."},400);
    try{
      const enrollment=await resolveStaffAcademicEnrollment(supabase,escolaId,alunoId,parsed.data.matricula,parsed.data.year);
      if(!enrollment)return reply({ok:false,error:"Matrícula não encontrada."},404);
      const results=await loadAcademicResults(supabase,{schoolId:escolaId,studentId:alunoId,enrollment,page:parsed.data.page,term:parsed.data.term,access:"staff"});
      return reply({ok:true,academicOnly:true,studentId:alunoId,schoolId:escolaId,...results});
    }catch(error){
      const status=error instanceof AcademicResultsReadError?error.status:503;
      return reply({ok:false,error:status===403?"Acesso não autorizado.":"Resultados académicos indisponíveis."},status);
    }
  }
  if (query.get("context") === "academic") {
    const reply = (body:unknown,status=200) => NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store, max-age=0"}});
    if (!requestedEscolaId || requestedEscolaId !== escolaId) return reply({ok:false,error:"Escola não autorizada."},403);
    const authority = await readInstitutionalAuthority(supabase,escolaId,user.id);
    if (process.env.KLASSE_INSTITUTIONAL_PORTAL !== "true" || authority?.membershipRole !== "diretor_pedagogico" || !authority.capabilities.includes("students.read")) {
      return reply({ok:false,error:"Acesso não autorizado."},403);
    }
    const yearId = query.get("ano_letivo_id");
    let selectedYear:number|null=null;
    if (yearId) {
      if (!z.string().uuid().safeParse(yearId).success) return reply({ok:false,error:"Ano lectivo inválido."},400);
      const {data:year,error} = await supabase.from("anos_letivos").select("ano").eq("escola_id",escolaId).eq("id",yearId).maybeSingle();
      if (error || !year || typeof year.ano !== "number") return reply({ok:false,error:"Ano lectivo indisponível."},404);
      selectedYear=year.ano;
    }
    if(!yearId&&query.has("ano")){
      const parsed=z.coerce.number().int().min(1900).max(2200).safeParse(query.get("ano"));
      if(!parsed.success)return reply({ok:false,error:"Ano lectivo inválido."},400);
      selectedYear=parsed.data;
    }
    try {
      const result=await loadAlunoDossierData({supabase,escolaId,alunoId,selectedYear,pedagogical:true});
      if(!result) return reply({ok:false,error:"Ficha académica não encontrada."},404);
      if(query.get("section")==="grades"){
        if(!authority.capabilities.includes("grades.read"))return reply({ok:false,error:"Acesso não autorizado."},403);
        const parsed=z.object({matricula:z.string().uuid(),page:z.coerce.number().int().min(1).max(1000),term:z.coerce.number().int().min(1).max(3).nullable()}).safeParse({
          matricula:query.get("matricula_id"),page:query.get("page")??1,term:query.get("term")});
        if(!parsed.success)return reply({ok:false,error:"Selecção inválida."},400);
        const enrollment="academicEnrollments" in result?result.academicEnrollments?.find(m=>m.id===parsed.data.matricula):null;
        if(!enrollment||(selectedYear!==null&&enrollment.year!==selectedYear))return reply({ok:false,error:"Matrícula não encontrada."},404);
        const results=await loadAcademicResults(supabase,{schoolId:escolaId,studentId:alunoId,enrollment,page:parsed.data.page,term:parsed.data.term,includeGradeEntryScope:authority.capabilities.includes("grades.write")});
        return reply({ok:true,academicOnly:true,studentId:alunoId,schoolId:escolaId,...results});
      }
      return reply({ok:true,academicOnly:true,aluno:result.aluno,canReadAttendance:authority.capabilities.includes("attendance.read"),canReadGrades:authority.capabilities.includes("grades.read")});
    } catch (error) {
      const status=error instanceof DossierReadError||error instanceof AcademicResultsReadError?error.status:503;
      return reply({ok:false,error:status===403?"Acesso não autorizado.":"Ficha académica temporariamente indisponível."},status);
    }
  }

  const authorization = await requireRoleInSchool({
    supabase,
    escolaId,
    roles: [...K12_SECRETARIA_OPERACIONAL_ROLE_GROUP, 'diretor', 'admin_secretaria', 'admin_secretario'],
  });
  if (authorization.error) return authorization.error;

  // Student must belong to this school or have an enrolled record here;
  // this also supports legitimate transfers without exposing other tenants.
  const { data: aluno, error: alunoError } = await supabase
    .from("alunos")
    .select("id")
    .eq("id", alunoId)
    .eq("escola_id", escolaId)
    .maybeSingle();
  if (alunoError) {
    return NextResponse.json({ ok: false, error: "Não foi possível validar o aluno." }, { status: 500 });
  }
  if (!aluno) {
    const { data: enrollment, error: enrollmentError } = await supabase
      .from("matriculas")
      .select("id")
      .eq("aluno_id", alunoId)
      .eq("escola_id", escolaId)
      .limit(1)
      .maybeSingle();
    if (enrollmentError) {
      return NextResponse.json({ ok: false, error: "Não foi possível validar a matrícula." }, { status: 500 });
    }
    if (!enrollment) {
      return NextResponse.json({ ok: false, error: "Aluno não encontrado nesta escola." }, { status: 404 });
    }
  }

  try {
    const result = await loadAlunoDossierData({ supabase, escolaId, alunoId });
    if (!result) {
      return NextResponse.json({ ok: false, error: "Ficha integral temporariamente indisponível." }, { status: 503, headers: { "Cache-Control": "private, no-store", "Retry-After": "30" } });
    }
    const { data: member, error: memberError } = await supabase
      .from("escola_users")
      .select("papel")
      .eq("escola_id", escolaId)
      .eq("user_id", user.id)
      .maybeSingle();
    const canEditNome = !memberError && Boolean(aluno) && canCorrigirNomeAluno(member?.papel);
    // O comando da bolsa só aparece quando o aluno é da escola do utilizador.
    // Sem vínculo verificado, não anunciar uma ação que a RPC vai rejeitar.
    const canManageBolsaForStudent = !memberError && Boolean(aluno)
      && result.aluno.perfil.escola_id === escolaId
      && canManageBolsa(member?.papel);
    const canReadGrades=await readAcademicResultsAccess(supabase,escolaId,user.id)==="staff";
    const cicloVida = await carregarCicloVidaAluno(supabase, escolaId, alunoId).catch(() => null);
    return NextResponse.json(
      { ok: true, ...result, canReadGrades, canEditNome, canManageBolsa: canManageBolsaForStudent, cicloVida, cicloVidaIndisponivel: cicloVida === null },
      { headers: { "Cache-Control": "private, no-store, max-age=0" } },
    );
  } catch (error) {
    const status = error instanceof DossierReadError ? error.status : 503;
    return NextResponse.json(
      { ok: false, error: status === 403 ? "Acesso não autorizado." : "Não foi possível carregar a ficha integral. Tente novamente." },
      { status, headers: { "Cache-Control": "private, no-store", ...(status === 503 ? { "Retry-After": "30" } : {}) } },
    );
  }
}
