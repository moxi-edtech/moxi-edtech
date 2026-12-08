"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useParams, usePathname } from "next/navigation";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { toast } from "sonner";
import { useEscolaId } from "@/hooks/useEscolaId";
import { buildContextualPortalHref } from "@/lib/navigation";
import { fetchSetupState, invalidateSetupStateCache, getOperationalBlockerLink, getSetupStateAuthEpoch, subscribeSetupStateAuthEpoch } from "@/lib/setupStateClient";
import {
  isSchoolOperational,
  schoolStatusFindings,
  operationalAreaStates,
  setupBlockerOwner,
  setupStepSummary,
} from "@/lib/setupStateContract";
import AuthRequiredNotice from "@/components/escola/settings/AuthRequiredNotice";
import ConfigSystemShell from "@/components/escola/settings/ConfigSystemShell";
import { CONFIG_MODULES, configModulePath } from "@/lib/config/configModules";
import { CONFIG_MODULE_ICONS } from "@/components/escola/settings/configModuleIcons";
import { ModalShell } from "@/components/ui/ModalShell";
import { contextualResolution, type ResolutionKind } from "@/lib/setupContextualResolution";
import { ContextualResolution } from "./ContextualResolution";
import ConfirmDialog from "@/components/escola/settings/ConfirmDialog";
import { buildConfigMenuItems } from "../_shared/menuItems";

type State = NonNullable<Awaited<ReturnType<typeof fetchSetupState>>["data"]>;
type Blocker = NonNullable<State["blockers"]>[number];

const STATUS_MODULES = CONFIG_MODULES.filter((module) => module.id !== "sistema" && (module.menu || module.quick || module.statusGrid));

export function SistemaStatusContent({ embedded = false }: { embedded?: boolean }) {
  const params = useParams() as { id?: string };
  const pathname = usePathname();
  const authEpoch = useSyncExternalStore(subscribeSetupStateAuthEpoch, getSetupStateAuthEpoch, () => 0);
  const escolaParam = params?.id && params.id !== "null" ? params.id : null;
  return escolaParam ? <SchoolStatus key={escolaParam+":"+authEpoch} escolaParam={escolaParam} pathname={pathname} embedded={embedded} /> : <SchoolStatusFromContext key={authEpoch} pathname={pathname} embedded={embedded} />;
}

function SchoolStatusFromContext({ pathname, embedded }: { pathname: string | null; embedded: boolean }) {
  const { escolaSlug, escolaId } = useEscolaId();
  const escolaParam = escolaSlug ?? escolaId;
  if (!escolaParam) return <p className="text-sm text-muted-foreground">A identificar a escola...</p>;
  return <SchoolStatus key={escolaParam} escolaParam={escolaParam} pathname={pathname} embedded={embedded} />;
}

