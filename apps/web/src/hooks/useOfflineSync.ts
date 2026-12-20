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
    const timer = window.setInterval(runSync, 30000);
    return () => { window.removeEventListener("online", runSync); window.clearInterval(timer); };
  }, []);
}
