"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePageVisible } from "@/hooks/usePageVisible";
import { createClient } from "@/lib/supabase/client";

export type Prioridade = "info" | "aviso" | "urgente";
export type Gatilho = "H" | "S";
export type TipoNotificacao = "I" | "A";

export interface Notificacao {
  id: string;
  evento_id: string;
  titulo: string;
  corpo: string | null;
  prioridade: Prioridade;
  action_label: string | null;
  action_url: string | null;
  gatilho: Gatilho | null;
  tipo: TipoNotificacao | null;
  modal_id: string | null;
  agrupamento_chave: string | null;
  arquivada: boolean;
  arquivada_em: string | null;
  lida: boolean;
  lida_em: string | null;
  created_at: string;
}

type UseNotificacoesReturn = {
  notificacoes: Notificacao[];
  naoLidas: number;
  loading: boolean;
  marcarLida: (id: string) => Promise<void>;
  marcarTodasLidas: () => Promise<void>;
  refresh: () => Promise<void>;
};

const NOTIFICACOES_POLL_MS = 120_000;
const REALTIME_ENABLED = process.env.NEXT_PUBLIC_SUPABASE_REALTIME_ENABLED !== "false";

const isAbortLikeError = (error: unknown) => {
  const record = error as { message?: unknown; details?: unknown; name?: unknown } | null;
  const text = [
    record?.name,
    record?.message,
    record?.details,
    error instanceof Error ? error.message : null,
  ]
    .filter(Boolean)
    .join(" ");

  return /AbortError|aborted/i.test(text);
};

