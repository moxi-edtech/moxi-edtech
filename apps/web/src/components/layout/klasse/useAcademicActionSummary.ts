"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { academicDecisionQuery, isActionCount, type ActionPortal, type AcademicActionCounts } from "@/lib/portal-actions/academic";

const POLL_MS = 120_000;
type State = { scope: string; counts: AcademicActionCounts | null; denied: boolean; forbidden?: boolean; loading: boolean };
type ContextValue = {
  managed: boolean;
  school: string | null;
  userId: string | null;
  scope: string | null;
  counts: AcademicActionCounts | null;
  denied: boolean;
  forbidden: boolean;
  loading: boolean;
  refresh: () => void;
};
export const AcademicActionContext = createContext<ContextValue | null>(null);
export const useSharedAcademicActions = () => useContext(AcademicActionContext);

export function useAcademicActionSummary(school: string | null, actor: string | null, portal: ActionPortal | null): ContextValue {
  const managed = portal === "admin" || portal === "operacoes";
  const scope = portal && school && actor ? JSON.stringify([school, actor, portal]) : null;
  const [state, setState] = useState<State | null>(null);
  const refreshRef = useRef<() => void>(() => {});
  const refresh = useCallback(() => refreshRef.current(), []);

  useEffect(() => {
    if (!scope || !school || !actor || !portal) return;
    let disposed = false;
    let inFlight: AbortController | null = null;
    let queued = false;
    let retryAfter = 0;
    let failures = 0;
    let last = 0;
    let decisionTimer: number | null = null;
    const endpoint = "/api/portal-actions/academic?" + academicDecisionQuery(school, actor).toString() + "&portal=" + portal;
    const load = async (force = false) => {
      const now = Date.now();
      if (disposed || document.visibilityState !== "visible" || !navigator.onLine || now < retryAfter) return;
      if (inFlight) { if (force) queued = true; return; }
      if (!force && now - last < POLL_MS) return;
      last = now;
      const controller = new AbortController();
      inFlight = controller;
      const deadline = window.setTimeout(() => controller.abort(), 15_000);
      try {
        const response = await fetch(endpoint, { cache: "no-store", signal: controller.signal });
        if (disposed) return;
        if (controller.signal.aborted) throw new Error("UNAVAILABLE");
        if (response.status === 401 || response.status === 403) {
          retryAfter = Date.now() + 300_000;
          setState({ scope, counts: null, denied: true, forbidden: true, loading: false });
          return;
        }
        const payload = await response.json();
        if (!response.ok || payload?.ok !== true || payload.userId !== actor ||
            typeof payload.escolaId !== "string" ||
            !(payload.reabertura === null || isActionCount(payload.reabertura)) ||
            !(payload.planos === null || isActionCount(payload.planos)) ||
            ![payload.documentos, payload.provas, payload.fechos].every(value => value === null || isActionCount(value)) ||
            typeof payload.academicAuthorized !== "boolean" || typeof payload.examAuthorized !== "boolean") throw new Error("UNAVAILABLE");
        if (disposed) return;
        if (controller.signal.aborted) throw new Error("UNAVAILABLE");
        failures = 0;
        retryAfter = 0;
        setState({ scope, counts: { escolaId: payload.escolaId, userId: actor, reabertura: payload.reabertura, planos: payload.planos, documentos: payload.documentos, provas: payload.provas, fechos: payload.fechos, academicAuthorized: payload.academicAuthorized, examAuthorized: payload.examAuthorized }, denied: managed && !payload.academicAuthorized, loading: false });
      } catch {
        if (disposed) return;
        failures++;
        retryAfter = Date.now() + Math.min(300_000, 60_000 * 2 ** Math.min(failures - 1, 3));
        setState({ scope, counts: null, denied: false, loading: false });
      } finally {
        window.clearTimeout(deadline);
        inFlight = null;
        if (queued && !disposed) { queued = false; void load(true); }
      }
    };
    const onVisible = () => { if (document.visibilityState === "visible") void load(); };
    const onDecision = () => {
      if (decisionTimer !== null) window.clearTimeout(decisionTimer);
      decisionTimer = window.setTimeout(() => { decisionTimer = null; void load(true); }, 250);
    };
    refreshRef.current = onDecision;
    setState({ scope, counts: null, denied: false, loading: true });
    void load();
    const timer = window.setInterval(onVisible, POLL_MS);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    window.addEventListener("online", onVisible);
    window.addEventListener("klasse:reabertura-atualizada", onDecision);
    window.addEventListener("klasse:plano-aula-atualizado", onDecision);
    window.addEventListener("klasse:portal-decision-updated", onDecision);
    return () => {
      disposed = true;
      refreshRef.current = () => {};
      inFlight?.abort();
      if (decisionTimer !== null) window.clearTimeout(decisionTimer);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
      window.removeEventListener("online", onVisible);
      window.removeEventListener("klasse:reabertura-atualizada", onDecision);
      window.removeEventListener("klasse:plano-aula-atualizado", onDecision);
      window.removeEventListener("klasse:portal-decision-updated", onDecision);
    };
  }, [scope, school, actor, portal, managed]);

  const current = scope && state?.scope === scope ? state : null;
  return { managed, school, userId: actor, scope, counts: current?.counts ?? null, denied: current?.denied ?? false, forbidden: current?.forbidden ?? false, loading: Boolean(portal) && (!current || current.loading), refresh };
}
