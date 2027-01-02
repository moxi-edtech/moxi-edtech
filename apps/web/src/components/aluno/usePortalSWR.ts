"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { createClient } from "@/lib/supabaseClient";
import { createPortalReadScope } from "./portal-swr-scope";

const reads = createPortalReadScope();
const listeners = new Set<() => void>();
let epoch: number | null = null;
let sequence = 0;
let userId: string | null = null;
let activeRefreshToken: string | undefined;
let unsubscribe: (() => void) | undefined;
const snapshot = () => epoch;
const serverSnapshot = () => null;

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!unsubscribe) {
    const { data: { subscription } } = createClient().auth.onAuthStateChange((event, session) => {
      const next = session?.user.id ?? null;
      // TOKEN_REFRESHED stays in the current session. SIGNED_IN may also
      // fire on tab focus, so rotate only when it brings a different session.
      // The token is compared privately, never used in a request key or output.
      const token = session?.refresh_token;
      const sameSession = userId === next && (
        event === "TOKEN_REFRESHED" ||
        (event !== "PASSWORD_RECOVERY" && activeRefreshToken === token)
      );
      activeRefreshToken = token;
      if (sameSession && (epoch !== null || event !== "INITIAL_SESSION")) return;
      reads.reset();
      userId = next;
      epoch = next ? ++sequence : 0;
      for (const notify of listeners) notify();
    });
    unsubscribe = () => subscription.unsubscribe();
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      unsubscribe?.();
      unsubscribe = undefined;
      reads.reset();
      epoch = null;
      userId = null;
      activeRefreshToken = undefined;
    }
  };
}

export const usePortalReadEpoch = () => useSyncExternalStore(subscribe, snapshot, serverSnapshot);
const identity = (key: string, url: string) => JSON.stringify([key, url]);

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
  const authEpoch = usePortalReadEpoch();
  const id = identity(key, url);
  const scopeRef = useRef<{ id: string; user: symbol; completion?: Promise<void>; flight?: NonNullable<ReturnType<typeof reads.acquire>> } | null>(null);
  const parseRef = useRef(parse);
  const onDataRef = useRef(onData);
  const onErrorRef = useRef(onError);

  useLayoutEffect(() => {
    const scope = { id, user: Symbol(id) } as NonNullable<typeof scopeRef.current>;
    scopeRef.current = scope;
    return () => {
      if (scopeRef.current === scope) scopeRef.current = null;
      if (scope.flight) reads.release(id, scope.flight, scope.user);
    };
  }, [id, authEpoch]);

  useEffect(() => {
    parseRef.current = parse;
    onDataRef.current = onData;
    onErrorRef.current = onError;
  }, [parse, onData, onError]);

  const fetchNow = useCallback(
    async (force = false) => {
      if (!authEpoch || authEpoch !== epoch || (!force && !isDocumentVisible())) return;
      const scope = scopeRef.current;
      if (!scope || scope.id !== id) return;
      if (scope.flight) return scope.completion;
      const flight = reads.acquire(id, url, { force, gap: minGapMs });
      if (!flight) return;
      scope.flight = flight;
      flight.users.add(scope.user);
      const completion = (async () => {
        try {
          const payload = await flight.promise;
          if (authEpoch !== epoch || scopeRef.current !== scope || flight.controller.signal.aborted) return;
          onDataRef.current(parseRef.current(payload));
        } catch (e) {
          if (authEpoch !== epoch || scopeRef.current !== scope || flight.controller.signal.aborted) return;
          onErrorRef.current?.(e instanceof Error ? e.message : "Falha ao actualizar");
        } finally {
          reads.release(id, flight, scope.user);
          if (scope.flight === flight) {
            scope.flight = undefined;
            scope.completion = undefined;
          }
        }
      })();
      scope.completion = completion;
      return completion;
    },
    [id, minGapMs, url, authEpoch],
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
  if (!epoch) return;
  try {
    await reads.acquire(identity(key, url), url, { force: false, gap: 10_000, preload: true })?.promise;
    // Never expose data from speculative preloads to callers.
  } catch {
    // Speculative prefetch must not produce an unhandled rejection.
  }
}
