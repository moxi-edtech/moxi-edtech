"use client";

/**
 * KLASSE Assist presentation layer.
 *
 * Every component here receives facts from an existing contract through
 * props and reports intent through callbacks. Nothing in this file reads
 * readiness, checks permissions, stores preferences or runs an operation:
 * resolution stays where the person already is, in the current context.
 *
 * Modality criteria (policy lives in setupContextualResolution; this file
 * only renders the chosen modality):
 * - ambient: spontaneous, non-urgent suggestion; never takes focus.
 * - popover: one short, anchored choice next to its control, explicit
 *   submit, unambiguous scope (today: the general re-enrolment fee when the
 *   catalogue entry is active and unambiguous, plus explanatory popovers).
 * - modal: bounded domain form needing confirmation (prices, banking).
 * - workspace: several entities/steps or high risk (teachers, timetables,
 *   calendar, curriculum, evaluation, academic, financial start).
 * - inline: NO current case. A resolver is not mapped to inline by quota:
 *   it would need a single low-risk, reversible field whose form already is
 *   the content on screen, with explicit submit and host revalidation —
 *   e.g. confirming one already-visible non-financial setting in place.
 *   InlineServicePriceResolution exists but has no consumer since the fee
 *   moved to popover; do not wire it (or any inline case) without that
 *   criterion being met and homologated.
 */

import {
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Check, ChevronLeft, ChevronRight, Loader2, X } from "lucide-react";
import {
  assistQueueLabel,
  assistQueueProgress,
  assistRemainingLabel,
  type AssistEvidenceItem,
  type AssistImpact,
  type AssistQueueState,
} from "@/lib/assist-experience";

const primaryButton =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 transition hover:brightness-95 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 disabled:opacity-50 motion-reduce:transition-none";
const quietButton =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-border px-4 py-2 text-sm font-medium text-foreground transition hover:bg-muted focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 disabled:opacity-50 motion-reduce:transition-none";
const textButton =
  "inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl px-2 text-sm font-medium text-muted-foreground transition hover:text-foreground focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 disabled:opacity-50 motion-reduce:transition-none";

/** Calm loading state that announces itself without stealing focus. */
export function AssistLoading({ message = "A verificar…" }: { message?: string }) {
  return (
    <p role="status" aria-live="polite" className="flex items-center gap-2 text-sm text-muted-foreground">
      <Loader2 size={16} aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
      {message}
    </p>
  );
}

/** Error state with a way forward, in the school's language. */
export function AssistErrorState({
  message,
  onRetry,
  retryLabel = "Tentar novamente",
}: {
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
}) {
  return (
    <div className="space-y-3">
      <p role="alert" className="text-sm text-foreground">{message}</p>
      {onRetry ? (
        <button type="button" className={quietButton} onClick={onRetry}>
          {retryLabel}
        </button>
      ) : null}
    </div>
  );
}

/**
 * Factual evidence behind a finding, collapsed until asked for.
 * The label is always «Ver detalhes»: one predictable place to check
 * why something is being shown.
 */
export function AssistEvidence({
  items,
  intro,
}: {
  items: readonly AssistEvidenceItem[];
  intro?: string;
}) {
  if (!items.length && !intro) return null;
  return (
    <details className="group text-sm">
      <summary className="inline-flex min-h-11 cursor-pointer list-none items-center rounded-xl px-1 font-medium text-muted-foreground transition hover:text-foreground focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 motion-reduce:transition-none [&::-webkit-details-marker]:hidden">
        Ver detalhes
      </summary>
      <div className="space-y-2 pb-1 pl-1">
        {intro ? <p className="text-muted-foreground">{intro}</p> : null}
        {items.length ? (
          <dl className="space-y-1.5">
            {items.map((item) => (
              <div key={item.label} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
                <dt className="min-w-0 break-words text-muted-foreground">{item.label}</dt>
                <dd className="min-w-0 break-words text-right font-medium text-foreground">{item.value}</dd>
              </div>
            ))}
          </dl>
        ) : null}
      </div>
    </details>
  );
}

/**
 * What will change, shown before saving: scope, before → after per field,
 * and the classes/courses the snapshot still lists as pending.
 */
