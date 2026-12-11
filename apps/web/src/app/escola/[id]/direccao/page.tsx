import DirectorAcademicDashboard from "@/components/institutional-access/DirectorAcademicDashboard";
import Link from "next/link";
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
import Sidebar from "@/components/layout/klasse/Sidebar";
import SignOutButton from "@/components/auth/SignOutButton";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveEscolaParam } from "@/lib/tenant/resolveEscolaParam";
import { readInstitutionalAuthority } from "@/lib/institutional-access/authority.server";
import { directorNavigation, isDirectorRole } from "@/lib/institutional-access/director-routes";

export const dynamic = "force-dynamic";

export default async function DirectorPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<GradeOverviewSearch & OfficialPautaSearch & { area?: string | string[]; turma?: string | string[]; q?: string | string[] }> }) {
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
  if (process.env.KLASSE_IDENTITY_ADMIN_READ === "true") {
    const rpc = db as unknown as {rpc(name:string,args:Record<string,unknown>):PromiseLike<{data:unknown;error:unknown}>};
    const {data,error} = await rpc.rpc("klasse_identity_admin_portals",{p_school:escolaId});
    if (!error && Array.isArray(data)) {
      for(const portal of ["operacoes","admin"] as const) {
        if(data.includes(portal))items.push({href:`/escola/${escolaId}/${portal}/gestao-acessos`,label:portal==="operacoes"?"Gestão de acessos":"Acessos académicos",icon:"ShieldCheck"});
      }
    }
  }
  const allowed = process.env.NEXT_PUBLIC_KLASSE_CURRICULUM_SELF_SERVICE === "true" && authority.capabilities.includes("curriculum.manage")
    ? await (db as any).rpc("curriculo_self_service_allowed_v1",{p_escola_id:escolaId}) : null;
  const canManage = allowed?.data === true && !allowed.error;
  const exactPedagogical=authority.membershipRole==="diretor_pedagogico";
  if (canManage) items.push({href:exactPedagogical?`${items[0].href}?area=curriculo`:`${items[0].href}#curriculo`,label:"Currículos",icon:"BookOpen"});
  const query=await searchParams;
  const canReview=authority.membershipRole==="diretor_pedagogico"&&authority.capabilities.includes("exams.review")&&authority.capabilities.includes("exams.approve");
  const showExams=query.area==="provas";
  if(showExams&&!canReview)notFound();
  if(canReview)items.push({href:`${items[0].href}?area=provas`,label:"Central de provas",icon:"ClipboardCheck"});
  const canReadGrades=authority.membershipRole==="diretor_pedagogico"&&authority.capabilities.includes("grades.read");
  const canReopen=canReadGrades&&authority.capabilities.includes("grades.reopen");
  const showGrades=query.area==="notas";
  const showReopening=query.area==="reaberturas";
  if((showGrades&&!canReadGrades)||(showReopening&&!canReopen)|| (showGrades&&query.pauta==="oficial"))notFound();
  if(canReadGrades)items.push({href:`/escola/${escolaId}/admin/notas`,label:"Notas",icon:"ClipboardCheck"});
  if(canReopen)items.push({href:`${items[0].href}?area=reaberturas`,label:"Reaberturas",icon:"ClipboardCheck"});
  const canAssign=authority.membershipRole==="diretor_pedagogico"&&authority.capabilities.includes("teachers.assign");
  const canReadTimetables=canAssign&&authority.capabilities.includes("schedules.read");
  const showTimetables=query.area==="horarios";
  if(showTimetables&&!canReadTimetables)notFound();
  const showAssignments=query.area==="docencia"||showTimetables;
  const showDashboard=exactPedagogical&&query.area===undefined;
  if(exactPedagogical&&query.area==="curriculo"&&!canManage)notFound();
  if(exactPedagogical&&query.area!==undefined&&!["curriculo","provas","notas","reaberturas","docencia","horarios"].includes(typeof query.area==="string"?query.area:""))notFound();
  if(showAssignments&&!canAssign)notFound();
  if(canAssign)items.push({href:`${items[0].href}?area=docencia`,label:"Turmas e docência",icon:"UserCheck"});
  // Same canonical active-year order as the assignment writer. RLS scopes
  // turmas by tenant and polo; no personnel or finance data is selected.
  const assignmentYear=showAssignments ? await db.from("anos_letivos").select("id,ano").eq("escola_id",escolaId).eq("ativo",true).is("arquivado_em",null).order("data_inicio",{ascending:false,nullsFirst:false}).order("ano",{ascending:false}).order("id").limit(1).maybeSingle():null;
  const assignmentClasses=assignmentYear?.data ? await (()=>{
    let rows=db.from("turmas").select("id,nome,sala,capacidade_maxima,updated_at").eq("escola_id",escolaId).eq("session_id",assignmentYear.data.id).eq("ano_letivo_id",assignmentYear.data.id).eq("status_validacao","ativo").eq("status_fecho","ABERTO").order("nome").order("id").limit(201);
    if(typeof query.turma==="string"&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(query.turma))rows=rows.eq("id",query.turma);
    else if(typeof query.q==="string"&&query.q.trim())rows=rows.ilike("nome",gradeNamePattern(query.q.trim().slice(0,80)));
    return rows;
  })():null;
  if(canReadTimetables)items.push({href:`${items[0].href}?area=horarios`,label:"Horários",icon:"CalendarClock"});
  const selectedClass=typeof query.turma==="string"&&assignmentClasses?.data?.some(t=>t.id===query.turma)?query.turma:null;
  const versions=canReadTimetables&&selectedClass ? await db.from("horario_versoes").select("id,status",{count:"exact"}).eq("escola_id",escolaId).eq("turma_id",selectedClass).in("status",["draft","publicada"]).order("id").limit(201):null;
  const timetableState=versions&&!versions.error&&versions.data&&versions.count===versions.data.length?timetablePublicationState(versions.data):null;
  const published=versions?.data?.filter(v=>v.status==="publicada")??[];
  const lessons=canReadTimetables&&selectedClass&&published.length===1 ? await db.from("quadro_horarios").select("id",{count:"exact",head:true}).eq("escola_id",escolaId).eq("turma_id",selectedClass).eq("versao_id",published[0].id):null;
  const lessonCount=lessons&&!lessons.error&&typeof lessons.count==="number"?lessons.count:null;
  const canManageClasses=showAssignments&&canAssign&&authority.capabilities.includes("classes.create")&&authority.capabilities.includes("classes.edit");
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
  const data = canManage && !showDashboard && !showExams && !showGrades && !showReopening && !showAssignments ? await Promise.all([
    db.from("anos_letivos").select("id,ano").eq("escola_id",escolaId).eq("ativo",true).order("ano",{ascending:false}),
    (() => {
      let query=db.from("disciplinas_catalogo").select("id,nome").eq("escola_id",escolaId).order("nome").order("id").limit(51);
      if(search) query=query.ilike("nome",`%${search}%`);
      return query;
    })(),
  ]) : null;
  const title = authority.membershipRole === "diretor" ? "Direcção da escola" : "Pedagógico";

  const activeHref=showGrades?`/escola/${escolaId}/admin/notas`:typeof query.area==="string"?items[0].href+"?area="+query.area:items[0].href;
  return <div className="min-h-screen bg-background md:flex">
    <div className="hidden md:block"><Sidebar items={items} portalTitle={title} activeHref={exactPedagogical?activeHref:undefined}/></div>
    <main className="min-w-0 flex-1">
      <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3 md:px-6">
        <h1 className="text-lg font-semibold text-klasse-green">{title}</h1>
        <SignOutButton/>
      </header>
      <nav aria-label="Navegação académica" className="flex flex-wrap gap-2 border-b border-border px-4 py-3 md:hidden">{items.map(item=><Link key={item.href} href={item.href} aria-current={activeHref===item.href?"page":undefined} className={`rounded-xl border px-3 py-2 text-sm ${activeHref===item.href?"border-klasse-gold text-klasse-green font-medium":"border-border"}`}>{item.label}</Link>)}</nav>
      <div className="mx-auto max-w-6xl p-4 md:p-6 space-y-4">
        {showDashboard ? <DirectorAcademicDashboard db={db} schoolId={escolaId} authority={authority} canManage={canManage}/> : showAssignments ? (assignmentYear?.data && !assignmentYear.error && assignmentClasses && !assignmentClasses.error && typeof assignmentYear.data.ano==="number" ? <DirectorTeacherAssignmentWorkspace schoolId={escolaId} yearId={assignmentYear.data.id} year={assignmentYear.data.ano} classes={(assignmentClasses.data??[]).slice(0,200).map(t=>({id:t.id,nome:t.nome??"Turma"}))} selected={typeof query.turma==="string"?query.turma:""} timetable={canReadTimetables&&selectedClass?{state:published.length>1?null:timetableState,lessonCount}:undefined} area={showTimetables?"horarios":"docencia"} canEditTimetable={canReadTimetables&&authority.capabilities.includes("schedules.manage")} truncated={(assignmentClasses.data?.length??0)>200} classManagement={canManageClasses?{choices:classChoices,polos:classPolos,selected:classMetadata}:undefined}/> : <p role="alert" className="text-sm text-muted-foreground">Ano lectivo ou turmas indisponíveis.</p>) : showGrades ? ((query.turma_id!==undefined||query.avaliacao_id!==undefined||query.trimestre!==undefined)
          ? <ActivityPautaPreview escolaParam={escolaId} search={query} portalBase="admin"/>
          : <GradeOverview escolaParam={escolaId} search={query} portalBase="admin"/>)
          : showReopening ? <NotasReaberturaPanel escolaId={escolaId} userId={authority.userId}/>
          : showExams ? <ProvasPortalPage escolaParam={escolaId} portal="admin"/> : canManage && data && !data.some(r=>r.error) ? <DirectorCurriculumWorkspace schoolId={escolaId}
          years={(data[0].data??[]).flatMap(y=>typeof y.ano==="number"?[{id:y.id,ano:y.ano}]:[])}
          subjects={(data[1].data??[]).slice(0,50).flatMap(d=>d.nome?[{id:d.id,nome:d.nome}]:[])}
          search={search} pedagogical={exactPedagogical} truncated={(data[1].data?.length??0)>50}/>
        : <section className="rounded-xl border border-border bg-card p-5">
          <h2 className="font-semibold text-klasse-green">Académico</h2>
          <p className="mt-1 text-sm text-muted-foreground">{canManage ? "Não foi possível carregar o currículo. Actualize a página." : "As funcionalidades disponíveis para o seu perfil aparecem neste espaço."}</p>
        </section>}
      </div>
    </main>
  </div>;
}
