"use client";

import { useEffect, useState } from "react";
import { useParams, usePathname } from "next/navigation";
import Link from "next/link";
import { AlertTriangle, ArrowRight } from "lucide-react";
import { toast } from "sonner";
import { useEscolaId } from "@/hooks/useEscolaId";
import { buildContextualPortalHref } from "@/lib/navigation";
import { fetchSetupState, invalidateSetupStateCache, getOperationalBlockerLink } from "@/lib/setupStateClient";
import {
  groupSetupBlockersByArea,
  isSchoolOperational,
  schoolStatusFindings,
  operationalAreaStates,
  setupBlockerAreaLabel,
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

const STATUS_MODULES = CONFIG_MODULES.filter((module) => module.statusGrid);

export function SistemaStatusContent({ embedded = false }: { embedded?: boolean }) {
  const params = useParams() as { id?: string };
  const { escolaSlug } = useEscolaId();
  const escolaParam = params?.id && params.id !== "null" ? params.id : escolaSlug;
  const pathname = usePathname();
  if (!escolaParam) return <p className="text-sm text-muted-foreground">A identificar a escola...</p>;
  return <SchoolStatus key={escolaParam} escolaParam={escolaParam} pathname={pathname} embedded={embedded} />;
}

function SchoolStatus({ escolaParam, pathname, embedded }: { escolaParam: string; pathname: string | null; embedded: boolean }) {
  const [state, setState] = useState<State | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<"auth" | "load" | null>(null);
  const [revision, setRevision] = useState(0);
  const [resolving, setResolving] = useState<"teachers" | "horarios" | null>(null);
  const [confirmAuto, setConfirmAuto] = useState<"teachers" | "horarios" | null>(null);
  const [contextual, setContextual] = useState<{ kind: ResolutionKind; code?: string; title: string; escolaId: string } | null>(null);
  const [showAllBlockers, setShowAllBlockers] = useState(false);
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
    setRevision(value => value + 1);
  }

  function closeContextual() {
    setContextual(null);
    refresh();
  }

  async function resolve(action: "teachers" | "horarios") {
    if (resolving) return;
    setResolving(action);
    try {
      const response = await fetch(`/api/escola/${encodeURIComponent(escolaParam)}/admin/setup/auto-resolve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const json = await response.json().catch(() => null);
      if (!response.ok || !json?.ok) {
        toast.error(json?.error || "Não foi possível concluir a operação.");
        return;
      }
      toast.success(typeof json?.message === "string" ? json.message : "Operação concluída. A actualizar o estado.");
      refresh();
    } catch {
      toast.error("Não foi possível concluir a operação.");
    } finally {
      setResolving(null);
    }
  }

  const readiness = state?.operational_readiness;
  const { pending: sortedPending, advisory } = schoolStatusFindings(state?.badges, state?.blockers, readiness);
  const ready = isSchoolOperational(readiness) && sortedPending.length === 0;
  const readinessReported = readiness?.ok === true;
  const stepSummary = setupStepSummary(state?.badges);
  const areas = operationalAreaStates(readiness);
  const visiblePending = showAllBlockers ? sortedPending : sortedPending.slice(0, 3);
  const conflictDescription = confirmAuto === "teachers"
    ? "Vai distribuir professores pelas disciplinas das turmas."
    : "Vai gerar e publicar os horários das turmas que ainda não têm versão publicada.";

  const renderBlocker = (blocker: Blocker, index: number, showArea: boolean) => {
    const action = getOperationalBlockerLink(escolaParam, blocker, pathname);
    const existingAuto = state?.blockers?.some(item => item.code === blocker.code);
    const auto = existingAuto && blocker.code === "TEACHER_ASSIGNMENT_INCONSISTENCY"
      ? "teachers"
      : existingAuto && blocker.code === "HORARIOS_PUBLISH_MISSING"
        ? "horarios"
        : null;
    const link = action?.href !== href("/admin/configuracoes/sistema") ? action : null;
    const owner = setupBlockerOwner(blocker);
    const candidate = owner === "escola" ? contextualResolution(blocker.code) : null;
    const kind = candidate === "academic" && state?.onboarding_finalizado ? null : candidate;
    const targetId = state?.escola_id;
    return (
      <div key={blocker.code ? blocker.code + ":" + index : index} className="rounded-xl border border-border p-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <p className="text-sm font-medium">{blocker.title}</p>
              {showArea && (
                <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                  {setupBlockerAreaLabel(blocker.area)}
                </span>
              )}
              <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${owner === "klasse" ? "bg-klasse-gold/15 text-foreground" : "bg-emerald/10 text-foreground"}`}>
                {owner === "klasse" ? "Equipa KLASSE" : "Escola"}
              </span>
            </div>
            {blocker.detail && <p className="mt-1 text-sm text-muted-foreground">{blocker.detail}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {kind && targetId ? <button type="button" onClick={()=>setContextual({kind,code:blocker.code,title:blocker.title || "Resolver pendência",escolaId:targetId})} className="rounded-xl bg-klasse-gold px-3 py-2 text-sm font-semibold text-klasse-gold-900 hover:brightness-95">Resolver</button> : link && <Link href={link.href} className="inline-flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm font-medium">{link.label}<ArrowRight size={16} /></Link>}
            {auto && <button type="button" disabled={resolving !== null} onClick={() => setConfirmAuto(auto)} className="rounded-xl border border-border px-3 py-2 text-sm font-medium disabled:opacity-50">{resolving === auto ? "A processar..." : auto === "teachers" ? "Atribuir professores automaticamente" : "Gerar horários automaticamente"}</button>}
            {!link && !auto && owner === "klasse" && <span className="text-xs text-muted-foreground">Acção da equipa KLASSE</span>}
          </div>
        </div>
      </div>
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
        {state.next_action?.href && !ready && sortedPending.length === 0 && !(state.next_action.key === "APPLY_PRESET" && state.badges?.curriculo_published_ok === true) && <Link href={href(state.next_action.href)} className="inline-flex items-center gap-2 rounded-xl border border-border px-4 py-2 text-sm font-medium">{state.next_action.label ?? "Continuar configuração"}<ArrowRight size={16} /></Link>}
        {sortedPending.length > 0 && <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-sm font-semibold"><AlertTriangle size={16} className="text-amber-600" /> Pendências <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-foreground/80">{sortedPending.length}</span></h3>
            {sortedPending.length > 3 && (
              <button type="button" onClick={() => setShowAllBlockers((value) => !value)} className="text-xs font-semibold text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
                {showAllBlockers ? "Mostrar menos" : `Ver todas (${sortedPending.length})`}
              </button>
            )}
          </div>
          {showAllBlockers
            ? groupSetupBlockersByArea(sortedPending).map((group) => (
                <div key={group.area} className="space-y-2">
                  <p className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground">{group.label}</p>
                  {group.items.map((blocker, index) => renderBlocker(blocker, index, false))}
                </div>
              ))
            : visiblePending.map((blocker, index) => renderBlocker(blocker, index, true))}
        </section>}
        {advisory.length > 0 && <details className="rounded-xl border border-border bg-card p-4"><summary className="cursor-pointer text-sm font-semibold">Sugestões opcionais ({advisory.length})</summary><div className="mt-3 space-y-2">{advisory.map((blocker,index)=>renderBlocker(blocker,index,false))}</div><p className="mt-2 text-xs text-muted-foreground">Estas sugestões não impedem o funcionamento da escola.</p></details>}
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

  const dialog = confirmAuto ? (
    <ConfirmDialog
      title={confirmAuto === "teachers" ? "Atribuir professores automaticamente?" : "Gerar e publicar horários?"}
      desc={conflictDescription}
      confirmLabel={confirmAuto === "teachers" ? "Atribuir professores automaticamente" : "Gerar horários automaticamente"}
      onCancel={() => setConfirmAuto(null)}
      onConfirm={() => {
        const action = confirmAuto;
        setConfirmAuto(null);
        void resolve(action);
      }}
    />
  ) : null;

  const resolutionBody = contextual ? <ContextualResolution key={`${contextual.escolaId}:${contextual.code}`} kind={contextual.kind} code={contextual.code} escolaId={contextual.escolaId} onSaved={refresh} onComplete={closeContextual} /> : null;
  if (embedded) return contextual ? <div className="space-y-3"><button type="button" onClick={closeContextual} className="rounded-xl border border-border px-3 py-2 text-sm">Voltar às pendências</button><h2 className="text-lg font-semibold">{contextual.title}</h2>{resolutionBody}</div> : <>{body}{dialog}</>;
  const resolutionModal = contextual ? <ModalShell open title={contextual.title} size="wide" mobileFullscreen onClose={closeContextual}>{resolutionBody}</ModalShell> : null;
  return <ConfigSystemShell escolaId={escolaParam} title="Estado da escola" subtitle="Veja o que está pronto e o que ainda precisa de atenção." menuItems={buildConfigMenuItems(base)} showInternalMenu={false} saveDisabled>
    {body}
    {dialog}
    {resolutionModal}
  </ConfigSystemShell>;
}