export function AssistImpactPreview({ impact, pendingIntro = "Estas classes e cursos continuam na lista de pendências:" }: { impact: AssistImpact; pendingIntro?: string }) {
  if (!impact.changes.length && !impact.scope && !impact.note) return null;
  return (
    <div role="group" className="space-y-2 border-t border-border pt-3" aria-label="O que vai mudar">
      {impact.scope ? <p className="text-sm font-medium text-foreground">{impact.scope}</p> : null}
      {impact.changes.map((change) => (
        <div
          key={change.label}
          className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-sm"
        >
          <span className="min-w-0 break-words">{change.label}</span>
          <span className="min-w-0 break-words text-right text-muted-foreground">
            {change.before} <span aria-hidden="true">→</span>
            <span className="sr-only">passa para</span>{" "}
            <span className="font-medium text-foreground">{change.after}</span>
          </span>
        </div>
      ))}
      {impact.pendingLabels?.length ? (
        <AssistEvidence
          intro={pendingIntro}
          items={impact.pendingLabels.map((label) => ({ label, value: "Por concluir" }))}
        />
      ) : null}
      {impact.note ? <p className="text-sm text-muted-foreground">{impact.note}</p> : null}
    </div>
  );
}

/**
 * Confirmation shown only after the existing host has revalidated.
 * It states what was confirmed and what remains; it never claims a
 * resolution the revalidation did not prove.
 */