export function useNotificacoes(): UseNotificacoesReturn {
  const supabase = useMemo(() => createClient(), []);
  const pageVisible = usePageVisible();
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const activeUserRef = useRef<string | null>(null);
  const inFlight = useRef<AbortController | null>(null);
  const retryAfter = useRef(0);
  const failuresRef = useRef(0);
  const [notificacoes, setNotificacoes] = useState<Notificacao[]>([]);
  const [loading, setLoading] = useState(true);
  const [userId, setUserId] = useState<string | null>(null);

  const fetchNotificacoes = useCallback(async () => {
    if (!userId || activeUserRef.current !== userId) {
      setLoading(false);
      return;
    }
    if (document.visibilityState !== "visible" || !navigator.onLine ||
        inFlight.current || Date.now() < retryAfter.current) return;
    const controller = new AbortController();
    inFlight.current = controller;
    const deadline = window.setTimeout(() => controller.abort(), 15_000);
    try {
      const { data, error } = await supabase
        .from("notificacoes")
        .select(
          "id, evento_id, titulo, corpo, prioridade, action_label, action_url, gatilho, tipo, modal_id, agrupamento_chave, arquivada, arquivada_em, lida, lida_em, created_at"
        )
        .eq("destinatario_id", userId)
        .eq("arquivada", false)
        .order("created_at", { ascending: false })
        .limit(50)
        .abortSignal(controller.signal);

      if (error) {
        throw error;
      }

      if (activeUserRef.current !== userId || inFlight.current !== controller || controller.signal.aborted) return;
      failuresRef.current = 0;
      retryAfter.current = 0;
      setNotificacoes((data ?? []) as Notificacao[]);
    } catch (error) {
      if (activeUserRef.current !== userId || inFlight.current !== controller) return;
      failuresRef.current += 1;
      const retryMs = Math.min(300_000, 60_000 * 2 ** Math.min(failuresRef.current - 1, 3));
      retryAfter.current = Date.now() + retryMs;
      // No immediate retry loop; the next visible poll will retry.
      console.warn("[useNotificacoes] fetch deferred", { retryMs });
    } finally {
      window.clearTimeout(deadline);
      if (inFlight.current === controller) {
        inFlight.current = null;
        setLoading(false);
      }
    }
  }, [supabase, userId]);

  useEffect(() => {
    // The browser singleton already emits INITIAL_SESSION. Use that ID only
    // as a query filter; authorization still belongs to PostgREST/RLS.
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      const next = session?.user?.id ?? null;
      if (activeUserRef.current !== next) {
        const current = inFlight.current;
        inFlight.current = null;
        current?.abort();
        activeUserRef.current = next;
        failuresRef.current = 0;
        retryAfter.current = 0;
        setNotificacoes([]);
        setUserId(next);
        setLoading(Boolean(next));
      } else if (!next) setLoading(false);
    });
    return () => {
      subscription.unsubscribe();
      activeUserRef.current = null;
      const current = inFlight.current;
      inFlight.current = null;
      current?.abort();
    };
  }, [supabase]);

  useEffect(() => {
    if (!userId || !pageVisible) return;

    Promise.resolve().then(() => fetchNotificacoes());
    let realtimeLive = false;
    let disposed = false;
    const onVisible = () => { if (document.visibilityState === "visible") void fetchNotificacoes(); };
    document.addEventListener("visibilitychange", onVisible);
    const interval = window.setInterval(() => {
      if (realtimeLive && failuresRef.current === 0) return;
      void fetchNotificacoes();
    }, NOTIFICACOES_POLL_MS);
    const stopPolling = () => {
      disposed = true;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
      const current = inFlight.current;
      inFlight.current = null;
      current?.abort();
    };
    if (!REALTIME_ENABLED) return stopPolling;

    const channel = supabase
      .channel(`notificacoes-realtime-${userId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "notificacoes",
          filter: `destinatario_id=eq.${userId}`,
        },
        (payload) => {
          if (disposed || activeUserRef.current !== userId) return;
          const nova = payload.new as Notificacao;
          setNotificacoes((prev) => [nova, ...prev.filter(n => n.id !== nova.id)].slice(0, 50));
        }
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "notificacoes",
          filter: `destinatario_id=eq.${userId}`,
        },
        (payload) => {
          if (disposed || activeUserRef.current !== userId) return;
          const atualizada = payload.new as Notificacao;
          setNotificacoes((prev) =>
            prev.map((n) => (n.id === atualizada.id ? atualizada : n))
          );
        }
      )
      .subscribe(status => {
        if (disposed) return;
        realtimeLive = status === "SUBSCRIBED";
        if (realtimeLive) void fetchNotificacoes();
      });

    channelRef.current = channel;

    return () => {
      void supabase.removeChannel(channel).catch((error) => {
        if (!isAbortLikeError(error)) {
          console.warn("[useNotificacoes] removeChannel error:", error);
        }
      });
      channelRef.current = null;
      stopPolling();
    };
  }, [fetchNotificacoes, supabase, userId, pageVisible]);

  const marcarLida = useCallback(
    async (id: string) => {
      if (!userId || activeUserRef.current !== userId) return;
      const timestamp = new Date().toISOString();
      setNotificacoes((prev) =>
        prev.map((n) => (n.id === id ? { ...n, lida: true, lida_em: timestamp } : n))
      );

    const { error } = await supabase
      .from("notificacoes")
      .update({ lida: true, lida_em: timestamp })
      .eq("id", id)
      .eq("destinatario_id", userId)
      .eq("arquivada", false);

      if (error) {
        console.error("[useNotificacoes] marcarLida error:", error.message);
        await fetchNotificacoes();
      }
    },
    [fetchNotificacoes, supabase, userId]
  );

  const marcarTodasLidas = useCallback(async () => {
    if (!userId || activeUserRef.current !== userId) return;
    const timestamp = new Date().toISOString();
    setNotificacoes((prev) => prev.map((n) => ({ ...n, lida: true, lida_em: timestamp })));

    const { error } = await supabase
      .from("notificacoes")
      .update({ lida: true, lida_em: timestamp })
      .eq("lida", false)
      .eq("destinatario_id", userId)
      .eq("arquivada", false);

    if (error) {
      console.error("[useNotificacoes] marcarTodasLidas error:", error.message);
      await fetchNotificacoes();
    }
  }, [fetchNotificacoes, supabase, userId]);

  const naoLidas = notificacoes.filter((n) => !n.lida).length;

  return {
    notificacoes,
    naoLidas,
    loading,
    marcarLida,
    marcarTodasLidas,
    refresh: fetchNotificacoes,
  };
}
