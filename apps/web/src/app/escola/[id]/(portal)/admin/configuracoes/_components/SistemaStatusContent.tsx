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
  mergeSetupBlockers,
  operationalAreaStates,
  setupBlockerAreaLabel,
  setupBlockerOwner,
  setupBlockerSeverityLabel,
  setupStepSummary,
  sortSetupBlockers,
} from "@/lib/setupStateContract";
import AuthRequiredNotice from "@/components/escola/settings/AuthRequiredNotice";
import ConfigSystemShell from "@/components/escola/settings/ConfigSystemShell";
import { CONFIG_MODULES, configModulePath } from "@/lib/config/configModules";
import { CONFIG_MODULE_ICONS } from "@/components/escola/settings/configModuleIcons";
import ConfirmDialog from "@/components/escola/settings/ConfirmDialog";
import { buildConfigMenuItems } from "../_shared/menuItems";

type State = NonNullable<Awaited<ReturnType<typeof fetchSetupState>>["data"]>;
type Blocker = NonNullable<State["blockers"]>[number];
type Impact = { counts?: { alunos_afetados?: number; turmas_afetadas?: number; professores_afetados?: number } };

const STATUS_MODULES = CONFIG_MODULES.filter((module) => module.statusGrid);

export function SistemaStatusContent({ embedded = false }: { embedded?: boolean }) {
  const params = useParams() as { id?: string };
  const { escolaSlug } = useEscolaId();
  const escolaParam = escolaSlug || params?.id;
  const pathname = usePathname();
  if (!escolaParam) return <p className="text-sm text-muted-foreground">A identificar a escola...</p>;
  return <SchoolStatus key={escolaParam} escolaParam={escolaParam} pathname={pathname} embedded={embedded} />;
}

