import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";
import AuditPageView from "@/components/audit/AuditPageView";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { DashboardHeader } from "@/components/layout/DashboardHeader";
import { CalendarCheck, FileText, GraduationCap, ClipboardCheck, History, ArrowRight, AlertTriangle, Clock } from "lucide-react";
import { buildPortalHref } from "@/lib/navigation";
import Link from "next/link";
import { buildCutoverHealthReport } from "@/lib/operacoes-academicas/cutover-health";
import type { Database } from "~types/supabase";
import { NextYearFlowCard } from "@/components/secretaria/operacoes/NextYearFlowCard";
import { CurtumeFechoHistoricoLote } from "@/components/secretaria/CurtumeFechoHistoricoLote";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { academicActivityLabel, academicActivityState, academicYearLabel } from "@/lib/operacoes-academicas/presentation";

type SearchParams = { periodo?: string; status?: string; tipo?: string; verificacao?: string };
const PERIOD_OPTIONS = [{ value:"24h",label:"Últimas 24 horas",hours:24 },{value:"7d",label:"Últimos 7 dias",hours:168},{value:"30d",label:"Últimos 30 dias",hours:720}];
const card = "min-w-0 rounded-xl border border-border bg-card p-4 sm:p-5";
const linkClass = "inline-flex items-center justify-center gap-2 rounded-xl border border-border px-3 py-2 text-sm font-medium text-foreground hover:bg-muted";
function dateLabel(value:string|null) {
  return value && Number.isFinite(Date.parse(value)) ? new Intl.DateTimeFormat("pt-PT",{dateStyle:"short",timeStyle:"short",timeZone:"Africa/Luanda"}).format(new Date(value)) : "Data não disponível";
}

