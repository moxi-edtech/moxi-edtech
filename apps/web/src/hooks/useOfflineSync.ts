"use client";

import { useEffect } from "react";
import { processOfflineQueue } from "@/lib/offline/queue";

export function useOfflineSync() {
  useEffect(() => {
    const runSync = () => {
      processOfflineQueue().catch(() => undefined);
    };

    runSync();
    window.addEventListener("online", runSync);
    const timer = window.setInterval(() => { if (!document.hidden) runSync(); }, 30000);
    const onVisible = () => { if (!document.hidden) runSync(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { window.removeEventListener("online", runSync); document.removeEventListener("visibilitychange", onVisible); window.clearInterval(timer); };
  }, []);
}
