"use client";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";

import { useEffect, useState } from "react";
import { fetchAcademicCataloguePages } from "@/lib/academico/curriculum-class-client";
import { Skeleton } from "@/components/feedback/FeedbackSystem";
import { useEscolaId } from "@/hooks/useEscolaId";
import { buildEscolaUrl } from "@/lib/escola/url";

type Disciplina = {
  id: string;
  nome: string;
  sigla?: string;
  carga_horaria?: number;
  ordem?: number;
};

export default function ClasseDetailClient({ classeId, published }: {
  classeId: string;
  published?: { school: string; course: string; year: string; curriculum: string };
}) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [disciplinas, setDisciplinas] = useState<Disciplina[]>([]);
  const { escolaId, isLoading: escolaLoading, error: escolaError } = useEscolaId();

  const { school, course, year, curriculum } = published ?? {};
  const scoped = published !== undefined;
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setDisciplinas([]);
    const loadData = async () => {
      if (!escolaId || (scoped && escolaId !== school)) {
        setLoading(escolaLoading);
        setError(escolaLoading ? null : "Escola indisponível.");
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({ classe_id: classeId });
        if (scoped) {
          if (!year || !course || !curriculum) throw new Error("Currículo indisponível.");
          params.set("published_year_id", year);
          params.set("curso_id", course);
        }
        const rows = await fetchAcademicCataloguePages<Disciplina & {
          classe_id: string; curso_id: string; curriculo_id: string; curriculo_status: string;
        }>(buildEscolaUrl(escolaId, "/disciplinas", params), signal);
        if (signal.aborted) return;
        if (rows.some(row => row.classe_id !== classeId || (scoped &&
          (row.curso_id !== course || row.curriculo_id !== curriculum || row.curriculo_status !== "published")))) {
          throw new Error("O currículo mudou. Actualize a página.");
        }
        setDisciplinas(rows);
      } catch (e) {
        if (!signal.aborted) setError(e instanceof Error ? e.message : "Erro desconhecido");
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    };
    void loadData();
    return () => controller.abort();
  }, [classeId, escolaId, escolaLoading, scoped, school, year, course, curriculum]);

  return (
    <div className={`${scoped ? "" : PORTAL_PAGE_INSET} space-y-6`}>
        <div className="bg-card p-5 rounded-xl border border-border shadow-sm">
            <h1 className="text-2xl font-bold text-klasse-green">Disciplinas da Classe</h1>
        </div>

        {(loading || escolaLoading) && (
            <div className="text-center p-8">
            <div className="mx-auto space-y-2 max-w-xs">
              <Skeleton className="h-4 w-40 mx-auto" />
              <Skeleton className="h-3 w-56 mx-auto" />
            </div>
            </div>
        )}

        {(error || escolaError) && <div className="bg-red-50 text-red-700 p-4 rounded-xl border border-red-200">{error || escolaError}</div>}

        {!loading && !escolaLoading && !error && !escolaError && !disciplinas.length && <p role="status">Sem disciplinas para esta classe.</p>}
        {!loading && !escolaLoading && !error && !escolaError && (!scoped || escolaId === school) && disciplinas.length > 0 && (
            <div className="overflow-x-auto bg-card rounded-xl shadow-sm border">
            <table className="min-w-full divide-y divide-border">
                <thead className="bg-muted">
                <tr>
                    <th className="px-6 py-3 text-left text-xs font-medium text-muted-foreground uppercase tracking-wider">Nome</th>
                    <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground uppercase tracking-wider">Sigla</th>
                    <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground uppercase tracking-wider">Carga</th>
                    <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground uppercase tracking-wider">Ordem</th>
                </tr>
                </thead>
                <tbody className="bg-card divide-y divide-border">
                {disciplinas.map((disciplina) => (
                    <tr key={disciplina.id}>
                    <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-foreground">{disciplina.nome}</td>
                    <td className="px-4 py-4 whitespace-nowrap text-sm text-muted-foreground">{disciplina.sigla ?? '—'}</td>
                    <td className="px-4 py-4 whitespace-nowrap text-sm text-muted-foreground">{disciplina.carga_horaria ?? '—'}</td>
                    <td className="px-4 py-4 whitespace-nowrap text-sm text-muted-foreground">{disciplina.ordem ?? '—'}</td>
                    </tr>
                ))}
                </tbody>
            </table>
            </div>
        )}
    </div>
  );
}

