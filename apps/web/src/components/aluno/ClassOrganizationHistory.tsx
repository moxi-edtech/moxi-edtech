"use client";

import { useEffect, useState } from "react";
import { useClassOrganizationReady } from "@/hooks/useClassOrganizationReady";

type HistoryItem = { id: string; created_at: string; source_name: string; target_name: string; note_count: number; notes: Array<{ discipline: string | null; component: string | null; term: number | null; value: number | null; exempt: boolean }> };

export function ClassOrganizationHistory({ schoolId, studentId, yearId, refreshKey = 0, ready }: { schoolId: string; studentId: string; yearId?: string; refreshKey?: number; ready?: boolean }) {
  const readiness = useClassOrganizationReady(ready === undefined ? schoolId : null);
  const enabled = ready ?? readiness.state === "ready";
  const [open, setOpen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const scope = schoolId + ":" + studentId + ":" + (yearId ?? "active") + ":" + refreshKey + ":" + attempt;
  const [result, setResult] = useState<{ scope: string; items?: HistoryItem[]; hasMore?: boolean; error?: true } | null>(null);
  useEffect(() => {
    if (!open || !enabled) return;
    const controller = new AbortController();
    const query = new URLSearchParams({ history: "1", student: studentId });
    if (yearId) query.set("year", yearId);
    void fetch("/api/escolas/" + encodeURIComponent(schoolId) + "/academico/organizacao-turmas?" + query.toString(), {
      signal: controller.signal, cache: "no-store",
    }).then(async response => {
      const body = await response.json();
      if (!response.ok || body.ok !== true || !Array.isArray(body.items)) throw Error("Histórico indisponível");
      if (!controller.signal.aborted) setResult({ scope, items: body.items, hasMore: body.has_more === true });
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ scope, error: true });
    });
    return () => controller.abort();
  }, [open, enabled, schoolId, studentId, yearId, scope]);
  if (!enabled) return null;
  const current = result?.scope === scope ? result : null;
  return <details className="rounded-xl border border-border bg-card p-3" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer text-sm font-semibold">Histórico de alterações de turma</summary>
    {open && <div className="mt-3 space-y-3 text-sm">
      {!current ? <p role="status" className="text-muted-foreground">A consultar histórico…</p> : current.error ?
        <p role="alert">Histórico indisponível. <button type="button" onClick={() => setAttempt(n => n + 1)} className="font-semibold underline">Tentar novamente</button></p> :
        !current.items?.length ? <p className="text-muted-foreground">Sem alterações de turma registadas neste ano lectivo.</p> :
        current.items.map(item => <article key={item.id} className="space-y-2 border-t border-border pt-2">
          <p className="font-medium">{item.source_name} → {item.target_name}</p>
          <p className="text-xs text-muted-foreground">{new Date(item.created_at).toLocaleDateString("pt-PT", { timeZone: "Africa/Luanda" })} · {item.note_count} notas originais preservadas</p>
          {item.notes.length > 0 && <details><summary className="cursor-pointer text-xs font-semibold text-klasse-green">Ver notas antes da transferência</summary>
            <ul className="mt-2 space-y-1 text-xs">
              {item.notes.map((note, index) => <li key={index} className="flex flex-wrap justify-between gap-2">
                <span>{note.discipline ?? "Disciplina"} · {note.component ?? "Avaliação"}{note.term ? " · " + note.term + ".º trimestre" : ""}</span>
                <strong>{note.exempt ? "Isento" : note.value ?? "Sem nota"}</strong>
              </li>)}
            </ul>
          </details>}
        </article>)}
      {current?.hasMore && <p className="text-xs text-muted-foreground">A apresentar as 50 alterações mais recentes.</p>}
    </div>}
  </details>;
}
