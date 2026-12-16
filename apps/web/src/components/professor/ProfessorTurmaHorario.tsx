"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { TimetableProposals } from "@/components/shared/TimetableProposals";
import { TimetableLessonRow } from "@/components/shared/TimetableLessonRow";
import { usePortalDrawerNavigation } from "@/components/portal/ui/PortalDrawerNavigator";
import { DashboardHeader } from "@/components/layout/DashboardHeader";

const days = ["", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado", "Domingo"];
type HorarioItem = {
  slot_id: string; disciplina_id: string; disciplina_nome: string | null;
  dia_semana: number; inicio: string; fim: string; sala_nome: string | null; ordem: number;
};
type HorarioResponse = {
  ok: boolean; publicado: boolean; versao_id?: string; publicado_em?: string | null; turma?: { nome?: string | null }; items?: HorarioItem[];
};

export function ProfessorTurmaHorario({ turmaId, embedded = false, directionSchool, academicYearId, showProposals = true }: { turmaId?: string; embedded?: boolean; directionSchool?: string; academicYearId?: string; showProposals?: boolean }) {
  const drawerRead = usePortalDrawerNavigation()?.read;
  const read = directionSchool ? undefined : drawerRead;
  const [payload, setPayload] = useState<HorarioResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [proposalsOpen, setProposalsOpen] = useState(false);

  const load = useCallback(async (signal: AbortSignal, fresh = false) => {
    if (!turmaId) { setPayload(null); setLoading(false); return; }
    setPayload(null);
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (directionSchool) { params.set("scope", "direccao"); params.set("escola_id", directionSchool); }
      if (academicYearId) params.set("ano_letivo_id", academicYearId);
      const url = `/api/professor/turmas/${encodeURIComponent(turmaId)}/horario${params.size ? "?" + params.toString() : ""}`;
      const response = await (read ? read(url, { signal, fresh }) : fetch(url, { cache: "no-store", signal }));
      const json = await response.json().catch(() => null);
      if (!response.ok || json?.ok !== true) throw new Error("Não foi possível consultar o horário.");
      if (!signal.aborted) setPayload(json as HorarioResponse);
    } catch {
      if (!signal.aborted) setError("Não foi possível consultar o horário desta turma.");
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, [turmaId, directionSchool, academicYearId, read]);

  useEffect(() => {
    const ctrl = new AbortController();
    void load(ctrl.signal, retry > 0);
    return () => ctrl.abort();
  }, [load, retry]);
  const grouped = useMemo(() => (payload?.items ?? []).reduce((acc, item) => {
    const list = acc.get(item.dia_semana) ?? [];
    list.push(item);
    acc.set(item.dia_semana, list);
    return acc;
  }, new Map<number, HorarioItem[]>()), [payload]);

  return (
    <div className={embedded ? "min-w-0 text-foreground" : "min-h-screen bg-background text-foreground"}>
      <div className={embedded ? "space-y-5" : "mx-auto max-w-5xl space-y-5 p-4 sm:p-6 max-md:space-y-3 max-md:p-3"}>
        {!embedded && <DashboardHeader
          title={`Horário · ${payload?.turma?.nome ?? "Turma"}`}
          description="Consulta as aulas, os horários e as salas da turma."
          breadcrumbs={[{ label: "Início", href: "/professor" }, { label: "Horário" }]}
        />}
        {error ? (
          <div role="alert" className="rounded-xl border border-border bg-card p-4">
            <p className="text-sm font-semibold text-foreground">{error}</p>
            <button type="button" onClick={() => setRetry(current => current + 1)}
              className="mt-3 min-h-11 rounded-xl border border-border bg-card px-4 text-sm font-semibold text-primary hover:bg-muted">
              Tentar novamente
            </button>
          </div>
        ) : loading ? (
          <p role="status" className="rounded-xl bg-muted p-5 text-sm text-muted-foreground">A carregar horário…</p>
        ) : !payload ? (
          <p className="rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground">Turma não disponível.</p>
        ) : !payload.publicado ? (
          <div className="rounded-xl border border-border bg-card p-5 max-md:p-3">
            <p className="font-semibold text-foreground">Horário ainda não publicado</p>
            <p className="mt-1 text-sm text-muted-foreground">A escola ainda não publicou as aulas desta turma.</p>
          </div>
        ) : grouped.size === 0 ? (
          <p className="rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground">Ainda não há aulas publicadas nesta turma.</p>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {Array.from(grouped.entries()).sort(([a], [b]) => a - b).map(([day, items]) => (
              <section key={day} className="overflow-hidden rounded-xl border border-border bg-card">
                <h2 className="border-b border-border bg-muted/40 px-3 py-2 text-sm font-semibold text-foreground">{days[day] ?? "Dia"}</h2>
                <div className="divide-y divide-border">
                  {items.map(item => <TimetableLessonRow key={`${item.slot_id}-${item.disciplina_id}`} start={item.inicio} end={item.fim} title={item.disciplina_nome || "Aula"} detail={item.sala_nome || undefined} />)}
                </div>
              </section>
            ))}
          </div>
        )}
        {showProposals && directionSchool && academicYearId && turmaId && !loading && !error && payload && <div className="space-y-3">
          <button type="button" onClick={()=>setProposalsOpen(v=>!v)} aria-expanded={proposalsOpen} className="min-h-11 rounded-xl border border-border bg-card px-4 text-sm font-semibold text-primary">{proposalsOpen?"Fechar propostas":"Propor alteração / ver propostas"}</button>
          {proposalsOpen && <TimetableProposals key={`${directionSchool}:${academicYearId}:${turmaId}:${payload.versao_id ?? ""}`} school={directionSchool} year={academicYearId} turma={turmaId} mode="director" versionId={payload.versao_id} publishedAt={payload.publicado_em}/>}
        </div>}
      </div>
    </div>
  );
}
