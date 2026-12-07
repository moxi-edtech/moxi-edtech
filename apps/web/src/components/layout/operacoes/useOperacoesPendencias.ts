"use client";

import { useCallback, useEffect, useRef, useState } from "react";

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
export function useOperacoesPendencias({ onlyReopen = false }: { onlyReopen?: boolean } = {}) {
  const [summary, setSummary] = useState<OperacoesPendencias>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [authorized, setAuthorized] = useState(true);
  const inFlight = useRef<AbortController | null>(null);
  const failures = useRef(0);
  const retryAfter = useRef(0);

  const load = useCallback(async (silent = false) => {
    if (inFlight.current || document.visibilityState !== "visible" || !navigator.onLine || Date.now() < retryAfter.current) return;
    const controller = new AbortController();
    inFlight.current = controller;
    const deadline = window.setTimeout(() => controller.abort(), 15_000);
    if (!silent) setRefreshing(true);
    try {
      if (onlyReopen) {
        const response = await fetch("/api/secretaria/notas/reabertura", { cache: "no-store", signal: controller.signal });
        if (inFlight.current !== controller) return;
        if (response.status === 403 || response.status === 401) {
          retryAfter.current = Date.now() + 300_000;
          setAuthorized(false);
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
        setError(null);
        return;
      }
      const date = todayInLuanda();
      const [aulasRes, planosRes, reaberturasRes] = await Promise.all([
        fetch(`/api/secretaria/aulas?data=${date}`, { cache: "no-store", signal: controller.signal }),
        fetch("/api/secretaria/planos-aula", { cache: "no-store", signal: controller.signal }),
        fetch("/api/secretaria/notas/reabertura", { cache: "no-store", signal: controller.signal }),
      ]);
      const [aulas, planos, reaberturas] = await Promise.all([
        aulasRes.json() as Promise<AulaResponse>,
        planosRes.json() as Promise<CountResponse>,
        reaberturasRes.json() as Promise<CountResponse>,
      ]);
      if (!aulasRes.ok || !aulas.ok || !planosRes.ok || !planos.ok || !reaberturasRes.ok || !reaberturas.ok) {
        throw new Error("Não foi possível atualizar as pendências operacionais.");
      }
      if (inFlight.current !== controller || controller.signal.aborted) return;
      failures.current = 0;
      retryAfter.current = 0;
      const aulaSummary = aulas.summary ?? {};
      setSummary({
        aulasAguardando: aulaSummary.aguardando_confirmacao ?? 0,
        aulasAndamento: aulaSummary.em_andamento ?? 0,
        relatoriosRecebidos: aulaSummary.finalizada ?? 0,
        planosRevisao: planos.items?.length ?? 0,
        reaberturasNotas: reaberturas.total ?? reaberturas.items?.length ?? 0,
      });
      setError(null);
    } catch (cause) {
      if (inFlight.current !== controller) return;
      failures.current += 1;
      retryAfter.current = Date.now() + Math.min(300_000, 60_000 * 2 ** Math.min(failures.current - 1, 3));
      setError(cause instanceof Error ? cause.message : "Não foi possível atualizar as pendências operacionais.");
    } finally {
      window.clearTimeout(deadline);
      if (inFlight.current === controller) {
        inFlight.current = null;
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [onlyReopen]);

  useEffect(() => {
    failures.current = 0;
    retryAfter.current = 0;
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
  }, [load]);

  return {
    summary,
    authorized,
    loading,
    refreshing,
    error,
    refresh: () => void load(),
  };
}