export function AssistConfirmation({
  message,
  evidence,
  evidenceIntro = "Estas classes e cursos já não constam das pendências na nova verificação:",
  remaining,
  primaryLabel,
  onPrimary,
  secondaryLabel,
  onSecondary,
}: {
  message: string;
  evidence?: readonly string[];
  evidenceIntro?: string;
  remaining?: number;
  primaryLabel?: string;
  onPrimary?: () => void;
  secondaryLabel?: string;
  onSecondary?: () => void;
}) {
  return (
    <div className="space-y-4">
      <div role="status" aria-live="polite" className="space-y-2">
        <p className="flex items-start gap-2 text-sm text-foreground">
          <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-klasse-green/15 text-klasse-green">
            <Check size={14} aria-hidden="true" />
          </span>
          <span className="min-w-0 break-words">{message}</span>
        </p>
        {typeof remaining === "number" ? (
          <p className="pl-7 text-sm text-muted-foreground">{assistRemainingLabel(remaining)}</p>
        ) : null}
      </div>
      {evidence?.length ? (
        <div className="pl-7">
          <AssistEvidence
            intro={evidenceIntro}
            items={evidence.map((label) => ({ label, value: "Confirmado" }))}
          />
        </div>
      ) : null}
      {primaryLabel || secondaryLabel ? (
        <div className="flex flex-wrap justify-end gap-2">
          {secondaryLabel && onSecondary ? (
            <button type="button" className={quietButton} onClick={onSecondary}>
              {secondaryLabel}
            </button>
          ) : null}
          {primaryLabel && onPrimary ? (
            <button type="button" className={primaryButton} onClick={onPrimary}>
              {primaryLabel}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Queue header: where the person is in the list, with previous/next and
 * defer as presentation intent. Advancing revalidates in the host; this
 * header never decides that an item is resolved.
 */
export function AssistQueueHeader({
  queue,
  onPrevious,
  onNext,
  onDefer,
  busy = false,
  nextLabel = "Pendência seguinte",
}: {
  queue: AssistQueueState;
  onPrevious?: () => void;
  onNext?: () => void;
  onDefer?: () => void;
  busy?: boolean;
  /** Name the side effect when advancing also defers the current item. */
  nextLabel?: string;
}) {
  if (queue.total <= 1) return null;
  const progress = assistQueueProgress(queue);
  return (
    <div role="group" className="space-y-2" aria-label="Progresso das pendências">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p role="status" aria-live="polite" className="text-sm text-muted-foreground">
          Pendência {assistQueueLabel(queue)}
          {queue.resolved > 0
            ? queue.resolved === 1
              ? " · 1 já resolvida"
              : ` · ${queue.resolved} já resolvidas`
            : ""}
        </p>
        <div className="flex items-center gap-1">
          {onDefer ? (
            <button type="button" className={textButton} onClick={onDefer} disabled={busy}>
              Mais tarde
            </button>
          ) : null}
          <button
            type="button"
            className={textButton}
            onClick={onPrevious}
            disabled={busy || !onPrevious}
            aria-label="Pendência anterior"
          >
            <ChevronLeft size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={textButton}
            onClick={onNext}
            disabled={busy || !onNext}
            aria-label={nextLabel}
          >
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        </div>
      </div>
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={queue.total}
        aria-valuenow={queue.resolved}
        aria-label={`${queue.resolved} de ${queue.total} pendências resolvidas`}
        className="h-1.5 overflow-hidden rounded-full bg-muted"
      >
        <div
          className="h-full rounded-full bg-klasse-green transition-[width] duration-200 motion-reduce:transition-none"
          style={{ width: `${progress}%` }}
        />
      </div>
    </div>
  );
}

/**
 * Small anchored panel for a short choice, next to the control it belongs
 * to. Opens only on request, closes with Escape or an outside press, and
 * returns focus to the trigger. On narrow screens it becomes a full-width
 * panel under the trigger instead of a floating card.
 */
export function AssistPopover({
  label,
  children,
  align = "start",
  onBeforeClose,
  autoFocusFirst = false,
  onOpenChange,
}: {
  label: string;
  children: ReactNode;
  align?: "start" | "end";
  /** Return false to keep the panel open (dirty form / saving). */
  onBeforeClose?: () => boolean;
  autoFocusFirst?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [open, setOpenState] = useState(false);
  const [blockedClose, setBlockedClose] = useState(false);
  // The Escape/outside-press listeners are bound once per open; they must
  // consult the latest guard (dirty/saving), not the one from opening.
  const beforeCloseRef = useRef(onBeforeClose);
  useEffect(() => { beforeCloseRef.current = onBeforeClose; }, [onBeforeClose]);
  const [effectiveAlign, setEffectiveAlign] = useState(align);
  const [panelShift, setPanelShift] = useState(0);
  const setOpen = (next: boolean, returnFocus = true) => {
    if (!next && beforeCloseRef.current && !beforeCloseRef.current()) { setBlockedClose(true); return; }
    setBlockedClose(false);
    setOpenState(next);
    onOpenChange?.(next);
    // Return focus on Escape/close-button/toggle, but never steal it back
    // when the person pressed somewhere else to dismiss the panel.
    if (!next && returnFocus) triggerRef.current?.focus({ preventScroll: true });
  };
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && !panelRef.current?.contains(target) && !triggerRef.current?.contains(target)) {
        setOpen(false, false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  useEffect(() => {
    if (open && autoFocusFirst) {
      panelRef.current?.querySelector<HTMLElement>("input,textarea,select")?.focus({ preventScroll: true });
    }
  }, [open, autoFocusFirst]);

  return (
    <span className="relative inline-block max-w-full">
      <button
        ref={triggerRef}
        type="button"
        className={`${quietButton} max-w-full`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => {
          if (!open && triggerRef.current) {
            const rect = triggerRef.current.getBoundingClientRect();
            const panelWidth = Math.min(352, window.innerWidth - 32);
            // Neither anchor fits every trigger position on a narrow
            // screen, so clamp the panel inside the viewport with a shift.
            const anchoredLeft = align === "end" ? rect.right - panelWidth : rect.left;
            const clampedLeft = Math.min(Math.max(anchoredLeft, 16), Math.max(16, window.innerWidth - 16 - panelWidth));
            setEffectiveAlign(align);
            setPanelShift(clampedLeft - anchoredLeft);
          }
          setOpen(!open);
        }}
      >
        {label}
      </button>
      {open ? (
        <div
          ref={panelRef}
          id={panelId}
          role="dialog"
          aria-label={label}
          style={panelShift ? { transform: `translateX(${panelShift}px)` } : undefined}
          className={`absolute top-[calc(100%+0.5rem)] z-40 max-h-[min(70dvh,36rem)] w-[min(22rem,calc(100vw-2rem))] overflow-y-auto overscroll-contain rounded-xl border border-border bg-card p-4 text-sm text-foreground shadow-lg ${
            effectiveAlign === "end" ? "right-0" : "left-0"
          }`}
        >
          <div className="mb-2 flex items-start justify-between gap-3">
            <p className="font-medium">{label}</p>
            <button
              type="button"
              className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl text-muted-foreground transition hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 motion-reduce:transition-none"
              aria-label="Fechar"
              onClick={() => setOpen(false)}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
          {children}
          {blockedClose ? <p role="status" className="mt-2 text-sm text-muted-foreground">Guarde ou limpe o valor antes de fechar.</p> : null}
        </div>
      ) : null}
    </span>
  );
}

/**
 * Discreet spontaneous suggestion. It never takes focus: the person can
 * keep working, act on it here, or leave it for later.
 */
export function AssistSuggestion({
  title,
  detail,
  actionLabel,
  onAction,
  onDefer,
}: {
  title: string;
  detail?: string;
  actionLabel?: string;
  onAction?: () => void;
  onDefer: () => void;
}) {
  return (
    <div className="pointer-events-auto relative w-full max-w-sm rounded-xl border border-border bg-card p-4 text-foreground shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div role="status" className="min-w-0 space-y-1">
          <p className="text-xs font-medium text-muted-foreground">Sugestão</p>
          <p className="break-words text-sm leading-relaxed">{detail || title}</p>
        </div>
        <button
          type="button"
          onClick={onDefer}
          aria-label="Adiar sugestão"
          className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl text-muted-foreground transition hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 motion-reduce:transition-none"
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
        <button type="button" onClick={onDefer} className={textButton}>
          Mais tarde
        </button>
        {actionLabel && onAction ? (
          <button type="button" onClick={onAction} className={primaryButton}>
            {actionLabel}
          </button>
        ) : null}
      </div>
    </div>
  );
}
