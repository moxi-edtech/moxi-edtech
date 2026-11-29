"use client";

import { useCallback, useLayoutEffect, useRef } from "react";

/** Last-request-wins guard for retained panels. Cancels only the superseded consumer. */
export function usePortalLatestRead() {
  const current = useRef<AbortController | null>(null);
  const mounted = useRef(false);
  const cancel = useCallback(() => {
    current.current?.abort();
    current.current = null;
  }, []);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; cancel(); };
  }, [cancel]);
  const begin = useCallback(() => {
    if (!mounted.current) return null;
    cancel();
    const controller = new AbortController();
    current.current = controller;
    return controller;
  }, [cancel]);
  const isCurrent = useCallback((controller: AbortController) =>
    mounted.current && current.current === controller && !controller.signal.aborted, []);
  const finish = useCallback((controller: AbortController) => {
    if (!isCurrent(controller)) return false;
    current.current = null;
    return true;
  }, [isCurrent]);
  return { begin, cancel, isCurrent, finish };
}
