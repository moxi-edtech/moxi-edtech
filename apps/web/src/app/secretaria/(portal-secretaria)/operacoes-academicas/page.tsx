import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";
import AuditPageView from "@/components/audit/AuditPageView";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { DashboardHeader } from "@/components/layout/DashboardHeader";
import { CalendarCheck, FileText, GraduationCap, ClipboardCheck, History, ArrowRight, AlertTriangle, Clock } from "lucide-react";
import { buildPortalHref } from "@/lib/navigation";
import Link from "next/link";
import { connection } from "next/server";
import type { Database } from "~types/supabase";
import { NextYearFlowCard } from "@/components/secretaria/operacoes/NextYearFlowCard";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { readInstitutionalAuthority } from "@/lib/institutional-access/authority.server";
import { readPedagogicalBackendContract } from "@/lib/institutional-access/backend-contract.server";
import { canAccessDirectorArea } from "@/lib/institutional-access/director-routes";
import { K12_ADMIN_ROLE_GROUP } from "@/lib/roles";
import { academicActivityLabel, academicActivityState } from "@/lib/operacoes-academicas/presentation";

type SearchParams = { periodo?: string; status?: string; tipo?: string };
const PERIOD_OPTIONS = [{ value:"24h",label:"Últimas 24 horas",hours:24 },{value:"7d",label:"Últimos 7 dias",hours:168},{value:"30d",label:"Últimos 30 dias",hours:720}];
const card = "min-w-0 rounded-xl border border-border bg-card p-4 sm:p-5";
const linkClass = "inline-flex items-center justify-center gap-2 rounded-xl border border-border px-3 py-2 text-sm font-medium text-foreground hover:bg-muted";
async function activityCutoff(hours:number) {
  await connection();
  return new Date(Date.now()-hours*3600000).toISOString();
}
function dateLabel(value:string|null) {
  return value && Number.isFinite(Date.parse(value)) ? new Intl.DateTimeFormat("pt-PT",{dateStyle:"short",timeStyle:"short",timeZone:"Africa/Luanda"}).format(new Date(value)) : "Data não disponível";
}

