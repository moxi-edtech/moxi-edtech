import { academicTurmaDirectoryState, academicTurmaTurns } from "@/lib/ui/academic-turma-directory";
import { readTransitionYears } from "@/lib/institutional-access/academic-transition.server";
import TransitionReview from "@/components/institutional-access/TransitionReview";
import { canUsePedagogicalCourseInstallScope } from "@/lib/institutional-access/course-install-release.server";
import { canRegisterPedagogicalTeacher } from "@/lib/institutional-access/teacher-registration-release.server";
import { canUsePedagogicalClassDefinitions } from "@/lib/institutional-access/class-definition-release.server";
import ClassesListClient from "@/components/secretaria/ClassesListClient";
import ClasseDetailClient from "@/components/secretaria/ClasseDetailClient";
import Link from "next/link";
import AcademicArchiveHub from "@/components/academico/AcademicArchiveHub";
import { canUsePedagogicalArchive } from "@/lib/institutional-access/archive-release.server";
import FluxosConfiguracaoPage from "@/app/escola/[id]/(portal)/admin/configuracoes/fluxos/AcademicFlowSettingsWorkspace";
import { canUsePedagogicalAcademicFlows } from "@/lib/institutional-access/academic-flow-release.server";
import CalendarSettingsPage from "@/app/escola/[id]/(portal)/admin/configuracoes/calendario/page";
import { canUsePedagogicalCalendarSettings } from "@/lib/institutional-access/calendar-settings-release.server";
import type { DirectorArea } from "@/lib/institutional-access/director-routes";
import NextYearClassPlan from "@/components/escola-admin/NextYearClassPlan";
import OperacoesAcademicasPage from "@/app/secretaria/(portal-secretaria)/operacoes-academicas/page";
import OccupancyPage from "@/app/secretaria/(portal-secretaria)/turmas/ocupacao/page";
import CurriculumConfigurationWorkspace from "@/components/escola/settings/CurriculumConfigurationWorkspace";
import PlanosAulaReviewPanel from "@/components/layout/operacoes/PlanosAulaReviewPanel";
import AcademicClosingReadinessWorkspace from "@/components/academico/AcademicClosingReadinessWorkspace";
import AcademicClosingChecksWorkspace from "@/components/academico/AcademicClosingChecksWorkspace";
import AcademicClosingWorkspace from "@/components/academico/AcademicClosingWorkspace";
import MapaAproveitamentoClient from "@/app/secretaria/(portal-secretaria)/relatorios/mapa-aproveitamento/ui";
import DocumentosOficiaisBatchClient from "@/components/secretaria/DocumentosOficiaisBatchClient";
import AssessmentModelSteps from "@/components/escola/settings/AssessmentModelSteps";
import AvaliacaoUnificadaClient from "@/app/escola/[id]/(portal)/admin/configuracoes/avaliacao/AvaliacaoUnificadaClient";
import CalendarioAvaliacoesClient from "@/components/academico/CalendarioAvaliacoesClient";
import AlunosListClient from "@/components/escola-admin/AlunosListClient";
import { academicAlunoListState, academicAlunoListHref } from "@/lib/aluno/academic-list-navigation";
import SchoolCalendarAgenda from "@/components/academico/SchoolCalendarAgenda";
import DirectorAcademicDashboard from "@/components/institutional-access/DirectorAcademicDashboard";
import { timetablePublicationState } from "@/lib/horarios/timetable-publication-state";
import type {ClassChoice,ClassMetadata} from "@/components/institutional-access/DirectorClassManagement";
import TeacherDirectoryPage from "@/app/escola/[id]/(portal)/professores/page";
import { TeacherDirectoryScope } from "@/components/professores/TeacherDirectoryScope";
import { readPedagogicalTeacherProfile } from "@/lib/professores/pedagogical-profile.server";
import DirectorTeacherAssignmentWorkspace from "@/components/institutional-access/DirectorTeacherAssignmentWorkspace";
import GradeOverview from "@/components/academico/GradeOverview";
import GradeEntryWorkspace from "@/components/academico/GradeEntryWorkspace";
import ActivityPautaPreview from "@/components/academico/ActivityPautaPreview";
import NotasReaberturaPanel from "@/components/layout/operacoes/NotasReaberturaPanel";
import { gradeNamePattern } from "@/lib/academico/grade-overview";
import type { GradeOverviewSearch } from "@/lib/academico/grade-overview";
import type { OfficialPautaSearch } from "@/lib/academico/official-trimester-pauta";
import { notFound } from "next/navigation";
import ProvasPortalPage from "@/components/provas/ProvasPortalPage";
import DirectorCurriculumWorkspace from "@/components/institutional-access/DirectorCurriculumWorkspace";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";
import AppShell from "@/components/layout/klasse/AppShell";
import { BalcaoWorkspace } from "@/components/secretaria/BalcaoWorkspace";
import { readPedagogicalBackendContract } from "@/lib/institutional-access/backend-contract.server";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveEscolaParam } from "@/lib/tenant/resolveEscolaParam";
import { readInstitutionalAuthority } from "@/lib/institutional-access/authority.server";
import { readFiscalSchoolPortal } from "@/lib/fiscal/school-portal.server";
import { fiscalDirectorHref } from "@/lib/fiscal/school-portal";
import { FiscalSchoolWorkspace } from "@/components/fiscal/FiscalSchoolWorkspace";
import { directorNavigation, isDirectorRole, canAccessDirectorArea, pedagogicalNavigation, pedagogicalActiveHref, pedagogicalSettingsLinks } from "@/lib/institutional-access/director-routes";
import SettingsHub from "@/components/escola/settings/SettingsHub";

