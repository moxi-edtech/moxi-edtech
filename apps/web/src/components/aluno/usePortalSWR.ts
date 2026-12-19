"use client";

import { useCallback, useEffect, useRef } from "react";

const inFlight = new Map<string, Promise<unknown>>();
const lastAt = new Map<string, number>();

function isDocumentVisible() {
  return typeof document === "undefined" || document.visibilityState === "visible";
}

type Options<T> = {
  key: string;
  url: string;
  intervalMs?: number;
  minGapMs?: number;
  parse: (payload: unknown) => T;
  onData: (data: T) => void;
  onError?: (message: string) => void;
};

export function usePortalSWR<T>({ key, url, intervalMs = 45000, minGapMs = 1200, parse, onData, onError }: Options<T>) {
  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  const parseRef = useRef(parse);
  const onDataRef = useRef(onData);
  const onErrorRef = useRef(onError);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    parseRef.current = parse;
    onDataRef.current = onData;
    onErrorRef.current = onError;
  }, [parse, onData, onError]);

  const fetchNow = useCallback(
    async (force = false) => {
      if (!force && !isDocumentVisible()) return;
      const now = Date.now();
      const prev = lastAt.get(key) ?? 0;
      if (!force && now - prev < minGapMs) return;
      lastAt.set(key, now);

      const existing = inFlight.get(key);
      let controller: AbortController | null = null;
      let run: Promise<unknown>;
      if (existing) {
        // Reuse the shared in-flight request without tying its abort signal to one caller.
        run = existing;
      } else {
        controller = new AbortController();
        abortRef.current = controller;
        run = fetch(url, { cache: "no-store", signal: controller.signal })
          .then((r) => r.json())
          .finally(() => {
            inFlight.delete(key);
            if (abortRef.current === controller) abortRef.current = null;
          });
        inFlight.set(key, run);
      }

      try {
        const payload = await run;
        if (!mountedRef.current || controller?.signal.aborted) return;
        onDataRef.current(parseRef.current(payload));
      } catch (e) {
        if (!mountedRef.current || controller?.signal.aborted) return;
        const message = e instanceof Error ? e.message : "Falha ao atualizar";
        onErrorRef.current?.(message);
      }
    },
    [key, minGapMs, url],
  );

  useEffect(() => {
    void fetchNow(true);
    const onFocus = () => {
      if (isDocumentVisible()) void fetchNow();
    };
    const onVisibility = () => {
      if (isDocumentVisible()) void fetchNow();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    const timer = window.setInterval(() => {
      if (isDocumentVisible()) void fetchNow();
    }, intervalMs);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
      window.clearInterval(timer);
    };
  }, [fetchNow, intervalMs]);

  return {
    refresh: () => fetchNow(true),
  };
}

/**
 * Preloads data for a specific URL and key.
 * This can be called externally (e.g. on mouse hover) to fill the inFlight map.
 */
export async function preloadPortalData(key: string, url: string) {
  if (inFlight.has(key)) return;

  const now = Date.now();
  const prev = lastAt.get(key) ?? 0;
  if (now - prev < 10000) return; // Don't preload if fetched in last 10s

  const run = fetch(url, { cache: "no-store" })
    .then((r) => r.json())
    .finally(() => inFlight.delete(key));

  inFlight.set(key, run);
  lastAt.set(key, now);
  
  return run;
}
