"use client";

import { useEffect, useState } from "react";

type Turma = {
  id: string;
  nome: string;
  turma_codigo: string;
  curso_nome: string;
  classe_nome: string;
};

export function useTurmas(escolaId: string | null, anoLetivo?: number | null, cursoId?: string | null, classeId?: string | null) {
  const [turmas, setTurmas] = useState<Turma[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setTurmas([]);
    if (!escolaId) return;
    let cancelled = false;

    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({ limit: "100" });
        if (anoLetivo != null) params.set("ano", String(anoLetivo));
        if (cursoId) params.set("curso_id", cursoId);
        if (classeId) params.set("classe_id", classeId);
        const endpoint = anoLetivo != null
          ? `/api/escolas/${encodeURIComponent(escolaId)}/turmas?${params}`
          : `/api/secretaria/turmas?escolaId=${encodeURIComponent(escolaId)}&limit=100`;
        const res = await fetch(endpoint, { cache: "no-store" });
        const json = await res.json();
        if (cancelled) return;
        if (!json?.ok) throw new Error(json?.error || "Falha ao carregar turmas");
        setTurmas(json.items || []);
      } catch (err: any) {
        if (!cancelled) setError(err.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    load();

    return () => {
      cancelled = true;
    };
  }, [escolaId, anoLetivo, cursoId, classeId]);

  return { turmas, loading, error };
}