function SchoolStatus({ escolaParam, pathname, embedded }: { escolaParam: string; pathname: string | null; embedded: boolean }) {
  const [state, setState] = useState<State | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<"auth" | "load" | null>(null);
  const [revision, setRevision] = useState(0);
  const [resolving, setResolving] = useState<"teachers" | "horarios" | null>(null);
  const mutation = useRef(false);
  const [plan, setPlan] = useState<{plan:string;summary:{pending:number;prepared:number;review:Array<{id:string;nome:string}>}} | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [planError, setPlanError] = useState("");
  const [confirmAuto, setConfirmAuto] = useState<"teachers" | "horarios" | null>(null);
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
        const result = await fetchSetupState(escolaParam);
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
  }, [escolaParam, revision]);

  function refresh() {
    invalidateSetupStateCache(escolaParam);
    if (state?.escola_id && state.escola_id !== escolaParam) invalidateSetupStateCache(state.escola_id);
    setRevision(value => value + 1);
  }

  function closeContextual() { if(contextual?.kind==="assessment-realization")refresh();setContextual(null); }
  function completeContextual() { setContextual(null); refresh(); }

  async function prepareHorarios() {
    if (mutation.current) return;
    mutation.current = true; setPreparing(true); setPlan(null); setPlanError("");
    try {
      const res = await fetch(`/api/escola/${encodeURIComponent(escolaParam)}/admin/setup/auto-resolve`, {
        method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"horarios",preview:true}),
      });
      const json = await res.json();
      if (!res.ok || !json.ok || typeof json.plan!=="string" || !json.summary) throw new Error(json.error || "Não foi possível preparar os horários.");
      setPlan(json);
    } catch(e) {setPlanError(e instanceof Error?e.message:"Não foi possível preparar os horários.");}
    finally {mutation.current=false;setPreparing(false);}
  }
  function openAuto(action: "teachers" | "horarios") {
    if (mutation.current) return;
    setConfirmAuto(action);
    if (action==="horarios") void prepareHorarios();
  }
  async function resolve(action: "teachers" | "horarios") {
    if (mutation.current || resolving || (action==="horarios" && (!plan || !plan.summary.prepared))) return;
    mutation.current=true;
    setResolving(action);
    try {
      const response = await fetch(`/api/escola/${encodeURIComponent(escolaParam)}/admin/setup/auto-resolve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...(action==="horarios"?{expected_plan:plan?.plan}:{}) }),
      });
      const json = await response.json().catch(() => null);
      if (!response.ok || !json?.ok) {
        toast.error(json?.error || "Não foi possível concluir a operação.");
        if(action==="horarios"){setPlan(null);setPlanError("Prepare novamente os horários.");}
        return;
      }
      toast.success(typeof json?.message === "string" ? json.message : "Operação concluída. A actualizar o estado.");
      setConfirmAuto(null);setPlan(null);refresh();
    } catch {
      if(action==="horarios"){setPlan(null);setPlanError("Não foi possível confirmar. Tente preparar novamente.");}
      toast.error("Não foi possível concluir a operação.");
    } finally {
      mutation.current=false;setResolving(null);
    }
  }

  const readiness = state?.operational_readiness;
  const { pending: sortedPending, advisory, academic } = schoolStatusFindings(state?.badges, state?.blockers, readiness);
  const ready = isSchoolOperational(readiness) && sortedPending.length === 0;
  const readinessReported = readiness?.ok === true;
  const academicReported=readinessReported&&Array.isArray(readiness?.resolution?.academic_followups);
  const showAcademic=state?.onboarding_finalizado===true||academic.length>0;
  const stepSummary = setupStepSummary(state?.badges);
  const areas = operationalAreaStates(readiness);
  const conflictDescription = confirmAuto === "teachers"
    ? "Distribuir professores pelas disciplinas?"
    : "Vai gerar e publicar os horários das turmas que ainda não têm versão publicada.";

  const renderBlocker = (blocker: Blocker, index: number, optional = false) => {
    const action = getOperationalBlockerLink(escolaParam, blocker, pathname);
    const auto = blocker.code === "HORARIOS_PUBLISH_MISSING" && readiness?.badges?.slots_ok === true
      ? "horarios" : null;
    const link = action?.href !== href("/admin/configuracoes/sistema") ? action : null;
    const owner = setupBlockerOwner(blocker);
    const teacherDependency = blocker.code === "PORTAL_PROFESSOR_BLOCKED" && sortedPending.some(item=>item.code==="TEAM_TEACHERS_MISSING" || item.code==="TEAM_TEACHER_CONSISTENCY" || item.code==="TEACHER_ASSIGNMENT_INCONSISTENCY");
    const candidate = owner === "escola" ? contextualResolution(blocker.code) : null;
    const kind = (candidate === "academic" && state?.onboarding_finalizado) ? null : candidate;
    const targetId = state?.escola_id;
    const primary = "inline-flex shrink-0 items-center justify-center rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 hover:brightness-95 disabled:opacity-50";
    return (
      <li key={blocker.code ? blocker.code + ":" + index : index} className="flex flex-wrap items-center justify-between gap-3 px-4 py-4">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-foreground">{blocker.title || "Tarefa por rever"}</p>
          {blocker.detail && <p className="mt-1 text-sm text-muted-foreground">{blocker.detail}</p>}
          {owner === "klasse" && <p className="mt-1 text-xs text-muted-foreground">Responsabilidade da equipa KLASSE</p>}
        </div>
        {teacherDependency ? <span className="text-xs text-muted-foreground">Aguarda professores</span> : owner === "escola" && (kind && targetId
          ? <button type="button" aria-label={"Resolver: "+blocker.title} onClick={()=>setContextual({kind,code:blocker.code,title:blocker.title || "Resolver pendência",escolaId:targetId,year:readiness?.ano_letivo ?? state?.ano_letivo})} className={primary}>Resolver</button>
          : auto && !optional
            ? <div className="flex flex-wrap items-center gap-2"><button type="button" aria-label={"Resolver: "+blocker.title} disabled={resolving !== null} onClick={()=>openAuto(auto)} className={primary}>{resolving===auto?"A processar…":"Resolver"}</button>{link && <Link href={link.href} className="text-xs font-medium text-muted-foreground underline">Abrir módulo</Link>}</div>
            : link ? <Link href={link.href} aria-label={(optional?"Rever: ":"Resolver: ")+blocker.title} onClick={()=>invalidateSetupStateCache(escolaParam)} className={optional?"rounded-xl border border-border px-3 py-2 text-sm":primary}>{optional?"Rever":"Resolver"}</Link> : <span className="text-xs text-muted-foreground">Contacte a equipa KLASSE</span>)}
      </li>
    );
  };

  const body = loading ? <div role="status" aria-live="polite" className="space-y-2"><div className="h-4 w-40 animate-pulse rounded bg-muted" /><p className="text-sm text-muted-foreground">A carregar o estado da escola...</p></div>
    : error === "auth" ? <AuthRequiredNotice compact nextPath={href("/admin/configuracoes/sistema")} description="Inicie sessão novamente para continuar." />
    : error || !state ? <div className="space-y-3"><p role="alert" className="text-sm text-foreground">Não foi possível consultar o estado da escola.</p><button type="button" onClick={refresh} className="rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">Tentar novamente</button></div>
    : <div className="space-y-5" aria-live="polite">
        <section className="space-y-4 rounded-xl border border-border bg-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold text-foreground">{ready ? "Escola pronta a funcionar" : readinessReported ? "Há tarefas por concluir" : "Não foi possível verificar todas as áreas"}</h2>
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
        {state.next_action?.href && !state.onboarding_finalizado && !ready && sortedPending.length === 0 && !(state.next_action.key === "APPLY_PRESET" && state.badges?.curriculo_published_ok === true) && <Link href={href(state.next_action.href)} className="inline-flex items-center gap-2 rounded-xl border border-border px-4 py-2 text-sm font-medium">{state.next_action.label ?? "Continuar configuração"}<ArrowRight size={16} /></Link>}
        {sortedPending.length > 0 && <section className="space-y-3">
          <h3 className="text-base font-semibold text-foreground">O que falta configurar <span className="ml-1 text-sm font-normal text-muted-foreground">({sortedPending.length})</span></h3>
          <ul className="divide-y divide-border rounded-xl border border-border bg-card">{sortedPending.map((blocker,index)=>renderBlocker(blocker,index))}</ul>
        </section>}
        {ready && <p className="text-sm text-muted-foreground">Não há configurações obrigatórias por concluir.</p>}
        {showAcademic && <section aria-label="Acompanhamento académico" className="space-y-2 rounded-xl border border-border bg-card p-4">
          <h3 className="text-base font-semibold text-foreground">Acompanhamento académico {academic.length>0&&<span className="text-sm font-normal text-muted-foreground">({academic.length})</span>}</h3>
          <p className="text-sm text-muted-foreground">Actividades do ano lectivo. Não fazem parte da configuração inicial.</p>
          {academic.length>0?<ul className="divide-y divide-border">{academic.map((blocker,index)=>renderBlocker(blocker,index,true))}</ul>:<p className="text-sm text-muted-foreground">{academicReported?"Nenhuma avaliação publicada por confirmar neste momento.":"Acompanhamento por verificar."}</p>}
        </section>}
        {advisory.length > 0 && <details className="rounded-xl border border-border bg-card p-4"><summary className="cursor-pointer text-sm font-semibold">Sugestões opcionais ({advisory.length})</summary><ul className="mt-3 divide-y divide-border">{advisory.map((blocker,index)=>renderBlocker(blocker,index,true))}</ul></details>}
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

  const dialog = confirmAuto === "horarios" ? (
    <ModalShell open title="Preparar horários" onClose={()=>{if(!mutation.current){setConfirmAuto(null);setPlan(null);}}}
      footer={<div className="flex flex-wrap justify-end gap-2"><button type="button" disabled={preparing||!!resolving} onClick={()=>{setConfirmAuto(null);setPlan(null);}} className="rounded-xl border border-border px-3 py-2 text-sm">Fechar</button><button type="button" disabled={preparing||!!resolving} onClick={()=>void prepareHorarios()} className="rounded-xl border border-border px-3 py-2 text-sm">Preparar novamente</button><button type="button" disabled={preparing||!!resolving||!plan?.summary.prepared} onClick={()=>void resolve("horarios")} className="rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 disabled:opacity-50">{resolving?"A publicar…":"Gerar e publicar"}</button></div>}>
      <div className="space-y-3 text-sm">
        {preparing && <p role="status">A preparar os horários…</p>}
        {planError && <p role="alert" className="text-destructive">{planError}</p>}
        {plan && <><dl className="divide-y divide-border rounded-xl border border-border">{[["Turmas sem horário publicado",plan.summary.pending],["Com proposta de horário",plan.summary.prepared],["Sem proposta",plan.summary.review.length]].map(([label,value])=><div key={label} className="flex justify-between gap-3 p-3"><dt>{label}</dt><dd className="font-semibold tabular-nums">{value}</dd></div>)}</dl>{plan.summary.review.length>0&&<details><summary className="cursor-pointer font-medium">Turmas por rever</summary><ul className="mt-2 space-y-1">{plan.summary.review.map(t=><li key={t.id}>{t.nome}</li>)}</ul></details>}<Link href={href("/horarios/quadro")} className="text-sm underline">Abrir montador de horários</Link></>}
      </div>
    </ModalShell>
  ) : confirmAuto === "teachers" ? (
    <ConfirmDialog title="Atribuir professores automaticamente?" desc={conflictDescription} confirmLabel="Atribuir professores" onCancel={()=>setConfirmAuto(null)} onConfirm={()=>{setConfirmAuto(null);void resolve("teachers");}} />
  ) : null;

  const resolutionBody = contextual ? <ContextualResolution key={`${contextual.escolaId}:${contextual.code}`} kind={contextual.kind} code={contextual.code} escolaId={contextual.escolaId} year={contextual.year} expectedCount={contextual.code === "FINANCE_START_PENDING" ? readiness?.metrics?.matriculas_inicio_financeiro_pendente : contextual.code === "FINANCE_ZERO_PRICE_REVIEW" ? readiness?.metrics?.ofertas_preco_zero_revisao : readiness?.metrics?.ofertas_sem_preco} snapshot={readiness?.resolution} onSaved={refresh} onComplete={completeContextual} /> : null;
  const contextualBody = contextual ? <div className="space-y-3"><button type="button" onClick={closeContextual} className="rounded-xl border border-border px-3 py-2 text-sm">Voltar às pendências</button><h2 className="text-lg font-semibold">{contextual.title}</h2>{resolutionBody}</div> : null;
  if (embedded) return contextualBody ?? <>{body}{dialog}</>;
  return <ConfigSystemShell escolaId={escolaParam} title="Estado da escola" subtitle="Veja o que está pronto e o que ainda precisa de atenção." menuItems={buildConfigMenuItems(base)} showInternalMenu={false} saveDisabled>
    {contextualBody ?? <>{body}{dialog}</>}
  </ConfigSystemShell>;
}
