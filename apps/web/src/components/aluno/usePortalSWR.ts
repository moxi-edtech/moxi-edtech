"use client";

import { useCallback, useEffect, useLayoutEffect, useRef } from "react";

type Flight = { promise: Promise<unknown>; controller: AbortController; users: Set<symbol>; preload: boolean };
const inFlight = new Map<string, Flight>();
const identity = (key: string, url: string) => JSON.stringify([key, url]);

function acquire(id: string, url: string, preload = false): Flight {
  const existing = inFlight.get(id);
  if (existing) return existing;
  const controller = new AbortController();
  const flight: Flight = {
    controller, users: new Set(), preload,
    promise: fetch(url, { cache: "no-store", signal: controller.signal })
      .then(r => r.json())
      .finally(() => { if (inFlight.get(id) === flight) inFlight.delete(id); }),
  };
  inFlight.set(id, flight);
  return flight;
}

function release(id: string, flight: Flight, user: symbol) {
  flight.users.delete(user);
  if (!flight.users.size && !flight.preload && inFlight.get(id) === flight) {
    inFlight.delete(id);
    flight.controller.abort();
  }
}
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
  const id = identity(key, url);
  const scopeRef = useRef<{ id: string; user: symbol; flight?: Flight } | null>(null);
  const parseRef = useRef(parse);
  const onDataRef = useRef(onData);
  const onErrorRef = useRef(onError);

  useLayoutEffect(() => {
    const scope = { id, user: Symbol(id) } as NonNullable<typeof scopeRef.current>;
    scopeRef.current = scope;
    return () => {
      if (scopeRef.current === scope) scopeRef.current = null;
      if (scope.flight) release(id, scope.flight, scope.user);
    };
  }, [id]);

  useEffect(() => {
    parseRef.current = parse;
    onDataRef.current = onData;
    onErrorRef.current = onError;
  }, [parse, onData, onError]);

  const fetchNow = useCallback(
    async (force = false) => {
      if (!force && !isDocumentVisible()) return;
      const scope = scopeRef.current;
      if (!scope || scope.id !== id || scope.flight) return;
      const now = Date.now();
      const prev = lastAt.get(id) ?? 0;
      if (!force && now - prev < minGapMs) return;
      lastAt.set(id, now);

      const flight = acquire(id, url);
      scope.flight = flight;
      flight.users.add(scope.user);
      try {
        const payload = await flight.promise;
        if (scopeRef.current !== scope || flight.controller.signal.aborted) return;
        onDataRef.current(parseRef.current(payload));
      } catch (e) {
        if (scopeRef.current !== scope || flight.controller.signal.aborted) return;
        onErrorRef.current?.(e instanceof Error ? e.message : "Falha ao atualizar");
      } finally {
        release(id, flight, scope.user);
        if (scope.flight === flight) scope.flight = undefined;
      }
    },
    [id, minGapMs, url],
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
  const id = identity(key, url);
  if (inFlight.has(id)) return;
  const now = Date.now();
  if (now - (lastAt.get(id) ?? 0) < 10000) return;
  lastAt.set(id, now);
  try {
    return await acquire(id, url, true).promise;
  } catch {
    // Speculative prefetch must not produce an unhandled rejection.
    return undefined;
  }
}
