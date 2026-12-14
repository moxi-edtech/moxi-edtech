"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSharedAcademicActions } from "../klasse/useAcademicActionSummary";

type AulaResponse = { ok: boolean; items?: Array<{ status: string | null }>; summary?: Record<string, number> };
type CountResponse = { ok: boolean; items?: unknown[]; total?: number };

export type OperacoesPendencias = {
  aulasAguardando: number;
  aulasAndamento: number;
  relatoriosRecebidos: number;
  planosRevisao: number;
  reaberturasNotas: number;
};

const EMPTY: OperacoesPendencias = {
  aulasAguardando: 0,
  aulasAndamento: 0,
  relatoriosRecebidos: 0,
  planosRevisao: 0,
  reaberturasNotas: 0,
};

const POLL_MS = 120_000;

export function todayInLuanda() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Luanda",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

/**
 * Contadores operacionais partilhados pela faixa de pendências e pelos modais.
 * Uma só fonte de polling: quem consome o hook não repete os pedidos.
 */
export function useOperacoesPendencias({ onlyReopen = false, escolaId, academicOnly = false, academicPanels }: { onlyReopen?: boolean; escolaId?: string; academicOnly?: boolean; academicPanels?: {planos:boolean;reabertura:boolean;aulas?:boolean} } = {}) {
  const shared = useSharedAcademicActions();
  const managed = Boolean(shared?.managed);
  const wantsLessons = !academicOnly || academicPanels?.aulas !== false;
  const matchesSchool = Boolean(escolaId && (academicOnly ? shared?.counts?.escolaId === escolaId && shared?.counts?.userId === shared?.userId : shared?.school === escolaId || shared?.counts?.escolaId === escolaId));
  const academic = matchesSchool ? shared?.counts : null;
  const [summary, setSummary] = useState<OperacoesPendencias>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [authorized, setAuthorized] = useState(true);
  const [available, setAvailable] = useState<string[]>([]);
  const manualAfter = useRef(0);
  const inFlight = useRef<AbortController | null>(null);
  const failures = useRef(0);
  const retryAfter = useRef(0);

  const load = useCallback(async (silent = false, manual = false) => {
    if ((academicOnly && (!managed || !wantsLessons)) || (managed && onlyReopen)) return;
    const now = Date.now();
    if (inFlight.current || document.visibilityState !== "visible" || !navigator.onLine || (manual ? now < manualAfter.current : now < retryAfter.current)) return;
    manualAfter.current = now + 15_000;
    const controller = new AbortController();
    inFlight.current = controller;
    const deadline = window.setTimeout(() => controller.abort(), 15_000);
    if (!silent) setRefreshing(true);
    try {
      if (onlyReopen) {
        const response = await fetch(`/api/secretaria/notas/reabertura?summary=1${escolaId?"&escolaId="+encodeURIComponent(escolaId):""}`, { cache: "no-store", signal: controller.signal });
        if (inFlight.current !== controller) return;
        if (response.status === 403 || response.status === 401) {
          retryAfter.current = Date.now() + 300_000;
          setAuthorized(false);
          setSummary(EMPTY);
          setAvailable([]);
          manualAfter.current = retryAfter.current;
          setError(null);
          return;
        }
        const payload = await response.json() as CountResponse;
        if (!response.ok || !payload.ok) throw new Error("Não foi possível carregar os pedidos académicos.");
        if (inFlight.current !== controller || controller.signal.aborted) return;
        failures.current = 0;
        retryAfter.current = 0;
        setAuthorized(true);
        setSummary({ ...EMPTY, reaberturasNotas: payload.total ?? payload.items?.length ?? 0 });
        setAvailable(["reabertura"]);
        setError(null);
        return;
      }
      const date = todayInLuanda();
      const read = async <T extends { ok: boolean }>(url: string): Promise<T> => {
        const response = await fetch(url, { cache: "no-store", signal: controller.signal });
        if (response.status === 401 || response.status === 403) throw new Error("AUTH_REQUIRED");
        if (!response.ok) throw new Error("UPSTREAM_UNAVAILABLE");
        const payload = await response.json() as T;
        if (!payload.ok) throw new Error("UPSTREAM_UNAVAILABLE");
        return payload;
      };
      if (managed) {
        const aulas = await read<AulaResponse>(`/api/secretaria/aulas?data=${date}&summary=1${escolaId ? "&school="+encodeURIComponent(escolaId) : ""}`);
        if (inFlight.current !== controller || controller.signal.aborted) return;
        const counts = aulas.summary ?? {};
        setSummary({ ...EMPTY, aulasAguardando: counts.aguardando_confirmacao ?? 0,
          aulasAndamento: counts.em_andamento ?? 0, relatoriosRecebidos: counts.finalizada ?? 0 });
        setAvailable(["aulas"]);
        failures.current = 0;
        retryAfter.current = 0;
        setError(null);
        return;
      }
      const [aulas, planos, reaberturas] = await Promise.allSettled([
        read<AulaResponse>(`/api/secretaria/aulas?data=${date}&summary=1${escolaId ? "&school="+encodeURIComponent(escolaId) : ""}`),
        read<CountResponse>(`/api/secretaria/planos-aula?pending=1&summary=1${escolaId ? "&school="+encodeURIComponent(escolaId) : ""}`),
        read<CountResponse>(`/api/secretaria/notas/reabertura?summary=1${escolaId?"&escolaId="+encodeURIComponent(escolaId):""}`),
      ]);
      if (inFlight.current !== controller) return;
      const results = [aulas, planos, reaberturas];
      if (results.some(result => result.status === "rejected" && result.reason instanceof Error && result.reason.message === "AUTH_REQUIRED")) {
        setSummary(EMPTY);
        setAvailable([]);
        retryAfter.current = Date.now() + 300_000;
        manualAfter.current = retryAfter.current;
        setError("Não foi possível confirmar o acesso. Tente novamente mais tarde.");
        return;
      }
      const aulaSummary = aulas.status === "fulfilled" ? aulas.value.summary ?? {} : {};
      const valid: string[] = [];
      if (aulas.status === "fulfilled") valid.push("aulas");
      if (planos.status === "fulfilled") valid.push("planos");
      if (reaberturas.status === "fulfilled") valid.push("reabertura");
      setSummary({
        aulasAguardando: aulaSummary.aguardando_confirmacao ?? 0,
        aulasAndamento: aulaSummary.em_andamento ?? 0,
        relatoriosRecebidos: aulaSummary.finalizada ?? 0,
        planosRevisao: planos.status === "fulfilled" ? planos.value.total ?? planos.value.items?.length ?? 0 : 0,
        reaberturasNotas: reaberturas.status === "fulfilled" ? reaberturas.value.total ?? reaberturas.value.items?.length ?? 0 : 0,
      });
      setAvailable(valid);
      if (valid.length === 3) {
        failures.current = 0;
        retryAfter.current = 0;
        setError(null);
      } else {
        failures.current += 1;
        retryAfter.current = Date.now() + Math.min(300_000, 60_000 * 2 ** Math.min(failures.current - 1, 3));
        setError("Não foi possível atualizar todo o acompanhamento diário.");
      }
    } catch {
      if (inFlight.current !== controller) return;
      failures.current += 1;
      retryAfter.current = Date.now() + Math.min(300_000, 60_000 * 2 ** Math.min(failures.current - 1, 3));
      setSummary(EMPTY);
      setAvailable([]);
      setError("Não foi possível atualizar o acompanhamento diário.");
    } finally {
      window.clearTimeout(deadline);
      if (inFlight.current === controller) {
        inFlight.current = null;
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [onlyReopen, managed, academicOnly, wantsLessons, escolaId]);

  useEffect(() => {
    failures.current = 0;
    retryAfter.current = 0;
    manualAfter.current = 0;
    setSummary(EMPTY);
    setAvailable([]);
    setError(null);
    setLoading(true);
    setAuthorized(true);
    if ((academicOnly && (!managed || !wantsLessons)) || (managed && onlyReopen)) return;
    const onVisible = () => { if (document.visibilityState === "visible") void load(true); };
    document.addEventListener("visibilitychange", onVisible);
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      void load(true);
    }, POLL_MS);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      const current = inFlight.current;
      inFlight.current = null;
      current?.abort();
    };
  }, [load, managed, onlyReopen, academicOnly, wantsLessons]);

  if (academicOnly) {
    const expected=(["planos","reabertura"] as const).filter(key=>academicPanels?.[key]!==false);
    const visible=expected.filter(key=>academic?.[key]!=null);
    return {
      summary:{...(wantsLessons?summary:EMPTY),planosRevisao:academic?.planos??0,reaberturasNotas:academic?.reabertura??0},
      available:[...(wantsLessons?available:[]),...visible],authorized:!shared?.forbidden,loading:Boolean(shared?.loading)||(wantsLessons&&managed&&loading),refreshing:wantsLessons&&refreshing,
      error:!shared?.loading&&expected.some(key=>academic?.[key]==null)?"Não foi possível atualizar os pedidos académicos.":wantsLessons?error:null,
      refresh:()=>{shared?.refresh();if(wantsLessons)void load(false,true);},
    };
  }

  if (managed) {
    const visible = [...(onlyReopen ? [] : available)];
    if (academic?.reabertura != null) visible.push("reabertura");
    if (!onlyReopen && academic?.planos != null) visible.push("planos");
    const sharedError = !shared?.loading && !shared?.denied &&
      (academic?.reabertura == null || (!onlyReopen && academic?.planos == null))
      ? "Não foi possível atualizar os pedidos académicos." : null;
    return {
      summary: { ...(onlyReopen ? EMPTY : summary), reaberturasNotas: academic?.reabertura ?? 0, planosRevisao: academic?.planos ?? 0 },
      available: visible,
      authorized: !shared?.denied,
      loading: Boolean(shared?.loading) || (!onlyReopen && loading),
      refreshing: !onlyReopen && refreshing,
      error: sharedError ?? (onlyReopen ? null : error),
      refresh: () => { shared?.refresh(); if (!onlyReopen) void load(false, true); },
    };
  }

  return {
    summary,
    available,
    authorized,
    loading,
    refreshing,
    error,
    refresh: () => void load(false, true),
  };
}
