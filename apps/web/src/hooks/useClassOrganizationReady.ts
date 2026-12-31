"use client";

import { useEffect, useState } from "react";

type Readiness = "loading" | "ready" | "disabled" | "error";

/** Only an affirmative server readiness result selects the scoped writer.
 * A failed check is not a permission to fall back to a different writer. */
export function useClassOrganizationReady(schoolId?: string | null) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ schoolId: string; attempt: number; state: Readiness } | null>(null);
  useEffect(() => {
    if (!schoolId) return;
    const controller = new AbortController();
    const update = (state: Readiness) => {
      if (!controller.signal.aborted) setResult({ schoolId, attempt, state });
    };
    void fetch("/api/escolas/" + encodeURIComponent(schoolId) + "/academico/organizacao-turmas?ready=1",
      { cache: "no-store", signal: controller.signal })
      .then(async response => {
        const body = await response.json();
        if (!response.ok || body.ok !== true || typeof body.ready !== "boolean") throw Error("Readiness unavailable");
        update(body.ready ? "ready" : "disabled");
      })
      .catch(() => update("error"));
    return () => controller.abort();
  }, [schoolId, attempt]);
  return {
    state: !schoolId ? "disabled" as const : result?.schoolId === schoolId && result.attempt === attempt ? result.state : "loading" as const,
    retry: () => setAttempt(value => value + 1),
  };
}
