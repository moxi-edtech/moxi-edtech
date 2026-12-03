"use client";
import { useEffect, useRef } from "react";

/** Quiet, bounded fallback while the operational queue is on screen. */
export function useVisibleQueueRefresh(refresh: () => void | Promise<void>, paused = false, escolaId?: string) {
  const latest = useRef(refresh);
  const blocked = useRef(paused);
  useEffect(() => { latest.current = refresh; blocked.current = paused; }, [refresh, paused]);
  useEffect(() => {
    let running = false;
    let last = 0;
    const tick = async () => {
      if (running || blocked.current || document.visibilityState !== "visible" || Date.now() - last < 5000) return;
      running = true;
      last = Date.now();
      try { await latest.current(); } catch { /* Queue owns its error state. */ } finally { running = false; }
    };
    const timer = window.setInterval(() => void tick(), 20000);
    const focus = () => void tick();
    const event = (e: Event) => { if ((e as CustomEvent<string>).detail === escolaId) { last = 0; void tick(); } };
    window.addEventListener("klasse:manual-receivings", event);
    window.addEventListener("klasse:manual-receivings-signal", event);
    window.addEventListener("focus", focus);
    document.addEventListener("visibilitychange", focus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("klasse:manual-receivings", event);
      window.removeEventListener("klasse:manual-receivings-signal", event);
      window.removeEventListener("focus", focus);
      document.removeEventListener("visibilitychange", focus);
    };
  }, [escolaId]);
}