function SchoolStatus({ escolaParam, pathname, embedded }: { escolaParam: string; pathname: string | null; embedded: boolean }) {
  const [state, setState] = useState<State | null>(null);
  const [impact, setImpact] = useState<Impact | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<"auth" | "load" | null>(null);
  const [revision, setRevision] = useState(0);
  const [resolving, setResolving] = useState<"teachers" | "horarios" | null>(null);
  const [confirmAuto, setConfirmAuto] = useState<"teachers" | "horarios" | null>(null);
  const [showAllBlockers, setShowAllBlockers] = useState(false);
  const href = (path: string) => buildContextualPortalHref(escolaParam, path, pathname);
  const base = href("/admin/configuracoes");

  useEffect(() => {
    let active = true;
    const abort = new AbortController();
    setLoading(true);
    setError(null);
    setState(null);
    setImpact(null);
    async function load() {
      try {
        const result = await fetchSetupState(escolaParam);
        if (!active) return;
        if (!result.ok || !result.data) {
          setError(result.error === "UNAUTHORIZED" ? "auth" : "load");
          return;
        }
        setState(result.data);
        // The modal never displayed impact. Only the full page needs it.
        if (!embedded) {
          try {
            const response = await fetch(`/api/escola/${encodeURIComponent(escolaParam)}/admin/setup/impact`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({}),
              signal: abort.signal,
            });
            const json = await response.json().catch(() => null);
            if (active && response.ok && json?.ok) setImpact(json.data);
            if (active && response.status === 401) {
              setState(null);
              setError("auth");
            }
          } catch {
            // Impact is supplementary; never replace a valid readiness result.
          }
        }
      } catch {
        if (active) setError("load");
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => { active = false; abort.abort(); };
  }, [escolaParam, embedded, revision]);

  function refresh() {
    invalidateSetupStateCache(escolaParam);
    setRevision(value => value + 1);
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
  const summary = readiness?.summary;
  const ready = isSchoolOperational(readiness);
  const readinessReported = readiness?.ok === true;
  const stepSummary = setupStepSummary(state?.badges);
  const areas = operationalAreaStates(readiness);
  const sortedPending = sortSetupBlockers(mergeSetupBlockers(state?.blockers, readiness?.blockers));
  const visiblePending = showAllBlockers ? sortedPending : sortedPending.slice(0, 3);
  const moduleBadges: Record<string, boolean | undefined> = {
    calendario: Boolean(state?.badges?.ano_letivo_ok && state?.badges?.periodos_ok),
    avaliacao: state?.badges?.avaliacao_ok === true,
    turmas: state?.badges?.turmas_ok === true && state?.badges?.curriculo_published_ok === true,
    financeiro: summary?.financeiro_ok === true,
  };

  const conflictDescription = (() => {
    if (!confirmAuto) return "";
    const counts = impact?.counts;
    const parts: string[] = [];
    if (confirmAuto === "teachers") {
      if (typeof counts?.professores_afetados === "number") parts.push(`${counts.professores_afetados} professor(es)`);
      if (typeof counts?.turmas_afetadas === "number") parts.push(`${counts.turmas_afetadas} turma(s)`);
      const impactText = parts.length ? ` Impacto estimado: ${parts.join(" e ")}.` : "";
      return `Vai vincular professores às disciplinas das turmas existentes.${impactText} Confirme apenas se a estrutura de turmas e disciplinas estiver correcta.`;
    }
    if (typeof counts?.turmas_afetadas === "number") parts.push(`${counts.turmas_afetadas} turma(s)`);
    const impactText = parts.length ? ` Impacto estimado: ${parts.join(" e ")}.` : "";
    return `Vai gerar e publicar o quadro de horários das turmas que ainda não têm versão publicada.${impactText} A revisão humana continua recomendada.`;
  })();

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
    const severityLabel = setupBlockerSeverityLabel(blocker.severity);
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
              {severityLabel && <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-foreground/80">{severityLabel}</span>}
              <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${owner === "klasse" ? "bg-klasse-gold/15 text-foreground" : "bg-emerald/10 text-foreground"}`}>
                {owner === "klasse" ? "Equipa KLASSE" : "Escola"}
              </span>
            </div>
            {blocker.detail && <p className="mt-1 text-sm text-muted-foreground">{blocker.detail}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {link && <Link href={link.href} className="inline-flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm font-medium">{link.label}<ArrowRight size={16} /></Link>}
            {auto && <button type="button" disabled={resolving !== null} onClick={() => setConfirmAuto(auto)} className="rounded-xl border border-border px-3 py-2 text-sm font-medium disabled:opacity-50">{resolving === auto ? "A processar..." : auto === "teachers" ? "Auto-atribuir professores" : "Auto-gerar horários"}</button>}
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
            <h2 className="text-lg font-semibold text-foreground">{ready ? "Pronta a operar" : readinessReported ? "Operação por concluir" : "Estado operacional indisponível"}</h2>
            <span className="rounded-full bg-muted px-3 py-1 text-xs font-medium text-foreground/80">
              Configuração: {stepSummary.completed} de {stepSummary.total} passos
            </span>
          </div>
          <ol aria-label="Passos da configuração académica" className="grid grid-cols-5 gap-1.5">
            {stepSummary.steps.map((step) => (
              <li key={step.key}>
                <div className={`h-2 rounded-full ${step.ok ? "bg-klasse-green" : "bg-muted"}`} />
                <p className={`mt-1.5 text-[11px] leading-tight ${step.ok ? "text-foreground" : "text-muted-foreground"}`}>{step.label}</p>
              </li>
            ))}
          </ol>
          <div>
            <p className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground">Operação</p>
            <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-5">
              {areas.map((area) => {
                const status = area.ok === true ? "Pronta" : area.ok === false ? "Pendente" : "Sem dados";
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
        {state.next_action?.href && !ready && <Link href={href(state.next_action.href)} className="inline-flex items-center gap-2 rounded-xl border border-border px-4 py-2 text-sm font-medium">{state.next_action.label ?? "Continuar configuração"}<ArrowRight size={16} /></Link>}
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
        <section className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {STATUS_MODULES.map(mod => {
            const Icon = CONFIG_MODULE_ICONS[mod.icon];
            const done = mod.statusKey ? moduleBadges[mod.statusKey] : undefined;
            return <Link key={mod.id} href={href(configModulePath(mod))} className="flex items-start gap-3 rounded-xl border border-border p-4 hover:border-klasse-gold/50">
              <Icon size={20} className="mt-0.5 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{mod.label}</p>
                <p className="text-xs text-muted-foreground">{mod.description}</p>
                {done !== undefined && <p className="mt-1 text-xs text-muted-foreground">{done ? "Configurado" : "Por configurar"}</p>}
              </div>
              <ArrowRight size={16} className="mt-0.5 shrink-0 text-muted-foreground" />
            </Link>;
          })}
        </section>
      </div>;

  const dialog = confirmAuto ? (
    <ConfirmDialog
      title={confirmAuto === "teachers" ? "Auto-atribuir professores?" : "Auto-gerar e publicar horários?"}
      desc={conflictDescription}
      confirmLabel={confirmAuto === "teachers" ? "Auto-atribuir professores" : "Auto-gerar horários"}
      onCancel={() => setConfirmAuto(null)}
      onConfirm={() => {
        const action = confirmAuto;
        setConfirmAuto(null);
        void resolve(action);
      }}
    />
  ) : null;

  if (embedded) return <>{body}{dialog}</>;
  return <ConfigSystemShell escolaId={escolaParam} title="Estado da escola" subtitle="Configuração académica e pendências operacionais." menuItems={buildConfigMenuItems(base)} showInternalMenu={false} nextHref={`${base}/calendario`} testHref={`${base}/sandbox`} saveDisabled
    impact={{ alunos: impact?.counts?.alunos_afetados, turmas: impact?.counts?.turmas_afetadas, professores: impact?.counts?.professores_afetados }}>
    {body}
    {dialog}
  </ConfigSystemShell>;
}
