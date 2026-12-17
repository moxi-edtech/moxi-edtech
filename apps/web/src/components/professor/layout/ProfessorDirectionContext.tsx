"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { createClient } from "@/lib/supabaseClient";

export type DirectedClass = { id: string; nome: string; turno: string | null; sala: string | null };
type DirectionState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; items: DirectedClass[]; anoLetivo: string; anoLetivoId: string };
const loading: DirectionState = { status: "loading" };
const DirectionContext = createContext<{ state: DirectionState; reload: () => void }>({ state: loading, reload: () => {} });

export function useProfessorDirection() { return useContext(DirectionContext); }

export function ProfessorDirectionProvider({ escola, children }: { escola: string | null; children: React.ReactNode }) {
  const [actor, setActor] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ scope: string; revision: number; state: DirectionState } | null>(null);
  const reload = useCallback(() => setRevision(value => value + 1), []);
  useEffect(() => {
    const db = createClient();
    const { data: { subscription } } = db.auth.onAuthStateChange((event, session) => {
      if (event === "INITIAL_SESSION" || event === "SIGNED_IN" || event === "SIGNED_OUT" || event === "USER_UPDATED") {
        setActor(session?.user.id ?? null);
        reload();
      }
    });
    window.addEventListener("focus", reload);
    return () => { subscription.unsubscribe(); window.removeEventListener("focus", reload); };
  }, [reload]);
  const scope = JSON.stringify([escola, actor]);
  useEffect(() => {
    if (!escola || !actor) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch("/api/professor/direccao-turma?" + new URLSearchParams({ escola_id: escola }), {
          cache: "no-store", signal: controller.signal,
        });
        const data = await response.json();
        if (controller.signal.aborted) return;
        if (!response.ok || !data.ok || data.actorId !== actor || !Array.isArray(data.items) || typeof data.anoLetivoId !== "string")
          throw new Error("Direcção indisponível");
        setResult({ scope, revision, state: { status: "ready", items: data.items, anoLetivo: data.anoLetivo, anoLetivoId: data.anoLetivoId } });
      } catch {
        if (!controller.signal.aborted) setResult({ scope, revision, state: { status: "error" } });
      }
    })();
    return () => controller.abort();
  }, [escola, actor, scope, revision]);
  const state = escola && actor && result?.scope === scope && result.revision === revision ? result.state : loading;
  return <DirectionContext.Provider value={{ state, reload }}>{children}</DirectionContext.Provider>;
}