export default async function OperacoesAcademicasPage({params,searchParams}:{params?:Promise<{id:string}>;searchParams?:Promise<SearchParams>}) {
  const [resolvedParams,filters] = await Promise.all([params,searchParams]);
  const s=await supabaseServerTyped<Database>();
  const {data:auth}=await s.auth.getUser();
  const escolaId=auth.user?await resolveEscolaIdForUser(s,auth.user.id,resolvedParams?.id??null):null;
  if (!escolaId) return <div className={PORTAL_PAGE_INSET}><p role="alert" className="rounded-xl border border-border p-4 text-sm text-muted-foreground">Não foi possível aceder à escola. Confirme a sua sessão e tente novamente.</p></div>;
  const escolaParam=resolvedParams?.id??escolaId;
  const period=PERIOD_OPTIONS.find(p=>p.value===filters?.periodo)??PERIOD_OPTIONS[1];
  const selectedStatus=["all","success","failed","processing"].includes(filters?.status??"")?filters!.status!:"all";
  const selectedTipo=["all","fechamento","documentos"].includes(filters?.tipo??"")?filters!.tipo!:"all";
  const monitorQuery=new URLSearchParams({periodo:period.value,status:selectedStatus,tipo:selectedTipo}).toString();
  const minDate=new Date(Date.now()-period.hours*3600000).toISOString();
  const checking=filters?.verificacao==="1";
  const base=buildPortalHref(escolaParam,"/operacoes/academico");
  const wizardHref=buildPortalHref(escolaParam,"/operacoes/academico/wizard");
  const closingHref=buildPortalHref(escolaParam,"/operacoes/academico/fechamento-academico");
  const docsHref=buildPortalHref(escolaParam,"/operacoes/documentos-oficiais");
  const historicHref=buildPortalHref(escolaParam,"/operacoes/academico/reconciliacao-historica");
  let closings=s.from("fechamento_academico_jobs").select("run_id,estado,fechamento_tipo,created_at,updated_at",{count:"exact"}).eq("escola_id",escolaId).gte("created_at",minDate);
  let documents=s.from("pautas_lote_jobs").select("id,status,tipo,documento_tipo,created_at,updated_at,processed,total_turmas",{count:"exact"}).eq("escola_id",escolaId).gte("created_at",minDate);
  if(selectedStatus==="success"){closings=closings.eq("estado","DONE");documents=documents.eq("status","SUCCESS");}
  if(selectedStatus==="failed"){closings=closings.eq("estado","FAILED");documents=documents.eq("status","FAILED");}
  if(selectedStatus==="processing"){closings=closings.in("estado",["PENDING_VALIDATION","CLOSING_PERIOD","FINALIZING_ENROLLMENTS","GENERATING_HISTORY","OPENING_NEXT_PERIOD"]);documents=documents.in("status",["PENDING","RUNNING","PROCESSING","QUEUED"]);}
  const [closureResult,documentResult,health]=await Promise.all([
    selectedTipo==="documentos"?Promise.resolve(null):closings.order("created_at",{ascending:false}).limit(5),
    selectedTipo==="fechamento"?Promise.resolve(null):documents.order("created_at",{ascending:false}).limit(5),
    checking?buildCutoverHealthReport(s,escolaId).catch(error=>{console.error("[academic overview] year check",error);return null;}):Promise.resolve(null),
  ]);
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
  ];
  const reviewItems=health&&!health.technical_errors.length?[
    {label:"Turmas sem ano lectivo",count:health.metrics.turmas_session_id_null},
    {label:"Matrículas sem ano lectivo",count:health.metrics.matriculas_session_id_null},
    {label:"Classes com currículo por publicar",count:health.metrics.curriculos_classes_pendentes},
    {label:"Turmas com pauta anual por emitir",count:health.metrics.pautas_anuais_pendentes},
    {label:"Matrículas com resultado final por confirmar",count:health.metrics.matriculas_status_final_pendente},
    {label:"Registos escolares por fechar",count:health.metrics.snapshot_locks_pendentes},
    {label:"Propinas sem matrícula associada",count:health.metrics.mensalidades_sem_matricula_id},
    {label:"Propinas fora do período do ano lectivo",count:health.metrics.mensalidades_competencia_fora_janela},
  ].filter(item=>item.count>0):[];
  return <>
    <AuditPageView portal="secretaria" acao="PAGE_VIEW" entity="operacoes_academicas"/>
    <main className={`${PORTAL_PAGE_INSET} space-y-6`}>
      <DashboardHeader title="Académico" description="Organize as avaliações, o fecho de notas e a preparação do próximo ano lectivo." breadcrumbs={[{label:"Início",href:buildPortalHref(escolaParam,"/operacoes/dashboard")},{label:"Académico"}]}/>
      <NextYearFlowCard escolaParam={escolaParam} />
      <section aria-labelledby="academic-actions" className="space-y-3">
        <h2 id="academic-actions" className="text-base font-semibold text-foreground">Gestão académica</h2>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {actions.map(action=><Link key={action.title} href={action.href} className={`${card} flex items-start gap-3 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-klasse-gold`}>
            <span className="shrink-0 rounded-xl bg-muted p-2.5 text-klasse-green dark:text-klasse-green-300"><action.icon className="h-5 w-5" aria-hidden/></span>
            <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-foreground">{action.title}</span><span className="mt-1 block text-sm text-muted-foreground">{action.description}</span></span>
            <ArrowRight className="mt-1 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden/>
          </Link>)}
        </div>
      </section>
      {escolaId === "3744879f-2e19-4671-8995-78604302d8c5" && <details className={card}>
        <summary className="cursor-pointer text-sm font-semibold text-foreground">Fecho do ano lectivo 2025/2026</summary>
        <div className="mt-4 space-y-3">
          <CurtumeFechoHistoricoLote balcaoHref={buildPortalHref(escolaParam, "/secretaria/balcao")} />
          <Link href={buildPortalHref(escolaParam, "/operacoes/academico/reconciliacao-historica?tipo=historicos&ano=2025")} className={linkClass}>Rever apenas os históricos com pendências</Link>
        </div>
      </details>}
      <section className={`${card} space-y-3`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div><h2 className="text-base font-semibold text-foreground">Registos a rever</h2><p className="mt-1 text-sm text-muted-foreground">Consulte as pendências de anos anteriores e verifique se a escola está preparada para fechar o ano.</p></div>
          <Link href={buildPortalHref(escolaParam,"/operacoes/academico/pendencias-pos-virada")} className={linkClass}>Ver pendências</Link>
        </div>
        {checking?<div className="space-y-3 border-t border-border pt-3">
          {!health||health.technical_errors.length>0?<p role="alert" className="text-sm text-muted-foreground">Não foi possível concluir a verificação. Tente novamente antes de tomar decisões.</p>:<>
            <p className="text-sm font-medium text-foreground">{health.active_year?academicYearLabel(health.active_year.ano):"Ano lectivo não definido"} · {health.can_cutover?"Verificação concluída":"Existem registos por resolver"}</p>
            {reviewItems.length>0&&<div className="divide-y divide-border">{reviewItems.map(item=><div key={item.label} className="flex justify-between gap-3 py-2 text-sm"><span>{item.label}</span><strong className="tabular-nums">{item.count}</strong></div>)}</div>}
            {health.blockers.length>0&&<p className="text-sm text-muted-foreground">A preparação do ano pode ter outros requisitos. Confirme-os no assistente antes de avançar.</p>}
          </>}
          <div className="flex flex-wrap gap-2"><Link href={wizardHref} className={linkClass}>Preparar ano lectivo</Link><Link href={closingHref} className={linkClass}>Rever fecho de notas</Link><Link href={`?${monitorQuery}`} className={linkClass}>Ocultar verificação</Link></div>
        </div>:<Link prefetch={false} href={`?${monitorQuery}&verificacao=1`} className="inline-flex items-center gap-2 text-sm font-medium text-klasse-green dark:text-klasse-green-300 hover:underline">Verificar registos <ArrowRight className="h-4 w-4" aria-hidden/></Link>}
      </section>
      <section className={`${card} space-y-4`} aria-labelledby="academic-activity">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 id="academic-activity" className="text-base font-semibold text-foreground">Actividade recente</h2><p className="mt-1 text-sm text-muted-foreground">Acompanhe o fecho de notas e a emissão de documentos.</p></div><Link href={`${closingHref}?${monitorQuery}`} className={linkClass}>Ver fechos</Link></div>
        <form method="get" className="grid gap-2 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end">
          {checking&&<input type="hidden" name="verificacao" value="1"/>}
          <label className="text-sm text-muted-foreground">Período<select name="periodo" defaultValue={period.value} className="mt-1 block w-full rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground">{PERIOD_OPTIONS.map(p=><option key={p.value} value={p.value}>{p.label}</option>)}</select></label>
          <label className="text-sm text-muted-foreground">Estado<select name="status" defaultValue={selectedStatus} className="mt-1 block w-full rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground"><option value="all">Todos</option><option value="success">Concluídos</option><option value="failed">Por rever</option><option value="processing">Em curso</option></select></label>
          <label className="text-sm text-muted-foreground">Actividade<select name="tipo" defaultValue={selectedTipo} className="mt-1 block w-full rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground"><option value="all">Todas</option><option value="fechamento">Fecho de notas</option><option value="documentos">Documentos</option></select></label>
          <button type="submit" className={linkClass}>Filtrar</button>
        </form>
        {failedRead&&<p role="alert" className="flex items-center gap-2 text-sm text-destructive"><AlertTriangle className="h-4 w-4 shrink-0"/>Não foi possível carregar toda a actividade. Actualize a página.</p>}
        {activity.length>0?<div className="divide-y divide-border">{activity.map(item=><Link key={item.href+item.id} href={item.href} className="flex flex-wrap items-center justify-between gap-2 py-3 hover:bg-muted/30">
          <div className="min-w-0"><p className="text-sm font-medium text-foreground">{item.label}</p><p className="mt-1 text-xs text-muted-foreground">{dateLabel(item.date)}{item.progress?` · ${item.progress}`:""}</p></div>
          <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${item.state.tone==="success"?"bg-emerald/10 text-emerald":item.state.tone==="warning"?"bg-amber/10 text-amber":"bg-muted text-muted-foreground"}`}>{item.state.label}</span>
        </Link>)}</div>:!failedRead?<p className="py-4 text-sm text-muted-foreground">Não há actividades neste período.</p>:null}
        {!failedRead&&total>activity.length&&<p className="text-xs text-muted-foreground">A mostrar {activity.length} de {total} actividades. Consulte os fechos ou os documentos para ver mais.</p>}
        <div className="flex flex-wrap gap-2 border-t border-border pt-3"><Link href={`${docsHref}?${monitorQuery}`} className={linkClass}>Ver documentos</Link><Link href={base} className={linkClass}><Clock className="h-4 w-4" aria-hidden/>Limpar filtros</Link></div>
      </section>
    </main>
  </>;
}
