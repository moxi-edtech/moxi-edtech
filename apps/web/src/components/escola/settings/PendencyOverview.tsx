"use client";

import Link from "next/link";
import {
  BLOCKING_CRITERION_LABELS,
  SURFACE_ROLES,
  limitClassification,
  type PendencyPresentation,
} from "@/lib/config/hubStateConsolidation";

/**
 * Single canonical pendency panel for the hub. Same snapshot, same counts and
 * same grouping as Estado da escola; resolution opens in place via Assist.
 * Roles (David, 2026-12-15): Hub configures, Estado diagnoses, Assist
 * resolves in context. Advisory suggestions never block and can be deferred;
 * mandatory items name the ground on which they block.
 */
export function PendencyOverview({
  presentation,
  loading,
  primaryLabel,
  onPrimary,
  primaryHref,
  secondaryHref,
  secondaryLabel,
  secondaryTitle,
  showChecklist,
  onToggleChecklist,
}: {
  presentation: PendencyPresentation;
  loading?: boolean;
  primaryLabel?: string;
  onPrimary?: () => void;
  primaryHref?: string | null;
  /** Cross-surface link: Hub → Estado (diagnose), Estado → Hub (configure). */
  secondaryHref: string;
  secondaryLabel: string;
  secondaryTitle?: string;
  showChecklist?: boolean;
  onToggleChecklist?: () => void;
}) {
  const { counts, steps, areas } = presentation;
  const visibleGroups = presentation.groups.filter((group) => group.count > 0);
  const primaryClass =
    "inline-flex min-h-11 items-center justify-center rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 hover:brightness-95 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30";
  return (
    <section aria-label="Estado da configuração" className="rounded-xl border border-border bg-card p-5" aria-live="polite">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-foreground">{loading ? "A verificar a escola…" : presentation.headline}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {presentation.readOnly
              ? limitClassification("ano-em-consulta")?.reason
              : presentation.ready
                ? counts.sugestao > 0
                  ? "Não há configurações obrigatórias por concluir. As sugestões são opcionais e podes adiá-las."
                  : "Não há configurações obrigatórias por concluir."
                : counts.obrigatorio > 0
                  ? `${SURFACE_ROLES.assist.purpose} O Assist confirma cada resolução depois de reverificar.`
                  : "Ainda há áreas por confirmar antes de dizer que está tudo pronto."}
          </p>
          <div className="mt-3 flex flex-wrap gap-1.5">
            <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-medium text-foreground/80">
              Configuração académica: {loading ? "…" : `${steps.completed} de ${steps.total} etapas`}
            </span>
            {visibleGroups.map((group) => (
              <span
                key={group.key}
                title={group.detail}
                className={`rounded-full px-2.5 py-1 text-xs font-medium ${
                  group.key === "obrigatorio"
                    ? "bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-200"
                    : "bg-muted text-foreground/80"
                }`}
              >
                {group.label}: {group.count}
              </span>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5" aria-label="Áreas da escola">
            {areas.map((area) => {
              const status = area.ok === true ? "pronta" : area.ok === false ? "pendente" : "por verificar";
              return (
                <span
                  key={area.key}
                  aria-label={`${area.label}: ${status}`}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${
                    area.ok === true
                      ? "border-emerald/20 bg-emerald/10 text-foreground"
                      : area.ok === false
                        ? "border-amber-200 bg-amber-50 text-foreground dark:border-amber-500/30 dark:bg-amber-500/10"
                        : "border-border bg-muted text-muted-foreground"
                  }`}
                >
                  <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${area.ok === true ? "bg-emerald" : area.ok === false ? "bg-amber-500" : "bg-border"}`} />
                  {area.label} <span className="font-normal opacity-70">· {status}</span>
                </span>
              );
            })}
          </div>
          {counts.obrigatorio > 0 && (
            <details className="mt-3 text-sm">
              <summary className="min-h-11 cursor-pointer py-2 font-medium text-muted-foreground focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30">
                Ver o que vai ser resolvido ({counts.obrigatorio})
              </summary>
              <ul className="mt-1 space-y-1 text-muted-foreground">
                {presentation.blocking.map((finding, index) => (
                  <li key={(finding.item.code ?? finding.item.title ?? "pendencia") + index}>
                    <span className="font-medium text-foreground">{finding.item.title || "Tarefa por rever"}</span>
                    {finding.item.detail ? <> — {finding.item.detail}</> : null}
                    <span className="block text-xs">
                      {finding.criterion ? `${BLOCKING_CRITERION_LABELS[finding.criterion]}. ` : ""}
                      {finding.reason}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {presentation.suggestions.length > 0 && (
            <details className="mt-1 text-sm">
              <summary className="min-h-11 cursor-pointer py-2 font-medium text-muted-foreground focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30">
                Sugestões opcionais ({presentation.suggestions.length}) — podes adiar
              </summary>
              <ul className="mt-1 space-y-1 text-muted-foreground">
                {presentation.suggestions.map((finding, index) => (
                  <li key={(finding.item.code ?? finding.item.title ?? "sugestao") + index}>
                    <span className="font-medium text-foreground">{finding.item.title || "Sugestão por rever"}</span>
                    {finding.item.detail ? <> — {finding.item.detail}</> : null}
                    <span className="block text-xs">{finding.reason}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {onToggleChecklist && (
            <>
              <button
                type="button"
                onClick={onToggleChecklist}
                className="mt-1 min-h-11 text-xs font-semibold text-muted-foreground underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30"
              >
                {showChecklist ? "Ocultar etapas académicas" : "Ver etapas académicas"}
              </button>
              {showChecklist && (
                <div className="mt-2 grid gap-2 text-sm sm:grid-cols-2">
                  {steps.steps.map((step) => (
                    <div key={step.key} className={`flex items-center gap-2 rounded-xl border px-3 py-2 ${step.ok ? "border-emerald/20 bg-emerald/10 text-foreground" : "border-border bg-muted text-foreground/80"}`}>
                      <span className={`inline-block h-2 w-2 rounded-full ${step.ok ? "bg-emerald" : "bg-border"}`} aria-hidden="true" />
                      <span>{step.label}</span>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          {primaryLabel && onPrimary ? (
            <button type="button" onClick={onPrimary} className={primaryClass}>{primaryLabel}</button>
          ) : primaryLabel && primaryHref ? (
            <Link href={primaryHref} className={primaryClass}>{primaryLabel}</Link>
          ) : null}
          <Link
            href={secondaryHref}
            title={secondaryTitle}
            className="inline-flex min-h-11 items-center justify-center rounded-xl border border-border px-4 py-2 text-sm font-semibold text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30"
          >
            {secondaryLabel}
          </Link>
        </div>
      </div>
    </section>
  );
}
