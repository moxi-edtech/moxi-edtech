"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePageVisible } from "@/hooks/usePageVisible";
import { createClient } from "@/lib/supabase/client";
import { DIRECTION_ACTIVITY_EXCLUDED_TYPES, type ActivityFeedItem } from "@/lib/admin/activityFeed";

type FeedResponse = {
  ok: boolean;
  items: ActivityFeedItem[];
  nextCursor: string | null;
};

type RealtimeState = "live" | "polling";

const POLLING_MS = 60_000;
const REALTIME_THROTTLE_MS = 2_000;
const excludedEventTypes = new Set<string>(DIRECTION_ACTIVITY_EXCLUDED_TYPES);
const REALTIME_ENABLED = process.env.NEXT_PUBLIC_SUPABASE_REALTIME_ENABLED !== "false";

const parseEnvMs = (value: string | undefined, fallback: number) => {
  const parsed = Number.parseInt((value ?? "").trim(), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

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

export function useOperationalActivityFeed(escolaId: string, limit = 20, enabled = true) {
  const supabase = useMemo(() => createClient(), []);
  const pageVisible = usePageVisible();
  const [items, setItems] = useState<ActivityFeedItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [realtimeState, setRealtimeState] = useState<RealtimeState>("polling");
  const pollingRef = useRef<NodeJS.Timeout | null>(null);
  const lastRealtimeFetchRef = useRef(0);
  const inFlight = useRef<AbortController | null>(null);
  const failures = useRef(0);
  const retryAfter = useRef(0);
  const pollingMs = useMemo(
    () => parseEnvMs(process.env.NEXT_PUBLIC_ACTIVITY_FEED_POLL_MS, POLLING_MS),
    []
  );
  const realtimeThrottleMs = useMemo(
    () => parseEnvMs(process.env.NEXT_PUBLIC_ACTIVITY_FEED_THROTTLE_MS, REALTIME_THROTTLE_MS),
    []
  );

  const feedUrl = useMemo(
    () => `/api/escola/${escolaId}/operacoes/activity-feed?limit=${Math.min(Math.max(limit, 1), 50)}`,
    [escolaId, limit]
  );

  const fetchBootstrap = useCallback(async () => {
    if (!enabled || !escolaId || document.visibilityState !== "visible" || !navigator.onLine || inFlight.current || Date.now() < retryAfter.current) return;
    const controller = new AbortController();
    inFlight.current = controller;
    const deadline = window.setTimeout(() => controller.abort(), 15_000);
    try {
      const res = await fetch(feedUrl, { cache: "no-store", signal: controller.signal });
      const json: FeedResponse = await res.json();
      if (!res.ok || !json.ok) throw new Error("Falha ao carregar feed operacional");
      if (inFlight.current !== controller || controller.signal.aborted) return;
      failures.current = 0;
      retryAfter.current = 0;
      setItems(json.items ?? []);
      setError(null);
    } catch (err) {
      if (inFlight.current !== controller) return;
      failures.current += 1;
      retryAfter.current = Date.now() + Math.min(300_000, 60_000 * 2 ** Math.min(failures.current - 1, 3));
      setError(err instanceof Error ? err.message : "Falha ao carregar feed operacional");
    } finally {
      window.clearTimeout(deadline);
      if (inFlight.current === controller) {
        inFlight.current = null;
        setLoading(false);
      }
    }
  }, [enabled, escolaId, feedUrl]);

  const pollIncremental = useCallback(async () => {
    await fetchBootstrap();
  }, [fetchBootstrap]);

  const handleRealtimeUpdate = useCallback(async () => {
    const now = Date.now();
    if (now - lastRealtimeFetchRef.current < realtimeThrottleMs) return;
    lastRealtimeFetchRef.current = now;
    await fetchBootstrap();
  }, [fetchBootstrap, realtimeThrottleMs]);

  useEffect(() => {
    failures.current = 0;
    retryAfter.current = 0;
    setItems([]);
    setError(null);
    setLoading(enabled);
    if (!enabled) return;
    const onVisible = () => { if (document.visibilityState === "visible") void fetchBootstrap(); };
    void fetchBootstrap();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      const current = inFlight.current;
      inFlight.current = null;
      current?.abort();
    };
  }, [enabled, fetchBootstrap]);

  useEffect(() => {
    if (!enabled || !escolaId || !pageVisible) {
      setRealtimeState("polling");
      return;
    }
    if (!REALTIME_ENABLED) {
      setRealtimeState("polling");
      return;
    }

    let disposed = false;
    setRealtimeState("polling");
    const channel = supabase
      .channel(`operacoes-activity-${escolaId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "admin_activity_events",
          filter: `escola_id=eq.${escolaId}`,
        },
        ({ new: activity }) => {
          if (disposed || excludedEventTypes.has(String(activity.event_type))) return;
          setRealtimeState("live");
          void handleRealtimeUpdate();
        }
      )
      .subscribe((status) => {
        if (disposed) return;
        if (status === "SUBSCRIBED") {
          setRealtimeState("live");
          void handleRealtimeUpdate();
          return;
        }
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          setRealtimeState("polling");
        }
      });

    return () => {
      disposed = true;
      void supabase.removeChannel(channel).catch((error) => {
        if (!isAbortLikeError(error)) {
          console.warn("[useOperationalActivityFeed] removeChannel error:", error);
        }
      });
    };
  }, [enabled, escolaId, handleRealtimeUpdate, supabase, pageVisible]);

  useEffect(() => {
    if (!enabled || !pageVisible || realtimeState !== "polling") {
      if (pollingRef.current) {
        clearInterval(pollingRef.current);
        pollingRef.current = null;
      }
      return;
    }

    pollingRef.current = setInterval(() => {
      void pollIncremental();
    }, pollingMs);

    return () => {
      if (pollingRef.current) {
        clearInterval(pollingRef.current);
        pollingRef.current = null;
      }
    };
  }, [enabled, pageVisible, pollIncremental, realtimeState, pollingMs]);

  return {
    items,
    loading,
    error,
    realtimeState,
  };
}
