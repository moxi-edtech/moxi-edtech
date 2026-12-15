"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useParams, usePathname, useSearchParams } from "next/navigation";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { toast } from "sonner";
import { useEscolaId } from "@/hooks/useEscolaId";
import { buildContextualPortalHref } from "@/lib/navigation";
import { fetchSetupState, invalidateSetupStateCache, getOperationalBlockerLink, getSetupStateAuthEpoch, subscribeSetupStateAuthEpoch, getSetupStateRevision, subscribeSetupStateRevision } from "@/lib/setupStateClient";
import {
  isSchoolOperational,
  schoolStatusFindings,
  operationalAreaStates,
  setupBlockerOwner,
  setupStepSummary,
  feeConfigurationReviews, operationalFeeConfiguration, type OperationalFeeConfiguration,
} from "@/lib/setupStateContract";
import AuthRequiredNotice from "@/components/escola/settings/AuthRequiredNotice";
import ConfigSystemShell from "@/components/escola/settings/ConfigSystemShell";
import { CONFIG_MODULES, configModulePath } from "@/lib/config/configModules";
import { CONFIG_MODULE_ICONS } from "@/components/escola/settings/configModuleIcons";
import { useOperationalResolution } from "@/components/escola/settings/OperationalResolutionHost";
import { contextualQueueCodes, contextualExpectedCount, contextualResolutionPolicy, setupFindingDisposition, setupFindingFallback, type ResolutionKind } from "@/lib/setupContextualResolution";
import { ContextualResolution } from "@/components/escola/settings/ContextualResolution";
import { AssistPopover } from "@/components/assist/AssistExperience";
import { InlineServicePriceResolution } from "@/components/financeiro/InlineServicePriceResolution";
import { feeResolutionPolicy } from "@/lib/setupContextualResolution";
import { buildConfigMenuItems } from "../_shared/menuItems";

type State = NonNullable<Awaited<ReturnType<typeof fetchSetupState>>["data"]>;
type Blocker = NonNullable<State["blockers"]>[number];

const STATUS_MODULES = CONFIG_MODULES.filter((module) => module.id !== "sistema" && (module.menu || module.quick || module.statusGrid));

export function SistemaStatusContent() {
  const params = useParams() as { id?: string };
  const pathname = usePathname();
  const sessionId = useSearchParams()?.get("ano_letivo_id")?.toLowerCase() ?? null;
  const authEpoch = useSyncExternalStore(subscribeSetupStateAuthEpoch, getSetupStateAuthEpoch, () => 0);
  const escolaParam = params?.id && params.id !== "null" ? params.id : null;
  return escolaParam ? <SchoolStatus key={JSON.stringify([escolaParam,authEpoch,sessionId])} escolaParam={escolaParam} sessionId={sessionId} pathname={pathname} /> : <SchoolStatusFromContext key={JSON.stringify([authEpoch,sessionId])} sessionId={sessionId} pathname={pathname} />;
}

function SchoolStatusFromContext({ pathname, sessionId }: { sessionId: string | null; pathname: string | null }) {
  const { escolaSlug, escolaId } = useEscolaId();
  const escolaParam = escolaSlug ?? escolaId;
  if (!escolaParam) return <p className="text-sm text-muted-foreground">A identificar a escola...</p>;
  return <SchoolStatus key={escolaParam} escolaParam={escolaParam} sessionId={sessionId} pathname={pathname} />;
}

