"use client";

import { useEffect, useState } from "react";
import { classifyStaffAvailability, type StaffAvailability } from "@/lib/auth/institutional-staff-availability";

// The authenticated server is the sole authority; no browser-side release flag.
export function useInstitutionalStaffAvailability(schoolId: string, enabled = true, scope: "school" | "global" = "school") {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ schoolId: string; revision: number; status: StaffAvailability } | null>(null);
  const status: StaffAvailability = !schoolId || !enabled ? "idle" :
    result?.schoolId === schoolId && result.revision === revision ? result.status : "checking";

  useEffect(() => {
    setResult(null);
    if (!schoolId || !enabled) return;
    const controller = new AbortController();
    let active = true;
    const finish = (status: StaffAvailability) => {
      if (active) setResult({ schoolId, revision, status });
    };
    const timer = setTimeout(() => {
      finish("error");
      controller.abort();
    }, 12000);
    const endpoint = scope === "global"
      ? `/api/super-admin/users/institutional?schoolId=${encodeURIComponent(schoolId)}`
      : `/api/escolas/${encodeURIComponent(schoolId)}/usuarios/invite`;
    fetch(endpoint, {
      cache: "no-store", credentials: "same-origin", signal: controller.signal,
    }).then(async response => {
      const body = await response.json().catch(() => null);
      if (!controller.signal.aborted) finish(classifyStaffAvailability(response.status, body));
    }).catch(() => {
      if (!controller.signal.aborted) finish("error");
    }).finally(() => clearTimeout(timer));
    return () => { active = false; clearTimeout(timer); controller.abort(); };
  }, [schoolId, enabled, revision, scope]);

  return { status, retry: () => setRevision(value => value + 1) };
}