export default async function OperacoesAcademicasPage({params,searchParams}:{params?:Promise<{id:string}>;searchParams?:Promise<SearchParams>}) {
  const [resolvedParams,filters] = await Promise.all([params,searchParams]);
  const s=await supabaseServerTyped<Database>();
  const {data:auth}=await s.auth.getUser();
  const escolaId=auth.user?await resolveEscolaIdForUser(s,auth.user.id,resolvedParams?.id??null):null;
  if (!escolaId) return <div className={PORTAL_PAGE_INSET}><p role="alert" className="rounded-xl border border-border p-4 text-sm text-muted-foreground">Não foi possível aceder à escola. Confirme a sua sessão e tente novamente.</p></div>;
  const membership=await s.from("escola_users").select("papel,tenant_type").eq("escola_id",escolaId).eq("user_id",auth.user!.id).maybeSingle();
  if(membership.error)return <p role="alert" className="text-sm text-muted-foreground">Não foi possível confirmar o vínculo escolar.</p>;
  const exactPedagogical=membership.data?.tenant_type==="k12"&&membership.data?.papel==="diretor_pedagogico";
  const authority=exactPedagogical&&process.env.KLASSE_INSTITUTIONAL_PORTAL==="true"?await readInstitutionalAuthority(s,escolaId,auth.user!.id):null;
  if(exactPedagogical&&!canAccessDirectorArea(authority,"visao-academica"))return <p role="alert" className="text-sm text-muted-foreground">Não foi possível confirmar o acesso académico.</p>;
  const canClose=canAccessDirectorArea(authority,"fechos");
  const canDocs=canAccessDirectorArea(authority,"documentos");
  const canCalendar=canAccessDirectorArea(authority,"calendario-avaliacoes");
  const pedagogical=exactPedagogical||membership.data?.tenant_type==="k12"&&K12_ADMIN_ROLE_GROUP.some(role=>role===membership.data?.papel);
  const escolaParam=resolvedParams?.id??escolaId;
  const period=PERIOD_OPTIONS.find(p=>p.value===filters?.periodo)??PERIOD_OPTIONS[1];
  const selectedStatus=["all","success","failed","processing"].includes(filters?.status??"")?filters!.status!:"all";
  const permittedTypes=exactPedagogical?[...(canClose?["fechamento"]:[]),...(canDocs?["documentos"]:[])]:pedagogical?["fechamento"]:["fechamento","documentos"];
  const availableTypes=permittedTypes.length>1?["all",...permittedTypes]:permittedTypes;
  const selectedTipo=availableTypes.includes(filters?.tipo??"")?filters!.tipo!:availableTypes[0]??"all";
  const monitorQuery=new URLSearchParams({periodo:period.value,status:selectedStatus,tipo:selectedTipo}).toString();
  const minDate=await activityCutoff(period.hours);
  const base=buildPortalHref(escolaParam,"/operacoes/academico");
  const closingHref=buildPortalHref(escolaParam,"/operacoes/academico/fechamento-academico");
  const docsHref=buildPortalHref(escolaParam,"/operacoes/documentos-oficiais");
  const historicHref=buildPortalHref(escolaParam,"/operacoes/academico/reconciliacao-historica");
  const legacyReaders=()=> {
    let closings=s.from("fechamento_academico_jobs").select("run_id,estado,fechamento_tipo,created_at,updated_at",{count:"exact"}).eq("escola_id",escolaId).gte("created_at",minDate);
    let documents=s.from("pautas_lote_jobs").select("id,status,tipo,documento_tipo,created_at,updated_at,processed,total_turmas",{count:"exact"}).eq("escola_id",escolaId).gte("created_at",minDate);
    if(selectedStatus==="success"){closings=closings.eq("estado","DONE");documents=documents.eq("status","SUCCESS");}
    if(selectedStatus==="failed"){closings=closings.eq("estado","FAILED");documents=documents.eq("status","FAILED");}
    if(selectedStatus==="processing"){closings=closings.in("estado",["PENDING_VALIDATION","CLOSING_PERIOD","FINALIZING_ENROLLMENTS","GENERATING_HISTORY","OPENING_NEXT_PERIOD"]);documents=documents.in("status",["PENDING","RUNNING","PROCESSING","QUEUED"]);}
    return [
      selectedTipo==="documentos"?Promise.resolve(null):closings.order("created_at",{ascending:false}).order("run_id").limit(5),
      pedagogical||selectedTipo==="fechamento"?Promise.resolve(null):documents.order("created_at",{ascending:false}).order("id").limit(5),
    ] as const;
  };
  // Exact institutional readers never fall back to mixed raw job tables.
  const scopedClosure=async()=>{
    const {data,error}=await s.rpc("klasse_pedagogical_closure_overview_v1" as never,{p_school:escolaId,p_since:minDate,p_status:selectedStatus} as never);
    const payload=data as unknown as {items?:{run_id:string;estado:string;fechamento_tipo:string;created_at:string;updated_at:string}[];has_more?:boolean}|null;
    if(error||!payload||!Array.isArray(payload.items)||payload.items.length>5||typeof payload.has_more!=="boolean")return {data:null,count:null,error:error??new Error("Scoped closure reader unavailable")};
    return {data:payload.items,count:payload.items.length+(payload.has_more?1:0),error:null};
  };
  const scopedDocuments=async()=>{
    const backend=await readPedagogicalBackendContract(s,escolaId,auth.user!.id).catch(()=>null);
    if(!backend?.privacy||!backend.documentJobsYear)return {data:null,count:null,error:new Error("Scoped document reader unavailable")};
    const {data,error}=await s.rpc("klasse_pedagogical_job_metadata_v1" as never,{p_school:escolaId,p_job:null,p_offset:0} as never);
    const payload=data as unknown as {items?:{id:string;tipo:string;documento_tipo:string|null;status:string;created_at:string;updated_at?:string;processed:number;total_turmas:number}[]}|null;
    if(error||!payload||!Array.isArray(payload.items)||payload.items.length>20)return {data:null,count:null,error:error??new Error("Scoped document reader unavailable")};
    const rows=payload.items.filter(j=>Date.parse(j.created_at)>=Date.parse(minDate)&&
      (selectedStatus==="all"||(selectedStatus==="success"&&j.status==="SUCCESS")||(selectedStatus==="failed"&&j.status==="FAILED")||
       (selectedStatus==="processing"&&["PENDING","RUNNING","PROCESSING","QUEUED"].includes(j.status))));
    return {data:rows.slice(0,5).map(j=>({...j,updated_at:j.updated_at??j.created_at})),count:rows.length,error:null};
  };
  const [closureResult,documentResult]=exactPedagogical?await Promise.all([
    canClose&&selectedTipo!=="documentos"?scopedClosure():Promise.resolve(null),
    canDocs&&selectedTipo!=="fechamento"?scopedDocuments():Promise.resolve(null),
  ]):await Promise.all(legacyReaders());
  if(closureResult?.error||documentResult?.error)console.error("[academic overview] activity unavailable",closureResult?.error,documentResult?.error);
  const activity=[
    ...(closureResult?.data??[]).map(job=>({id:job.run_id,label:academicActivityLabel("fechamento",job.fechamento_tipo),state:academicActivityState(job.estado),date:job.created_at,updated:job.updated_at,progress:null as string|null,href:closingHref})),
    ...(documentResult?.data??[]).map(job=>({id:job.id,label:academicActivityLabel("documentos",job.documento_tipo??job.tipo),state:academicActivityState(job.status),date:job.created_at,updated:job.updated_at,progress:typeof job.total_turmas==="number"&&job.total_turmas>0&&typeof job.processed==="number"?`${job.processed} de ${job.total_turmas} turmas`:null,href:docsHref})),
  ].sort((a,b)=>Date.parse(b.date??"")-Date.parse(a.date??"")).slice(0,8);
  const failedRead=Boolean(closureResult?.error||documentResult?.error);
  const total=(closureResult?.count??0)+(documentResult?.count??0);
  const actions=[
    {icon:CalendarCheck,title:"Calendário de avaliações",description:"Consulte as datas das provas e os prazos.",href:buildPortalHref(escolaParam,"/operacoes/academico/calendario-avaliacoes")},
    {icon:ClipboardCheck,title:"Fecho de notas e pautas",description:"Acompanhe o fecho dos períodos e do ano.",href:closingHref},
    {icon:GraduationCap,title:"Alunos finalistas",description:"Confirme o percurso dos alunos que terminam um ciclo.",href:buildPortalHref(escolaParam,"/operacoes/academico/reclassificacao-finalistas")},
    {icon:History,title:"Histórico escolar",description:"Reveja e corrija os registos de anos anteriores.",href:historicHref},
    {icon:FileText,title:"Documentos oficiais",description:"Emita e acompanhe pautas e outros documentos.",href:docsHref},
  ].filter(action=>exactPedagogical?(action.href===closingHref?canClose:action.href===docsHref?canDocs:action.href===buildPortalHref(escolaParam,"/operacoes/academico/calendario-avaliacoes")?canCalendar:false):!pedagogical||action.href!==docsHref);
  return <>
    <AuditPageView portal={pedagogical?"admin_escola":"secretaria"} acao="PAGE_VIEW" entity="operacoes_academicas"/>
    <main className={exactPedagogical?"space-y-6":`${PORTAL_PAGE_INSET} space-y-6`}>
      <DashboardHeader title="Académico" description="Organize as avaliações, o fecho de notas e a preparação do próximo ano lectivo." breadcrumbs={[{label:"Início",href:buildPortalHref(escolaParam,pedagogical?"/admin/dashboard":"/operacoes/dashboard")},{label:"Académico"}]}/>
      {!pedagogical && <NextYearFlowCard escolaParam={escolaParam} />}
      {actions.length>0&&<section aria-labelledby="academic-actions" className="space-y-3">
        <h2 id="academic-actions" className="text-base font-semibold text-foreground">Gestão académica</h2>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {actions.map(action=><Link key={action.title} href={action.href} className={`${card} flex items-start gap-3 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-klasse-gold`}>
            <span className="shrink-0 rounded-xl bg-muted p-2.5 text-klasse-green dark:text-klasse-green-300"><action.icon className="h-5 w-5" aria-hidden/></span>
            <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-foreground">{action.title}</span><span className="mt-1 block text-sm text-muted-foreground">{action.description}</span></span>
            <ArrowRight className="mt-1 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden/>
          </Link>)}
        </div>
      </section>}
      {!exactPedagogical && escolaId === "3744879f-2e19-4671-8995-78604302d8c5" && <details className={card}>
        <summary className="cursor-pointer text-sm font-semibold text-foreground">Fecho do ano lectivo 2025/2026</summary>
        <div className="mt-4 space-y-3">
          <Link href={buildPortalHref(escolaParam, "/operacoes/academico/reconciliacao-historica?tipo=historicos&ano=2025")} className={linkClass}>Rever apenas os históricos com pendências</Link>
        </div>
      </details>}
      {!exactPedagogical && <section className={`${card} space-y-3`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div><h2 className="text-base font-semibold text-foreground">Registos a rever</h2><p className="mt-1 text-sm text-muted-foreground">Acompanhe alunos que aguardam uma decisão ou regularização do ano anterior.</p></div>
          <Link href={buildPortalHref(escolaParam,"/operacoes/academico/pendencias-pos-virada")} className={linkClass}>Ver pendências</Link>
        </div>
      </section>}
      {(!exactPedagogical||permittedTypes.length>0)&&<section className={`${card} space-y-4`} aria-labelledby="academic-activity">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 id="academic-activity" className="text-base font-semibold text-foreground">Actividade recente</h2><p className="mt-1 text-sm text-muted-foreground">{exactPedagogical?"Actividade recente de fechos e dos últimos 20 lotes de documentos, conforme o seu acesso.":pedagogical?"Acompanhe o fecho de notas e períodos lectivos.":"Acompanhe o fecho de notas e a emissão de documentos."}</p></div>{(!exactPedagogical||canClose)&&<Link href={`${closingHref}?${monitorQuery}`} className={linkClass}>Ver fechos</Link>}</div>
        <form method="get" action={exactPedagogical?base:undefined} className={availableTypes.length<2?"grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end":"grid gap-2 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end"}>
          <label className="text-sm text-muted-foreground">Período<select name="periodo" defaultValue={period.value} className="mt-1 block w-full rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground">{PERIOD_OPTIONS.map(p=><option key={p.value} value={p.value}>{p.label}</option>)}</select></label>
          <label className="text-sm text-muted-foreground">Estado<select name="status" defaultValue={selectedStatus} className="mt-1 block w-full rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground"><option value="all">Todos</option><option value="success">Concluídos</option><option value="failed">Por rever</option><option value="processing">Em curso</option></select></label>
          {availableTypes.length>1 && <label className="text-sm text-muted-foreground">Actividade<select name="tipo" defaultValue={selectedTipo} className="mt-1 block w-full rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground"><option value="all">Todas</option><option value="fechamento">Fecho de notas</option><option value="documentos">Documentos</option></select></label>}
          <button type="submit" className={linkClass}>Filtrar</button>
        </form>
        {failedRead&&<p role="alert" className="flex items-center gap-2 text-sm text-destructive"><AlertTriangle className="h-4 w-4 shrink-0"/>Não foi possível carregar toda a actividade. Actualize a página.</p>}
        {activity.length>0?<div className="divide-y divide-border">{activity.map(item=><Link key={item.href+item.id} href={item.href} className="flex flex-wrap items-center justify-between gap-2 py-3 hover:bg-muted/30">
          <div className="min-w-0"><p className="text-sm font-medium text-foreground">{item.label}</p><p className="mt-1 text-xs text-muted-foreground">{dateLabel(item.date)}{item.progress?` · ${item.progress}`:""}</p></div>
          <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${item.state.tone==="success"?"bg-emerald/10 text-emerald":item.state.tone==="warning"?"bg-amber/10 text-amber":"bg-muted text-muted-foreground"}`}>{item.state.label}</span>
        </Link>)}</div>:!failedRead?<p className="py-4 text-sm text-muted-foreground">{exactPedagogical?"Não há actividades recentes nos resultados consultados.":"Não há actividades neste período."}</p>:null}
        {!exactPedagogical&&!failedRead&&total>activity.length&&<p className="text-xs text-muted-foreground">A mostrar {activity.length} de {total} actividades. Consulte {pedagogical?"os fechos":"os fechos ou os documentos"} para ver mais.</p>}
        <div className="flex flex-wrap gap-2 border-t border-border pt-3">{(!pedagogical||canDocs) && <Link href={`${docsHref}?${monitorQuery}`} className={linkClass}>Ver documentos</Link>}<Link href={base} className={linkClass}><Clock className="h-4 w-4" aria-hidden/>Limpar filtros</Link></div>
      </section>}
    </main>
  </>;
}