export const dynamic = "force-dynamic";

export default async function DirectorPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<GradeOverviewSearch & OfficialPautaSearch & { area?: string | string[]; classe?: string | string[]; periodo?: string; tipo?: string; turma?: string | string[]; q?: string | string[]; turma_page?: string | string[]; curriculo_year?: string | string[]; curriculo_page?: string | string[]; aluno?: string | string[]; order_by?: string | string[]; classe_id?: string | string[]; curso_id?: string | string[]; turno?: string | string[]; status_matricula?: string | string[]; status?: string | string[]; ano_letivo_id?: string | string[] }> }) {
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
  const fiscalSelected = (await searchParams).area === "fiscal";
  const fiscalAccess = authority.membershipRole === "diretor" ? await readFiscalSchoolPortal(escolaId, fiscalSelected, db) : null;
  const fiscalAllowed = fiscalAccess?.role === "diretor" && fiscalAccess.userId === authority.userId && fiscalAccess.schoolId === escolaId;
  if (fiscalAllowed) items.push({ href: fiscalDirectorHref(escolaId), label: "Fiscal", icon: "FileText", section: "Financeiro" });
  if (fiscalSelected) {
    if (!fiscalAccess || !fiscalAllowed) notFound();
    const school = await db.from("escolas").select("nome").eq("id", escolaId).maybeSingle();
    return <AppShell key={authority.userId + ":" + escolaId} directorPresentation={{ items, activeHref: fiscalDirectorHref(escolaId), title: "Direcção da escola", schoolId: escolaId, userId: authority.userId, schoolName: school.error ? null : school.data?.nome ?? null, approvals: false }}>
      <div className={PORTAL_PAGE_INSET}><FiscalSchoolWorkspace data={fiscalAccess} /></div>
    </AppShell>;
  }
  if (process.env.KLASSE_IDENTITY_ADMIN_READ === "true") {
    const rpc = db as unknown as {rpc(name:string,args:Record<string,unknown>):PromiseLike<{data:unknown;error:unknown}>};
    const {data,error} = await rpc.rpc("klasse_identity_admin_portals",{p_school:escolaId});
    if (!error && Array.isArray(data)) {
      for(const portal of ["operacoes","admin"] as const) {
        if(data.includes(portal))items.push({href:`/escola/${escolaId}/${portal}/gestao-acessos`,label:portal==="operacoes"?"Gestão de acessos":"Acessos académicos",icon:"ShieldCheck"});
      }
    }
  }
  const exactPedagogical=authority.membershipRole==="diretor_pedagogico";
  const [allowed,courseInstallAllowed,calendarSettingsAllowed,flowsAllowed,archiveAllowed,school,contract]=await Promise.all([
    process.env.NEXT_PUBLIC_KLASSE_CURRICULUM_SELF_SERVICE === "true" && authority.capabilities.includes("curriculum.manage")
      ? (db as any).rpc("curriculo_self_service_allowed_v1",{p_escola_id:escolaId}) : Promise.resolve(null),
    canUsePedagogicalCourseInstallScope(db,authority,escolaId),
    canUsePedagogicalCalendarSettings(db,authority,escolaId),
    canUsePedagogicalAcademicFlows(db,authority,escolaId),
    canUsePedagogicalArchive(db,authority,escolaId),
    db.from("escolas").select("nome").eq("id",escolaId).maybeSingle(),
    // Backend contract is independent of the probes: same round-trip batch,
    // one less sequential wait on every pedagogical navigation.
    exactPedagogical && (authority.capabilities.includes("students.read") || authority.capabilities.includes("documents.academic.read"))
      ? readPedagogicalBackendContract(db,escolaId,authority.userId).catch(()=>null) : Promise.resolve(null),
  ]);
  const canManage = allowed?.data === true && !allowed.error;
  const canOpenCurriculum=canManage||courseInstallAllowed;
  const availableAreas=new Set<DirectorArea>(calendarSettingsAllowed?["configuracao-calendario"]:[]);
  if(flowsAllowed)availableAreas.add("fluxos");
  if(courseInstallAllowed)availableAreas.add("oferta");
  if(archiveAllowed)availableAreas.add("arquivo");
  if (canManage && !exactPedagogical) items.push({href:`${items[0].href}#curriculo`,label:"Currículos",icon:"BookOpen",section:"Académico"});
  const query=await searchParams;
  const academicSearch=exactPedagogical&&authority.capabilities.includes("students.read")&&contract?.students===true;
  const reviewAllowed=academicSearch&&canAccessDirectorArea(authority,"historicos");
  const annualAllowed=canAccessDirectorArea(authority,"virada");
  const years=reviewAllowed||annualAllowed ? await readTransitionYears(db,escolaId,reviewAllowed) : null;
  if(annualAllowed && years?.expired)availableAreas.add("virada");
  if(contract?.privacy && contract.documentJobsYear && canAccessDirectorArea(authority,"documentos")){
    availableAreas.add("declaracoes");
    availableAreas.add("exportacoes");
  }
  if(reviewAllowed && years?.previous){
    availableAreas.add("historicos");
    availableAreas.add("pos-virada");
    if(process.env.KLASSE_PEDAGOGICAL_FINALISTS_READ_ENABLED==="true")availableAreas.add("finalistas");
  }
  const reviewArea=query.area==="historicos"||query.area==="finalistas"||query.area==="pos-virada"?query.area:null;
  if((reviewArea || query.area==="virada" || query.area==="declaracoes" || query.area==="exportacoes") &&
     !availableAreas.has(query.area as DirectorArea))notFound();
  const showStudent=query.area==="alunos";
  const classDetailId=typeof query.classe==="string"&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(query.classe)?query.classe:null;
  if(query.area==="classes"&&query.classe!==undefined&&!classDetailId)notFound();
  const studentId=typeof query.aluno==="string"&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(query.aluno)?query.aluno:null;
  if(showStudent&&query.aluno!==undefined&&!studentId)notFound();
  const studentState=academicAlunoListState(query);
  if(!canAccessDirectorArea(authority,query.area))notFound();
  if(query.area==="configuracao-calendario"&&!calendarSettingsAllowed)notFound();
  const fluxosIndisponivel=query.area==="fluxos"&&!flowsAllowed;
  if(query.area==="oferta"&&!courseInstallAllowed)notFound();
  if(query.area==="classes"&&!exactPedagogical)notFound();
  if(query.area==="arquivo"&&!archiveAllowed)notFound();
  const canReview=authority.membershipRole==="diretor_pedagogico"&&authority.capabilities.includes("exams.review")&&authority.capabilities.includes("exams.approve");
  const showExams=query.area==="provas";
  if(showExams&&!canReview)notFound();
  const canReadGrades=authority.membershipRole==="diretor_pedagogico"&&authority.capabilities.includes("grades.read");
  const canReopen=canReadGrades&&authority.capabilities.includes("grades.reopen");
  const showGrades=query.area==="notas";
  const showReopening=query.area==="reaberturas";
  if((showGrades&&!canReadGrades)||(showReopening&&!canReopen)|| (showGrades&&query.pauta==="oficial"))notFound();
  const canAssign=isDirectorRole(authority.membershipRole)&&authority.capabilities.includes("teachers.assign");
  const canReadTimetables=canAssign&&authority.capabilities.includes("schedules.read");
  const showTimetables=query.area==="horarios";
  if(showTimetables&&!canReadTimetables)notFound();
  const showClasses=query.area==="turmas";
  const classDirectory=academicTurmaDirectoryState({q:query.q,curso_id:query.curso_id,classe_id:query.classe_id,turno:query.turno});
  const classStatus=showClasses&&query.status==="pendente"?"pendente":"ativo";
  const showTeachers=query.area==="professores";
  const [teacherRegistrationAllowed,teacherProfileRelease]=showTeachers?await Promise.all([
    canRegisterPedagogicalTeacher(db,authority,escolaId),
    readPedagogicalTeacherProfile(db,escolaId).catch(()=>null),
  ]):[false,null];
  const showAttendance=query.area==="frequencia";
  const showAssignments=query.area==="docencia"||showClasses||showTeachers||showTimetables||showAttendance;
  const showCalendar=query.area==="calendario";
  if(showCalendar&&(!exactPedagogical||!canAccessDirectorArea(authority,"calendario")))notFound();
  const showDashboard=exactPedagogical&&(query.area===undefined||query.area==="dashboard");
  if(exactPedagogical&&query.area==="curriculo"&&!canOpenCurriculum)notFound();
  // Both institutional directors use the same academic directory; the
  // live authority and resource scope remain mandatory for both.
  if(showClasses&&!canAccessDirectorArea(authority,"turmas"))notFound();
  if(showAssignments&&!showClasses&&!canAssign)notFound();
  // Same canonical active-year order as the assignment writer. RLS scopes
  // turmas by tenant and polo; no personnel or finance data is selected.
  const assignmentYear=showAssignments ? await db.from("anos_letivos").select("id,ano").eq("escola_id",escolaId).eq("ativo",true).is("arquivado_em",null).order("data_inicio",{ascending:false,nullsFirst:false}).order("ano",{ascending:false}).order("id").limit(1).maybeSingle():null;
  const [classYear,classRow] = classDetailId
    ? await Promise.all([
        query.area==="classes"
          ? db.from("anos_letivos").select("id").eq("escola_id",escolaId)
              .eq("ativo",true).is("arquivado_em",null).limit(2).maybeSingle()
          : Promise.resolve(null),
        db.from("classes").select("id").eq("escola_id",escolaId).eq("id",classDetailId).maybeSingle(),
      ])
    : [null,null];
  // Detalhe de classe: mesma tela do Director Geral. A classe tem de
  // pertencer a esta escola; sem currículo publicado o detalhe abre na
  // mesma (a API revalida classes.read + curriculum.read no servidor).
  if(classDetailId && (!classRow?.data || classRow.error))notFound();
  const publishedClass = classDetailId && classYear?.data && !classYear.error
    ? await db.from("curso_curriculos").select("id,curso_id,ano_letivo_id")
        .eq("escola_id",escolaId).eq("classe_id",classDetailId)
        .eq("ano_letivo_id",classYear.data.id).eq("status","published").maybeSingle()
    : null;
  const rosterPage=typeof query.turma_page==="string"&&/^\d{1,3}$/.test(query.turma_page)?Math.min(500,Math.max(1,Number(query.turma_page))):1;
  const rosterPaged=showClasses||showTimetables;
  const rosterSize=rosterPaged?20:200;
  const requestedClass=typeof query.turma==="string"&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(query.turma);
  const activeAssignmentYearId=assignmentYear?.data?.id;
  const assignmentClasses=activeAssignmentYearId ? await (async()=>{
    const scopedClasses=()=>db.from("turmas").select("id,nome,sala,capacidade_maxima,updated_at,turno,turma_codigo,curso_id,classe_id").eq("escola_id",escolaId).eq("session_id",activeAssignmentYearId).eq("ano_letivo_id",activeAssignmentYearId).eq("status_validacao",classStatus).eq("status_fecho","ABERTO").order("nome").order("id");
    // The Atribuir dropdown remains the only turma selector. Read every
    // session-scoped page so removing search cannot hide classes after row 200.
    if(showTeachers){
      const first=await scopedClasses().range(0,rosterSize-1);
      if(first.error||first.data.length<rosterSize)return first;
      const classes=[...first.data];
      for(let offset=rosterSize;;offset+=rosterSize){
        const next=await scopedClasses().range(offset,offset+rosterSize-1);
        if(next.error)return next;
        classes.push(...next.data);
        if(next.data.length<rosterSize)return {...first,data:classes};
      }
    }
    let rows=scopedClasses();
    if(typeof query.turma==="string"&&requestedClass)rows=rows.eq("id",query.turma);
    else if(showClasses){
      if(classDirectory.search){
        const pattern=gradeNamePattern(classDirectory.search);
        rows=rows.or(`nome.ilike.${pattern},turma_codigo.ilike.${pattern},sala.ilike.${pattern}`);
      }
      if(classDirectory.course!=="todos")rows=rows.eq("curso_id",classDirectory.course);
      if(classDirectory.grade!=="todos")rows=rows.eq("classe_id",classDirectory.grade);
      if(classDirectory.turno!=="todos")rows=rows.eq("turno",academicTurmaTurns[classDirectory.turno]);
    } else if(typeof query.q==="string"&&query.q.trim())rows=rows.ilike("nome",gradeNamePattern(query.q.trim().slice(0,80)));
    const offset=rosterPaged&&!requestedClass?(rosterPage-1)*rosterSize:0;
    return rows.range(offset,offset+rosterSize);
  })():null;
  const classDirectoryCatalog=showClasses&&activeAssignmentYearId?await Promise.all([
    db.from("cursos").select("id,nome",{count:"exact"}).eq("escola_id",escolaId).order("nome").order("id").limit(500),
    db.from("classes").select("id,nome,curso_id",{count:"exact"}).eq("escola_id",escolaId).or(`ano_letivo_id.is.null,ano_letivo_id.eq.${activeAssignmentYearId}`).order("nome").order("id").limit(500),
  ]):null;
  const classDirectoryCatalogOk=classDirectoryCatalog?.every(result=>!result.error&&result.count===result.data?.length);
  const selectedClass=requestedClass&&typeof query.turma==="string"&&assignmentClasses?.data?.some(t=>t.id===query.turma)?query.turma:null;
  const rosterRows=showTeachers?(assignmentClasses?.data??[]):(assignmentClasses?.data??[]).slice(0,rosterSize);
  const rosterNames=rosterRows.length&&rosterPaged?await Promise.all([
    db.from("classes").select("id,nome").eq("escola_id",escolaId).in("id",[...new Set(rosterRows.flatMap(t=>t.classe_id?[t.classe_id]:[]))]),
    db.from("cursos").select("id,nome").eq("escola_id",escolaId).in("id",[...new Set(rosterRows.flatMap(t=>t.curso_id?[t.curso_id]:[]))]),
  ]):null;
  const rosterVersions=showTimetables&&!selectedClass&&rosterRows.length?await db.from("horario_versoes").select("id,status,turma_id",{count:"exact"}).eq("escola_id",escolaId).in("turma_id",rosterRows.map(t=>t.id)).in("status",["draft","publicada"]).order("id").limit(500):null;
  const rosterStatus=(id:string)=>{
    if(!rosterVersions||rosterVersions.error||rosterVersions.count!==rosterVersions.data?.length)return undefined;
    const rows=rosterVersions.data.filter(v=>v.turma_id===id);
    return rows.filter(v=>v.status==="publicada").length>1?undefined:timetablePublicationState(rows);
  };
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
  const curriculumPolos=query.area==="curriculo"&&exactPedagogical&&canManage?await (db as any).from("escola_user_polos").select("polo_id,escola_polos!inner(id,nome,ativo)").eq("escola_id",escolaId).eq("user_id",authority.userId).eq("escola_polos.ativo",true).order("polo_id").limit(50):null;
  const metadataRow=assignmentClasses?.data?.find(t=>t.id===selectedClass);
  const classMetadata:ClassMetadata|null=metadataRow?{id:metadataRow.id,nome:metadataRow.nome??"Turma",sala:metadataRow.sala??null,capacity:metadataRow.capacidade_maxima??null,updatedAt:metadataRow.updated_at??null}:null;
  const searchValue = query.disciplina;
  const search = typeof searchValue === "string" ? searchValue.trim().slice(0,80) : "";
  // Only read curriculum data after the same database guard used by the API.
  const data = canManage && !exactPedagogical && !showDashboard && !showExams && !showGrades && !showReopening && !showAssignments && !showStudent && !showCalendar ? await Promise.all([
    db.from("anos_letivos").select("id,ano").eq("escola_id",escolaId).eq("ativo",true).order("ano",{ascending:false}),
    (() => {
      let query=db.from("disciplinas_catalogo").select("id,nome").eq("escola_id",escolaId).order("nome").order("id").limit(51);
      if(search) query=query.ilike("nome",`%${search}%`);
      return query;
    })(),
  ]) : null;
  const curriculumYear=data&&!data[0].error?(data[0].data??[]).find(y=>y.id===query.curriculo_year)??data[0].data?.[0]:undefined;
  const curriculumPage=typeof query.curriculo_page==="string"&&/^\d{1,3}$/.test(query.curriculo_page)?Math.min(500,Math.max(1,Number(query.curriculo_page))):1;
  const curriculumRows=curriculumYear?await db.from("curso_curriculos").select("id,curso_id,classe_id,status,version").eq("escola_id",escolaId).eq("ano_letivo_id",curriculumYear.id).in("status",["published","draft"]).not("classe_id","is",null).order("curso_id").order("classe_id").order("version",{ascending:false}).order("id").range((curriculumPage-1)*20,curriculumPage*20):null;
  const curriculumSlice=(curriculumRows?.data??[]).slice(0,20);
  const curriculumNames=curriculumSlice.length?await Promise.all([
    db.from("cursos").select("id,nome").eq("escola_id",escolaId).in("id",[...new Set(curriculumSlice.map(c=>c.curso_id))]),
    db.from("classes").select("id,nome,curso_id").eq("escola_id",escolaId).in("id",[...new Set(curriculumSlice.flatMap(c=>c.classe_id?[c.classe_id]:[]))]),
  ]):null;
  const curriculumRoster=curriculumRows&&!curriculumRows.error&&(!curriculumNames||curriculumNames.every(x=>!x.error))?curriculumSlice.flatMap(c=>{
    const course=curriculumNames?.[0].data?.find(x=>x.id===c.curso_id);
    const grade=curriculumNames?.[1].data?.find(x=>x.id===c.classe_id&&x.curso_id===c.curso_id);
    return course&&grade?[{id:c.id,course:course.nome,grade:grade.nome,status:c.status,version:c.version}]:[];
  }):null;
  // Compose existing academic readers only after verified capability + backend contract.
  const studentYears=showStudent&&academicSearch&&!studentId ? await db.from("anos_letivos")
    .select("id,ano,ativo").eq("escola_id",escolaId).order("ano",{ascending:false}).order("id").limit(50):null;
  const studentYearId=studentState.yearId||studentYears?.data?.find(y=>y.ativo)?.id;
  const studentTurmas=studentYearId&&showStudent&&academicSearch&&!studentId ? await db.from("turmas")
    .select("id,nome,turma_codigo,ano_letivo,classe_id,turno,classes(nome)")
    .eq("escola_id",escolaId).eq("session_id",studentYearId).eq("ano_letivo_id",studentYearId)
    .order("nome").order("id").limit(51):null;
  const title = authority.membershipRole === "diretor" ? "Direcção da escola" : "Direcção Pedagógica";

  const activeHref=exactPedagogical||showClasses||showTimetables?pedagogicalActiveHref(escolaId,query.area):items[0].href;
  const orderedItems=exactPedagogical?pedagogicalNavigation(authority,escolaId,authority.userId,canOpenCurriculum,availableAreas):items;
  const settingsLinks=exactPedagogical&&query.area==="configuracoes"?pedagogicalSettingsLinks(authority,escolaId,authority.userId,canOpenCurriculum,availableAreas):{};
  if(query.area==="configuracoes"&&!Object.keys(settingsLinks).length)notFound();
  const assignmentWorkspace=showAssignments ? (assignmentYear?.data && !assignmentYear.error && assignmentClasses && !assignmentClasses.error && typeof assignmentYear.data.ano==="number" ? <DirectorTeacherAssignmentWorkspace classOrganization={!exactPedagogical&&authority.membershipRole==="diretor"&&authority.capabilities.includes("classes.edit")} classStudentScope={exactPedagogical?{userId:authority.userId,available:academicSearch}:undefined} schoolId={escolaId} yearId={assignmentYear.data.id} year={assignmentYear.data.ano} classes={rosterRows.map(t=>({id:t.id,nome:t.nome??"Turma",sala:t.sala??null,capacity:t.capacidade_maxima??null,updatedAt:t.updated_at??null,courseId:t.curso_id,gradeId:t.classe_id,turno:t.turno,turma_codigo:t.turma_codigo,classe:rosterNames?.[0].data?.find(c=>c.id===t.classe_id)??null,curso:rosterNames?.[1].data?.find(c=>c.id===t.curso_id)??null,horario_status:showTimetables?rosterStatus(t.id):undefined}))} classStatus={classStatus} classDirectory={showClasses?{
    state:classDirectory,
    courses:classDirectoryCatalogOk?(classDirectoryCatalog?.[0].data??[]).map(row=>({...row,nome:row.nome??"Curso"})):[],
    grades:classDirectoryCatalogOk?(classDirectoryCatalog?.[1].data??[]).map(row=>({...row,nome:row.nome??"Classe"})):[],
    catalogError:!classDirectoryCatalogOk,
  }:undefined} rosterPage={rosterPage} rosterHasMore={(assignmentClasses.data?.length??0)>rosterSize&&rosterPage<500} selected={selectedClass??""} teacherQuery={typeof query.q==="string"?query.q:""} teacherPage={typeof query.page==="string"?query.page:""} classQuery={!showTeachers&&typeof query.q==="string"?query.q:""} timetable={canReadTimetables&&selectedClass?{state:published.length>1?null:timetableState,lessonCount}:undefined} area={showAttendance?"frequencia":showTimetables?"horarios":showClasses?"turmas":showTeachers?"professores":"docencia"} canReadTimetables={canReadTimetables} canManageCurriculum={canManage} canCloseAttendance={authority.capabilities.includes("academic.close")} assignmentPermissions={{assign:authority.capabilities.includes("teachers.assign"),replace:authority.capabilities.includes("teachers.replace"),remove:authority.capabilities.includes("teachers.remove"),regime:authority.capabilities.includes("teachers.regime.manage"),syncTimetable:authority.capabilities.includes("schedules.sync_assignments")}} canEditTimetable={canReadTimetables&&authority.capabilities.includes("schedules.manage")} truncated={!showTeachers&&!rosterPaged&&(assignmentClasses.data?.length??0)>rosterSize} classManagement={canManageClasses?{choices:classChoices,polos:classPolos,selected:classMetadata,canCreate:canManage}:undefined}/> : <p role="alert" className="text-sm text-muted-foreground">Ano lectivo ou turmas indisponíveis.</p>) : null;
  return <AppShell key={authority.userId + ":" + escolaId} directorPresentation={{items:orderedItems,activeHref,title,schoolId:escolaId,userId:authority.userId,schoolName:school.error?null:school.data?.nome??null,approvals:exactPedagogical&&(canReopen||canReview||authority.capabilities.includes("lessons.review")),approvalKinds:[...(canReopen?["reabertura" as const]:[]),...(canReview?["provas" as const]:[]),...(authority.capabilities.includes("lessons.review")?["planos" as const]:[])],academicSearch}}>
    <div className={PORTAL_PAGE_INSET}>
        {reviewArea && years?.previous ? <TransitionReview db={db} school={escolaId} previous={years.previous} current={years.current.id} area={reviewArea} page={query.page} finalists={availableAreas.has("finalistas")}/>
        :query.area==="virada"?<AcademicClosingWorkspace key={escolaId+":annual"} schoolId={escolaId} embedded academicOnly annualOnly/>
        :query.area==="declaracoes"||query.area==="exportacoes"?<DocumentosOficiaisBatchClient key={escolaId+":"+query.area} schoolId={escolaId} embedded academicOnly declarationsOnly={query.area==="declaracoes"} downloadsOnly={query.area==="exportacoes"} canIssue={query.area==="declaracoes"&&authority.capabilities.includes("documents.academic.issue")}/>
        :query.area==="arquivo"?<AcademicArchiveHub key={authority.userId+":"+escolaId} schoolId={escolaId} academicOnly/>:query.area==="configuracao-calendario"?<CalendarSettingsPage key={authority.userId+":"+escolaId} params={Promise.resolve({id:escolaId})} academicOnly/>:query.area==="preparar-turmas"?<NextYearClassPlan key={escolaId} escolaParam={escolaId}/>:query.area==="visao-academica"?<OperacoesAcademicasPage params={Promise.resolve({id:escolaId})} searchParams={Promise.resolve({periodo:query.periodo,tipo:query.tipo,status:typeof query.status==="string"?query.status:undefined})}/>:query.area==="ocupacao"?<OccupancyPage/>
        :query.area==="planos"?<section className="space-y-4"><h1 className="text-xl font-semibold">Planos de aula</h1><PlanosAulaReviewPanel escolaId={escolaId} userId={authority.userId}/></section>
        :fluxosIndisponivel?<section role="status" className="space-y-3 rounded-xl border border-border bg-card p-5">
          <h1 className="text-lg font-semibold text-foreground">Fluxos académicos</h1>
          <p className="text-sm text-muted-foreground">Regras de matrícula indisponíveis nesta escola.</p>
        </section>:query.area==="fluxos"?<FluxosConfiguracaoPage key={authority.userId+":"+escolaId} schoolId={escolaId} academicLinks={{}}/>
        :query.area==="fechos-cockpit"?<AcademicClosingReadinessWorkspace schoolId={escolaId} academicOnly embedded/>
        :query.area==="fechos-sanidade"?<AcademicClosingChecksWorkspace schoolId={escolaId} academicOnly embedded/>
        :query.area==="fechos"?<AcademicClosingWorkspace schoolId={escolaId} embedded academicOnly/>
        :query.area==="relatorios"?<MapaAproveitamentoClient escolaId={escolaId} embedded/>
        :query.area==="documentos"?<DocumentosOficiaisBatchClient schoolId={escolaId} embedded academicOnly canIssue={authority.capabilities.includes("documents.academic.issue")} canWriteGrades={authority.capabilities.includes("grades.read")&&authority.capabilities.includes("grades.write")} pedagogicalGradeEntry={exactPedagogical}/>
        :query.area==="configuracoes"?<SettingsHub escolaId={escolaId} moduleLinks={settingsLinks}/>
        :query.area==="lancamento-notas"&&exactPedagogical?<GradeEntryWorkspace key={authority.userId+":"+escolaId} schoolId={escolaId}/>:query.area==="lancamento-notas"&&authority.capabilities.includes("grades.write")?<GradeEntryWorkspace key={authority.userId+":"+escolaId} contextoPortal="direcao-geral"/>
        :query.area==="avaliacao"?<div className="space-y-4"><AvaliacaoUnificadaClient escolaId={escolaId} escolaParam={escolaId} contextual startEditing={false}/><AssessmentModelSteps /></div>
        :query.area==="calendario-avaliacoes"?<CalendarioAvaliacoesClient escolaId={escolaId} embedded readOnly={!authority.capabilities.includes("calendar.manage")}/>
        :query.area==="oferta"?<CurriculumConfigurationWorkspace key={escolaId+":oferta"} schoolId={escolaId} academicOnly installationOnly canInstallCourses={courseInstallAllowed} canManageClasses={false}/>
        :query.area==="classes"?classDetailId?<div className="space-y-3">
          <Link className="inline-flex min-h-11 items-center text-sm font-semibold text-klasse-green underline" href={pedagogicalActiveHref(escolaId,"classes")}>Voltar às classes</Link>
          {publishedClass?.data?.curso_id && !publishedClass.error && classYear?.data
            ? <ClasseDetailClient key={escolaId+":"+classDetailId+":"+publishedClass.data.id} classeId={classDetailId} published={{school:escolaId,course:publishedClass.data.curso_id,year:classYear.data.id,curriculum:publishedClass.data.id}}/>
            : <ClasseDetailClient key={escolaId+":"+classDetailId} classeId={classDetailId}/>}
        </div>:<ClassesListClient operations editHref={canManage&&canUsePedagogicalClassDefinitions(authority)?pedagogicalActiveHref(escolaId,"curriculo"):undefined}/>
        :query.area==="curriculo"&&exactPedagogical?<CurriculumConfigurationWorkspace key={escolaId+":"+(canManage?"manage":"install")} schoolId={escolaId} polos={curriculumPolos?.error?[]:(curriculumPolos?.data??[]).flatMap((x:any)=>x.escola_polos?.ativo===true?[{id:x.polo_id,nome:x.escola_polos.nome}]:[])} academicOnly canInstallCourses={courseInstallAllowed} installationOnly={!canManage} canEditClassDefinitions={canUsePedagogicalClassDefinitions(authority)} canManageClasses={authority.capabilities.includes("classes.create")&&authority.capabilities.includes("classes.edit")}/>
        :showStudent ? !academicSearch ? <section role="status" className="space-y-3 rounded-xl border border-border bg-card p-5">
          <h1 className="text-lg font-semibold text-foreground">Alunos</h1>
          <p className="text-sm text-muted-foreground">A consulta académica de alunos está temporariamente indisponível.</p>
          <Link href={academicAlunoListHref(escolaId,studentState)} className="inline-flex min-h-11 items-center font-semibold text-klasse-green underline">Tentar novamente</Link>
        </section> : studentId ? <div className="space-y-4"><Link href={academicAlunoListHref(escolaId,studentState)} className="inline-flex min-h-11 items-center text-sm font-semibold text-klasse-green underline">Voltar aos alunos</Link><BalcaoWorkspace key={studentId} open academicOnly variant="page" userScope={authority.userId} escolaId={escolaId} aluno={{id:studentId,label:"Aluno"}} academicYearId={studentState.yearId||undefined}/></div>
        : <AlunosListClient key={authority.userId+":"+escolaId+":"+JSON.stringify(studentState)} escolaId={escolaId} academicOnly embedded academicUserScope={authority.userId} academicState={studentState}
          academicYears={(studentYears?.data??[]).flatMap(y=>typeof y.ano==="number"?[{id:y.id,ano:y.ano}]:[])}
          academicFilterError={Boolean(studentYears?.error||studentTurmas?.error||(studentTurmas?.data?.length??0)>50)}
          initialTurmas={(studentTurmas?.error?[]:studentTurmas?.data??[]).slice(0,50).map(t=>({
            id:t.id,nome:t.nome??"Turma",turma_codigo:t.turma_codigo,ano_letivo:t.ano_letivo,
            classe_id:t.classe_id,turno:t.turno,classe_nome:(Array.isArray(t.classes)?t.classes[0]:t.classes)?.nome??null,
          }))}/> : showDashboard ? <DirectorAcademicDashboard db={db} schoolId={escolaId} authority={authority} canManage={canManage} canReadStudents={academicSearch} schoolName={school.error?null:school.data?.nome??null}/> : showTeachers ? <TeacherDirectoryScope value={{canRegister:teacherRegistrationAllowed,canEdit:teacherProfileRelease?.status==="OK",canManageWorkload:authority.capabilities.includes("teachers.workload.manage"),initialAssignment:Boolean(selectedClass),assignment:assignmentWorkspace}}><TeacherDirectoryPage /></TeacherDirectoryScope> : showAssignments ? assignmentWorkspace : showGrades ? ((query.turma_id!==undefined||query.avaliacao_id!==undefined||query.trimestre!==undefined)
          ? <ActivityPautaPreview escolaParam={escolaId} search={query} portalBase="admin"/>
          : <GradeOverview escolaParam={escolaId} search={query} portalBase="admin"/>)
          : showCalendar ? <SchoolCalendarAgenda key={authority.userId+":"+escolaId} schoolId={escolaId} readOnly={!authority.capabilities.includes("calendar.manage")} embedded/>
          : showReopening ? <NotasReaberturaPanel escolaId={escolaId} userId={authority.userId}/>
          : showExams ? <ProvasPortalPage escolaParam={escolaId} portal="admin"/> : canManage && data && !data.some(r=>r.error) ? <DirectorCurriculumWorkspace schoolId={escolaId}
          years={(data[0].data??[]).flatMap(y=>typeof y.ano==="number"?[{id:y.id,ano:y.ano}]:[])}
          subjects={(data[1].data??[]).slice(0,50).flatMap(d=>d.nome?[{id:d.id,nome:d.nome}]:[])}
          search={search} selectedYear={curriculumYear?.id} roster={curriculumRoster} rosterPage={curriculumPage} rosterHasMore={(curriculumRows?.data?.length??0)>20&&curriculumPage<500} pedagogical={exactPedagogical} truncated={(data[1].data?.length??0)>50}/>
        : <section className="rounded-xl border border-border bg-card p-5">
          <h2 className="font-semibold text-klasse-green">Académico</h2>
          <p className="mt-1 text-sm text-muted-foreground">{canManage ? "Não foi possível carregar o currículo. Actualize a página." : "Currículo indisponível."}</p>
        </section>}
    </div>
  </AppShell>;
}
