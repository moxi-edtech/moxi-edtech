import DirectorAcademicDashboard from "@/components/institutional-access/DirectorAcademicDashboard";
import { timetablePublicationState } from "@/lib/horarios/timetable-publication-state";
import type {ClassChoice,ClassMetadata} from "@/components/institutional-access/DirectorClassManagement";
import DirectorTeacherAssignmentWorkspace from "@/components/institutional-access/DirectorTeacherAssignmentWorkspace";
import GradeOverview from "@/components/academico/GradeOverview";
import ActivityPautaPreview from "@/components/academico/ActivityPautaPreview";
import NotasReaberturaPanel from "@/components/layout/operacoes/NotasReaberturaPanel";
import { gradeNamePattern } from "@/lib/academico/grade-overview";
import type { GradeOverviewSearch } from "@/lib/academico/grade-overview";
import type { OfficialPautaSearch } from "@/lib/academico/official-trimester-pauta";
import { notFound } from "next/navigation";
import ProvasPortalPage from "@/components/provas/ProvasPortalPage";
import DirectorCurriculumWorkspace from "@/components/institutional-access/DirectorCurriculumWorkspace";
import AppShell from "@/components/layout/klasse/AppShell";
import AlunoPerfilPage from "@/components/aluno/AlunoPerfilPage";
import { readPedagogicalBackendContract } from "@/lib/institutional-access/backend-contract.server";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveEscolaParam } from "@/lib/tenant/resolveEscolaParam";
import { readInstitutionalAuthority } from "@/lib/institutional-access/authority.server";
import { directorNavigation, isDirectorRole, canAccessDirectorArea } from "@/lib/institutional-access/director-routes";

export const dynamic = "force-dynamic";