function SchoolStatus({ escolaParam, pathname, sessionId }: { escolaParam: string; sessionId: string | null; pathname: string | null }) {
  const [state, setState] = useState<State | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<"auth" | "load" | null>(null);
  const revision = useSyncExternalStore(subscribeSetupStateRevision, getSetupStateRevision, () => 0);
  const host = useOperationalResolution();
  const [feeFacts,setFeeFacts]=useState<OperationalFeeConfiguration|null>(null);
  const [feeState,setFeeState]=useState<"idle"|"loading"|"ready"|"unavailable"|"denied">("idle");
  const [feePopoverDirty,setFeePopoverDirty]=useState(false);
  const feeSchool=state?.escola_id,feeYear=state?.ano_letivo,feeSession=state?.ano_letivo_id,feeActive=state?.ano_letivo_ativo===true;
  useEffect(()=>{
    setFeeFacts(null);setFeeState("idle");
    if(!feeSchool||!feeSession||feeYear==null||!feeActive)return;
    const controller=new AbortController();
    setFeeState("loading");
    const query=new URLSearchParams({escola_id:feeSchool,session_id:feeSession,ano_letivo:String(feeYear),fee_review:"1"});
    fetch("/api/financeiro/tabelas?"+query,{cache:"no-store",signal:controller.signal}).then(async response=>{
      const body=await response.json().catch(()=>null);
      if(controller.signal.aborted)return;
      if(response.status===403){setFeeState("denied");return;}
      const facts=response.ok?operationalFeeConfiguration(body,feeSchool,feeYear):null;
      setFeeFacts(facts);setFeeState(facts?"ready":"unavailable");
    }).catch(()=>{if(!controller.signal.aborted)setFeeState("unavailable");});
    return ()=>controller.abort();
  },[feeSchool,feeSession,feeYear,feeActive,revision]);
  const closeGuardRef=useRef<(()=>boolean)|null>(null);
  const [contextual, setContextual] = useState<{ kind: ResolutionKind; code?: string; title: string; escolaId: string; year?: number | null } | null>(null);
  const href = (path: string) => buildContextualPortalHref(escolaParam, path, pathname);
  const base = href("/admin/configuracoes");

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setState(null);
    async function load() {
      try {
        const result = await fetchSetupState(escolaParam, sessionId);
        if (!active) return;
        if (!result.ok || !result.data) {
          setError(result.error === "UNAUTHORIZED" ? "auth" : "load");
          return;
        }
        setState(result.data);
      } catch {
        if (active) setError("load");
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => { active = false; };
  }, [escolaParam, sessionId, revision]);

  function refresh() {
    invalidateSetupStateCache(escolaParam);
    if (state?.escola_id && state.escola_id !== escolaParam) invalidateSetupStateCache(state.escola_id);

  }

  function closeContextual() {
    if(closeGuardRef.current?.()){toast.info("Volte às turmas ou guarde a edição antes de sair.");return;}
    if(contextual?.kind==="assessment-realization"||contextual?.kind==="timetables"||contextual?.kind==="council-minutes"||contextual?.kind==="teachers"||contextual?.kind==="calendar"||contextual?.kind==="curriculum")refresh();
    setContextual(null);
  }
  function completeContextual() { setContextual(null); refresh(); }

  const readiness = state?.operational_readiness;
  const readOnly = state?.ano_letivo_id != null && state.ano_letivo_ativo !== true;
  const { pending: sortedPending, advisory, academic } = schoolStatusFindings(state?.badges, state?.blockers, readiness);
  const queueCodes=host?.available?contextualQueueCodes(state??undefined):[];
  const feeReviews=feeState==="ready"?feeConfigurationReviews(feeFacts):[];
  const feeUnverified = feeState==="unavailable" || feeState==="loading";
  const ready = isSchoolOperational(readiness) && sortedPending.length === 0 && !feeUnverified;
  const readinessReported = readiness?.ok === true;
  const academicReported=readinessReported&&Array.isArray(readiness?.resolution?.academic_followups);
  const showAcademic=state?.onboarding_finalizado===true||academic.length>0;
  const stepSummary = setupStepSummary(state?.badges);
  const areas = operationalAreaStates(readiness);
  const renderBlocker = (blocker: Blocker, index: number, optional = false) => {
    const disposition=setupFindingDisposition(blocker.code);
    const fallback=setupFindingFallback(blocker.code,state??undefined);
    const dispositionAction = disposition.mode === "workspace" || disposition.mode === "dependency" ? {href:href(disposition.path),label:disposition.label} : null;
    const action = fallback ? {href:href(fallback.path),label:fallback.label} : getOperationalBlockerLink(escolaParam, blocker, pathname) ?? dispositionAction;
    const link = action?.href !== href("/admin/configuracoes/sistema") ? action : null;
    const owner = setupBlockerOwner(blocker);
    const teacherDependency = blocker.code === "PORTAL_PROFESSOR_BLOCKED" && sortedPending.some(item=>item.code==="TEAM_TEACHERS_MISSING" || item.code==="TEAM_TEACHER_CONSISTENCY" || item.code==="TEACHER_ASSIGNMENT_INCONSISTENCY");
    const policy = owner === "escola" ? contextualResolutionPolicy(blocker.code) : null;
    const candidate = policy?.kind ?? null;
    const kind = readOnly || fallback ? null : (candidate === "academic" && state?.onboarding_finalizado) ? null : candidate;
    const targetId = state?.escola_id;
    const primary = "inline-flex min-h-11 shrink-0 items-center justify-center rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 hover:brightness-95 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 disabled:opacity-50 motion-reduce:transition-none";
    return (
      <li key={blocker.code ? blocker.code + ":" + index : index} className="flex flex-wrap items-center justify-between gap-3 px-4 py-4">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-foreground">{blocker.title || "Tarefa por rever"}</p>
          {blocker.detail && <p className="mt-1 text-sm text-muted-foreground">{blocker.detail}</p>}
          {owner === "klasse" && <p className="mt-1 text-xs text-muted-foreground">Responsabilidade da equipa KLASSE</p>}
          {disposition.owner==="unverified" && <p className="mt-1 text-xs text-muted-foreground">Pendência por verificar</p>}
        </div>
        {teacherDependency ? <span className="text-xs text-muted-foreground">Aguarda professores</span> : owner === "escola" && !readOnly && (kind && targetId
          ? <button type="button" aria-label={"Resolver: "+blocker.title} onClick={()=>{if(host?.available && blocker.code && state?.ano_letivo_ativo===true){if(!host.open([blocker.code]))toast.info("Conclua a operação aberta antes de resolver esta pendência.");return;}setContextual({kind,code:blocker.code,title:blocker.title || "Resolver pendência",escolaId:targetId,year:readiness?.ano_letivo ?? state?.ano_letivo});}} className={primary}>{policy?.actionLabel ?? "Resolver"}</button>
          : link ? <Link href={link.href} aria-label={(optional?"Rever: ":"Resolver: ")+blocker.title} onClick={()=>invalidateSetupStateCache(escolaParam)} className={optional?"inline-flex min-h-11 items-center rounded-xl border border-border px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30":primary}>{action?.label ?? "Consultar"}</Link> : <span className="text-xs text-muted-foreground">Contacte a equipa KLASSE</span>)}
      </li>
    );
  };

  const body = loading ? <div role="status" aria-live="polite" className="space-y-2"><div className="h-4 w-40 animate-pulse rounded bg-muted" /><p className="text-sm text-muted-foreground">A carregar o estado da escola...</p></div>
    : error === "auth" ? <AuthRequiredNotice compact nextPath={href("/admin/configuracoes/sistema")} description="Inicie sessão novamente para continuar." />
    : error || !state ? <div className="space-y-3"><p role="alert" className="text-sm text-foreground">Não foi possível consultar o estado da escola.</p><button type="button" onClick={refresh} className="rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">Tentar novamente</button></div>
    : <div className="space-y-5" aria-live="polite">
        <section className="space-y-4 rounded-xl border border-border bg-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold text-foreground">{readOnly ? "Ano lectivo em consulta" : ready ? "Escola pronta a funcionar" : readinessReported ? "Há tarefas por concluir" : "Não foi possível verificar todas as áreas"}</h2>
            <span className="rounded-full bg-muted px-3 py-1 text-xs font-medium text-foreground/80">
              Configuração académica: {stepSummary.completed} de {stepSummary.total} etapas
            </span>
          </div>
          <details className="text-sm"><summary className="cursor-pointer font-medium text-muted-foreground">Ver etapas académicas</summary><ol aria-label="Passos da configuração académica" className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5 sm:gap-1.5">
            {stepSummary.steps.map((step) => (
              <li key={step.key}>
                <div className={`h-2 rounded-full ${step.ok ? "bg-klasse-green" : "bg-muted"}`} />
                <p className={`mt-1.5 text-[11px] leading-tight ${step.ok ? "text-foreground" : "text-muted-foreground"}`}>{step.label}</p>
              </li>
            ))}
          </ol></details>
          <div>
            <p className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground">Áreas da escola</p>
            <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-5">
              {areas.map((area) => {
                const status = area.ok === true ? "Pronta" : area.ok === false ? "Pendente" : "Por verificar";
                return (
                  <div
                    key={area.key}
                    aria-label={`${area.label}: ${status}`}
                    className={`rounded-xl border px-3 py-2 ${
                      area.ok === true
                        ? "border-emerald/20 bg-emerald/10"
                        : area.ok === false
                          ? "border-amber-200 bg-amber-50 dark:border-amber-500/30 dark:bg-amber-500/10"
                          : "border-border bg-muted"
                    }`}
                  >
                    <span className={`inline-block h-1.5 w-1.5 rounded-full ${area.ok === true ? "bg-emerald" : area.ok === false ? "bg-amber-500" : "bg-border"}`} aria-hidden="true" />
                    <p className="mt-1 text-xs font-medium text-foreground">{area.label}</p>
                    <p className="text-[11px] text-muted-foreground">{status}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
        {!readOnly && state.next_action?.href && !state.onboarding_finalizado && !ready && sortedPending.length === 0 && !(state.next_action.key === "APPLY_PRESET" && state.badges?.curriculo_published_ok === true) && <Link href={href(state.next_action.href)} className="inline-flex items-center gap-2 rounded-xl border border-border px-4 py-2 text-sm font-medium">{state.next_action.label ?? "Continuar configuração"}<ArrowRight size={16} /></Link>}
        {sortedPending.length > 0 && <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-base font-semibold text-foreground">O que falta configurar <span className="ml-1 text-sm font-normal text-muted-foreground">({sortedPending.length})</span></h3>{queueCodes.length>1&&<button type="button" className="inline-flex min-h-11 items-center rounded-xl border border-border px-3 py-2 text-sm font-medium focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30" onClick={()=>{if(!host?.open(queueCodes,{queue:true}))toast.info("Termine a operação aberta para continuar.");}}>Resolver em sequência</button>}</div>
          <ul className="divide-y divide-border rounded-xl border border-border bg-card">{sortedPending.map((blocker,index)=>renderBlocker(blocker,index))}</ul>
        </section>}
        {ready && <p className="text-sm text-muted-foreground">Não há configurações obrigatórias por concluir.</p>}
        {showAcademic && <section aria-label="Acompanhamento académico" className="space-y-2 rounded-xl border border-border bg-card p-4">
          <h3 className="text-base font-semibold text-foreground">Acompanhamento académico {academic.length>0&&<span className="text-sm font-normal text-muted-foreground">({academic.length})</span>}</h3>
          <p className="text-sm text-muted-foreground">Actividades do ano lectivo. Não fazem parte da configuração inicial.</p>
          {!readOnly&&state.escola_id&&readiness?.resolution?.calendar&&<div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-3"><div><p className="font-semibold text-sm">Calendário e prazos de notas</p><p className="text-sm text-muted-foreground">Consulte os prazos em vigor e as janelas oficiais.</p></div><button type="button" className="rounded-xl border border-border px-3 py-2 text-sm" onClick={()=>setContextual({kind:"calendar",code:"CALENDAR_REVIEW",title:"Calendário e prazos de notas",escolaId:state.escola_id!,year:readiness?.ano_letivo??state?.ano_letivo})}>Consultar calendário</button></div>}
          {!readOnly&&state.escola_id&&readiness?.resolution?.session_id&&<div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-3"><div><p className="text-sm font-semibold">Conselhos de notas e actas</p><p className="text-sm text-muted-foreground">Registe ou consulte os conselhos realizados.</p></div><button type="button" className="rounded-xl border border-border px-3 py-2 text-sm" onClick={()=>setContextual({kind:"council-minutes",code:"COUNCIL_MINUTES",title:"Conselhos de notas e actas",escolaId:state.escola_id!,year:readiness?.ano_letivo??state?.ano_letivo})}>Abrir actas</button></div>}
          {academic.length>0?<ul className="divide-y divide-border">{academic.map((blocker,index)=>renderBlocker(blocker,index,true))}</ul>:<p className="text-sm text-muted-foreground">{academicReported?"Nenhuma avaliação publicada por confirmar neste momento.":"Acompanhamento por verificar."}</p>}
        </section>}
        {feeState==="denied"&&<p className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">Não tens permissão para ver as taxas opcionais neste portal. Isto é apenas uma limitação de visibilidade e não conta como pendência obrigatória da escola.</p>}
        {(advisory.length>0||feeReviews.length>0||feeState==="unavailable")&&<details className="rounded-xl border border-border bg-card p-4"><summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30">Sugestões do Assist ({advisory.length+feeReviews.length+(feeState==="unavailable"?1:0)})</summary><ul className="mt-3 divide-y divide-border">
          {advisory.map((blocker,index)=>renderBlocker(blocker,index,true))}
          {feeReviews.map(review=>{const policy=feeResolutionPolicy(review,feeFacts,host?.canInlineForYear(feeSession)===true);
            const query=new URLSearchParams({view:review.view});if(feeSession)query.set("ano_letivo_id",feeSession);
            return <li key={review.code} className="flex flex-wrap items-center justify-between gap-3 py-3"><div className="min-w-0 flex-1"><p className="text-sm font-semibold">{review.title}</p><p className="text-sm text-muted-foreground">{review.detail}</p></div>
              {policy.renderer==="service-price"&&feeSchool&&feeSession?<AssistPopover label="Definir taxa geral" autoFocusFirst onBeforeClose={()=>!feePopoverDirty}><InlineServicePriceResolution school={feeSchool} yearId={feeSession} expected={policy.expectedValue} onDirtyChange={setFeePopoverDirty} onSaved={refresh}/></AssistPopover>:<Link href={href("/financeiro/tabelas-mensalidade?"+query.toString())} className="inline-flex min-h-11 items-center rounded-xl border border-border px-3 text-sm font-medium">{policy.actionLabel}</Link>}</li>;
          })}
          {feeState==="unavailable"&&<li className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">Taxas por verificar <button type="button" className="min-h-11 rounded-xl border border-border px-3" onClick={refresh}>Tentar novamente</button></li>}
        </ul></details>}
        <details className="rounded-xl border border-border bg-card p-4"><summary className="cursor-pointer text-sm font-semibold">Todas as configurações</summary><section aria-label="Configurações da escola" className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          {STATUS_MODULES.map(mod => {
            const Icon = CONFIG_MODULE_ICONS[mod.icon];
            return <Link key={mod.id} href={href(configModulePath(mod))} className="flex items-start gap-3 rounded-xl border border-border p-4 hover:border-klasse-gold/50">
              <Icon size={20} className="mt-0.5 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{mod.label}</p>
                <p className="text-xs text-muted-foreground">{mod.description}</p>
              </div>
              <ArrowRight size={16} className="mt-0.5 shrink-0 text-muted-foreground" />
            </Link>;
          })}
        </section></details>
      </div>;

  const resolutionBody = contextual ? <ContextualResolution key={`${contextual.escolaId}:${contextual.code}`} kind={contextual.kind} code={contextual.code} escolaId={contextual.escolaId} year={contextual.year} expectedCount={contextualExpectedCount(state??undefined,contextual.code)} snapshot={readiness?.resolution} closeGuardRef={closeGuardRef} onSaved={refresh} onComplete={completeContextual} /> : null;
  const contextualBody = contextual ? <div className="space-y-3"><button type="button" onClick={closeContextual} className="rounded-xl border border-border px-3 py-2 text-sm">Voltar às pendências</button><h2 className="text-lg font-semibold">{contextual.title}</h2>{resolutionBody}</div> : null;
  return <ConfigSystemShell escolaId={escolaParam} title="Estado da escola" subtitle="" menuItems={buildConfigMenuItems(base)} showInternalMenu={false} compact saveDisabled>
    {contextualBody ?? body}
  </ConfigSystemShell>;
}