export default async function DirectorPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<GradeOverviewSearch & OfficialPautaSearch & { area?: string | string[]; turma?: string | string[]; q?: string | string[]; aluno?: string | string[] }> }) {
  // Portal preview is independent from staff creation; both remain closed
  // until the effective academic policies are homologated.
  if (process.env.KLASSE_INSTITUTIONAL_PORTAL !== "true") notFound();
  const { id } = await params;
  const db = await supabaseServer();
  const { escolaId } = await resolveEscolaParam(db, id);
  if (!escolaId) notFound();
  const authority = await readInstitutionalAuthority(db, escolaId);
  if (!authority || !isDirectorRole(authority.membershipRole)) notFound();
  const items = directorNavigation(authority, escolaId, authority.userId);
  if (!items.length) notFound();
  const allowed = process.env.NEXT_PUBLIC_KLASSE_CURRICULUM_SELF_SERVICE === "true" && authority.capabilities.includes("curriculum.manage")
    ? await (db as any).rpc("curriculo_self_service_allowed_v1",{p_escola_id:escolaId}) : null;
  const canManage = allowed?.data === true && !allowed.error;
  const exactPedagogical=authority.membershipRole==="diretor_pedagogico";
  if (canManage) items.push({href:exactPedagogical?`${items[0].href}?area=curriculo`:`${items[0].href}#curriculo`,label:"Currículos",icon:"BookOpen",section:"Académico"});
  const query=await searchParams;
  const academicSearch=exactPedagogical&&authority.capabilities.includes("students.read")&&(await readPedagogicalBackendContract(db,escolaId,authority.userId).catch(()=>null))?.students===true;
  const showStudent=query.area==="alunos";
  const studentId=typeof query.aluno==="string"&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(query.aluno)?query.aluno:null;
  if(showStudent&&(!academicSearch||!studentId))notFound();
  if(exactPedagogical && !canAccessDirectorArea(authority,query.area))notFound();
  const canReview=authority.membershipRole==="diretor_pedagogico"&&authority.capabilities.includes("exams.review")&&authority.capabilities.includes("exams.approve");
  const showExams=query.area==="provas";
  if(showExams&&!canReview)notFound();
  if(canReview)items.push({href:`${items[0].href}?area=provas`,label:"Central de provas",icon:"ClipboardCheck",section:"Académico"});
  const canReadGrades=authority.membershipRole==="diretor_pedagogico"&&authority.capabilities.includes("grades.read");
  const canReopen=canReadGrades&&authority.capabilities.includes("grades.reopen");
  const showGrades=query.area==="notas";
  const showReopening=query.area==="reaberturas";
  if((showGrades&&!canReadGrades)||(showReopening&&!canReopen)|| (showGrades&&query.pauta==="oficial"))notFound();
  if(canReadGrades)items.push({href:`/escola/${escolaId}/admin/notas`,label:"Gestão de notas",icon:"ClipboardCheck",section:"Académico"});
  if(canReopen)items.push({href:`${items[0].href}?area=reaberturas`,label:"Reaberturas",icon:"ClipboardCheck",section:"Acompanhamento"});
  const canAssign=authority.membershipRole==="diretor_pedagogico"&&authority.capabilities.includes("teachers.assign");
  const canReadTimetables=canAssign&&authority.capabilities.includes("schedules.read");
  const showTimetables=query.area==="horarios";
  if(showTimetables&&!canReadTimetables)notFound();
  const showClasses=query.area==="turmas";
  const showTeachers=query.area==="professores";
  const showAssignments=query.area==="docencia"||showClasses||showTeachers||showTimetables;
  const showDashboard=exactPedagogical&&(query.area===undefined||query.area==="dashboard");
  if(exactPedagogical&&query.area==="curriculo"&&!canManage)notFound();
  if(showAssignments&&!canAssign)notFound();
  if(canAssign){
    items.push({href:`${items[0].href}?area=turmas`,label:"Turmas",icon:"UsersRound",section:"Gestão escolar"});
    items.push({href:`${items[0].href}?area=professores`,label:"Professores",icon:"UserCheck",section:"Gestão escolar"});
  }
  // Same canonical active-year order as the assignment writer. RLS scopes
  // turmas by tenant and polo; no personnel or finance data is selected.
  const assignmentYear=showAssignments ? await db.from("anos_letivos").select("id,ano").eq("escola_id",escolaId).eq("ativo",true).is("arquivado_em",null).order("data_inicio",{ascending:false,nullsFirst:false}).order("ano",{ascending:false}).order("id").limit(1).maybeSingle():null;
  const assignmentClasses=assignmentYear?.data ? await (()=>{
    let rows=db.from("turmas").select("id,nome,sala,capacidade_maxima,updated_at").eq("escola_id",escolaId).eq("session_id",assignmentYear.data.id).eq("ano_letivo_id",assignmentYear.data.id).eq("status_validacao","ativo").eq("status_fecho","ABERTO").order("nome").order("id").limit(201);
    if(typeof query.turma==="string"&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(query.turma))rows=rows.eq("id",query.turma);
    else if(typeof query.q==="string"&&query.q.trim())rows=rows.ilike("nome",gradeNamePattern(query.q.trim().slice(0,80)));
    return rows;
  })():null;
  if(canReadTimetables)items.push({href:`${items[0].href}?area=horarios`,label:"Horários",icon:"CalendarClock",section:"Académico"});
  const selectedClass=typeof query.turma==="string"&&assignmentClasses?.data?.some(t=>t.id===query.turma)?query.turma:null;
  const versions=canReadTimetables&&selectedClass ? await db.from("horario_versoes").select("id,status",{count:"exact"}).eq("escola_id",escolaId).eq("turma_id",selectedClass).in("status",["draft","publicada"]).order("id").limit(201):null;
  const timetableState=versions&&!versions.error&&versions.data&&versions.count===versions.data.length?timetablePublicationState(versions.data):null;
  const published=versions?.data?.filter(v=>v.status==="publicada")??[];
  const lessons=canReadTimetables&&selectedClass&&published.length===1 ? await db.from("quadro_horarios").select("id",{count:"exact",head:true}).eq("escola_id",escolaId).eq("turma_id",selectedClass).eq("versao_id",published[0].id):null;
  const lessonCount=lessons&&!lessons.error&&typeof lessons.count==="number"?lessons.count:null;
  const canManageClasses=(showClasses||query.area==="docencia")&&canAssign&&authority.capabilities.includes("classes.create")&&authority.capabilities.includes("classes.edit");
  const classData=canManageClasses&&assignmentYear?.data ? await Promise.all([
    db.from("curso_curriculos").select("classe_id,curso_id",{count:"exact"}).eq("escola_id",escolaId).eq("ano_letivo_id",assignmentYear.data.id).eq("status","published").limit(500),
    db.from("classes").select("id,nome,curso_id,ano_letivo_id",{count:"exact"}).eq("escola_id",escolaId).limit(500),
    db.from("cursos").select("id,nome",{count:"exact"}).eq("escola_id",escolaId).limit(500),
    (db as any).from("escola_user_polos").select("polo_id,escola_polos!inner(id,nome,ativo)",{count:"exact"}).eq("escola_id",escolaId).eq("user_id",authority.userId).eq("escola_polos.ativo",true).limit(100),
  ]):null;
  const classChoices:ClassChoice[]=classData&&classData.every(r=>!r.error&&r.count===r.data?.length)?(()=>{
    const publishedClasses=new Set((classData[0].data??[]).map((x:{classe_id:string|null;curso_id:string|null})=>x.curso_id+":"+x.classe_id));
    const courseNames=new Map<string,string>((classData[2].data??[]).map((x:{id:string;nome:string|null})=>[x.id,x.nome??"Curso"]));
    return (classData[1].data??[]).flatMap((c:{id:string;nome:string|null;curso_id:string|null;ano_letivo_id:string|null})=>c.curso_id&&courseNames.has(c.curso_id)&&publishedClasses.has(c.curso_id+":"+c.id)&&(!c.ano_letivo_id||c.ano_letivo_id===assignmentYear?.data?.id)?[{id:c.id,nome:c.nome??"Classe",courseId:c.curso_id,courseName:courseNames.get(c.curso_id)!}]:[]);
  })():[];
  const classPolos:{id:string;nome:string}[]=classData&&!classData[3].error&&classData[3].count===classData[3].data?.length?(classData[3].data??[]).flatMap((x:any)=>x.escola_polos?.ativo===true&&typeof x.escola_polos.nome==="string"?[{id:x.polo_id,nome:x.escola_polos.nome}]:[]):[];
  const metadataRow=assignmentClasses?.data?.find(t=>t.id===selectedClass);
  const classMetadata:ClassMetadata|null=metadataRow?{id:metadataRow.id,nome:metadataRow.nome??"Turma",sala:metadataRow.sala??null,capacity:metadataRow.capacidade_maxima??null,updatedAt:metadataRow.updated_at??null}:null;
  const searchValue = query.disciplina;
  const search = typeof searchValue === "string" ? searchValue.trim().slice(0,80) : "";
  // Only read curriculum data after the same database guard used by the API.
  const data = canManage && !showDashboard && !showExams && !showGrades && !showReopening && !showAssignments && !showStudent ? await Promise.all([
    db.from("anos_letivos").select("id,ano").eq("escola_id",escolaId).eq("ativo",true).order("ano",{ascending:false}),
    (() => {
      let query=db.from("disciplinas_catalogo").select("id,nome").eq("escola_id",escolaId).order("nome").order("id").limit(51);
      if(search) query=query.ilike("nome",`%${search}%`);
      return query;
    })(),
  ]) : null;
  const school = await db.from("escolas").select("nome").eq("id",escolaId).maybeSingle();
  const title = authority.membershipRole === "diretor" ? "Direcção da escola" : "Direcção Pedagógica";

  const activeHref=showDashboard?items[0].href:showGrades?`/escola/${escolaId}/admin/notas`:typeof query.area==="string"?items[0].href+"?area="+(query.area==="docencia"?"professores":query.area):items[0].href;
  const orderedItems = [...items].sort((a,b) => {
    const sections = ["", "Gestão escolar", "Académico", "Acompanhamento"];
    return sections.indexOf(a.section ?? "") - sections.indexOf(b.section ?? "");
  });
  return <AppShell key={authority.userId + ":" + escolaId} directorPresentation={{items:orderedItems,activeHref,title,schoolId:escolaId,userId:authority.userId,schoolName:school.error?null:school.data?.nome??null,approvals:exactPedagogical&&(canReopen||canReview),academicSearch}}>
    <div className="min-w-0 space-y-4">
        {showStudent&&studentId ? <AlunoPerfilPage key={studentId} escolaId={escolaId} alunoId={studentId} role="admin" embedded/> : showDashboard ? <DirectorAcademicDashboard db={db} schoolId={escolaId} authority={authority} canManage={canManage} schoolName={school.error?null:school.data?.nome??null}/> : showAssignments ? (assignmentYear?.data && !assignmentYear.error && assignmentClasses && !assignmentClasses.error && typeof assignmentYear.data.ano==="number" ? <DirectorTeacherAssignmentWorkspace schoolId={escolaId} yearId={assignmentYear.data.id} year={assignmentYear.data.ano} classes={(assignmentClasses.data??[]).slice(0,200).map(t=>({id:t.id,nome:t.nome??"Turma"}))} selected={typeof query.turma==="string"?query.turma:""} timetable={canReadTimetables&&selectedClass?{state:published.length>1?null:timetableState,lessonCount}:undefined} area={showTimetables?"horarios":showClasses?"turmas":showTeachers?"professores":"docencia"} canEditTimetable={canReadTimetables&&authority.capabilities.includes("schedules.manage")} truncated={(assignmentClasses.data?.length??0)>200} classManagement={canManageClasses?{choices:classChoices,polos:classPolos,selected:classMetadata}:undefined}/> : <p role="alert" className="text-sm text-muted-foreground">Ano lectivo ou turmas indisponíveis.</p>) : showGrades ? ((query.turma_id!==undefined||query.avaliacao_id!==undefined||query.trimestre!==undefined)
          ? <ActivityPautaPreview escolaParam={escolaId} search={query} portalBase="admin"/>
          : <GradeOverview escolaParam={escolaId} search={query} portalBase="admin"/>)
          : showReopening ? <NotasReaberturaPanel escolaId={escolaId} userId={authority.userId}/>
          : showExams ? <ProvasPortalPage escolaParam={escolaId} portal="admin"/> : canManage && data && !data.some(r=>r.error) ? <DirectorCurriculumWorkspace schoolId={escolaId}
          years={(data[0].data??[]).flatMap(y=>typeof y.ano==="number"?[{id:y.id,ano:y.ano}]:[])}
          subjects={(data[1].data??[]).slice(0,50).flatMap(d=>d.nome?[{id:d.id,nome:d.nome}]:[])}
          search={search} pedagogical={exactPedagogical} truncated={(data[1].data?.length??0)>50}/>
        : <section className="rounded-xl border border-border bg-card p-5">
          <h2 className="font-semibold text-klasse-green">Académico</h2>
          <p className="mt-1 text-sm text-muted-foreground">{canManage ? "Não foi possível carregar o currículo. Actualize a página." : "Currículo indisponível."}</p>
        </section>}
    </div>
  </AppShell>;
}
