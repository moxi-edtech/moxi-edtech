"use client";

import React, { useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/Button";
import { readSharedLessonPreview } from "@/lib/horarios/shared-lesson-preview";
import { formatHorarioTurmaNome } from "@/utils/formatters";

type Turma = NonNullable<Parameters<typeof formatHorarioTurmaNome>[0]> & { id: string };
const days = ["", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado", "Domingo"];
const teacherHint = {
  same: "O mesmo professor já está atribuído às duas turmas.",
  different: "As turmas têm professores diferentes nesta disciplina.",
  unassigned: "Falta confirmar o professor das duas turmas.",
};
type Preview = Awaited<ReturnType<typeof readSharedLessonPreview>>;

export function SharedLessonPreviewPanel({ schoolId, yearId, turmaId, onClose }: {
  schoolId: string; yearId: string; turmaId: string; onClose: () => void;
}) {
  const titleId = useId();
  const [roster, setRoster] = useState<Turma[] | null>(null);
  const [peer, setPeer] = useState("");
  const [subjectId, setSubjectId] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [previewRevision, setPreviewRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setRoster(null); setPreview(null); setPeer(""); setError(""); setLoading(true);
    void fetch(`/api/escolas/${encodeURIComponent(schoolId)}/horarios/overview`, { cache: "no-store", signal: controller.signal })
      .then(async response => {
        const result = await response.json();
        if (!response.ok || !result.ok || result.year?.id !== yearId || !Array.isArray(result.items))
          throw new Error("Não foi possível consultar as turmas deste ano lectivo.");
        if (!controller.signal.aborted) {
          setRoster(result.items.filter((row: Turma) => typeof row?.id === "string" && row.id !== turmaId)
            .sort((a: Turma, b: Turma) => formatHorarioTurmaNome(a).localeCompare(formatHorarioTurmaNome(b), "pt")));
        }
      })
      .catch(() => { if (!controller.signal.aborted) setError("Não foi possível carregar as turmas deste ano lectivo."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [schoolId, yearId, turmaId, revision]);

  useEffect(() => {
    if (!peer) return;
    const controller = new AbortController();
    setPreview(null); setSubjectId(""); setError(""); setLoading(true);
    void readSharedLessonPreview({ schoolId, yearId, turmaIds: [turmaId, peer] }, controller.signal)
      .then(result => {
        if (controller.signal.aborted) return;
        setPreview(result);
        if (result.subjects.length === 1) setSubjectId(result.subjects[0].subjectId);
      })
      .catch(() => { if (!controller.signal.aborted) setError("Não foi possível comparar estas turmas. Confirme se ambas têm currículo publicado e acesso ao horário."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [schoolId, yearId, turmaId, peer, previewRevision]);

  const subject = preview?.subjects.find(row => row.subjectId === subjectId);
  return (
    <section aria-labelledby={titleId} className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-3 text-sm">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h3 id={titleId} className="font-semibold">Planear aula conjunta</h3>
        <Button type="button" size="sm" variant="outline" onClick={onClose}>Fechar prévia</Button>
      </div>
      <p className="text-muted-foreground">Compare as disciplinas e os tempos das duas turmas. Esta prévia não altera os horários.</p>
      <div className="grid min-w-0 gap-2 sm:grid-cols-2">
        {roster && roster.length > 0 && <label className="grid min-w-0 gap-1 font-medium">Outra turma
          <select className="min-h-11 w-full min-w-0 rounded-lg border border-border bg-background p-2 font-normal" value={peer}
            onChange={event => { setPreview(null); setSubjectId(""); setError(""); setLoading(false); setPeer(event.target.value); }}>
            <option value="">Seleccione a turma</option>
            {roster.map(row => <option key={row.id} value={row.id}>{formatHorarioTurmaNome(row)}</option>)}
          </select>
        </label>}
        {preview && preview.subjects.length > 0 && <label className="grid min-w-0 gap-1 font-medium">Disciplina em comum
          <select className="min-h-11 w-full min-w-0 rounded-lg border border-border bg-background p-2 font-normal" value={subjectId} onChange={event => setSubjectId(event.target.value)}>
            <option value="">Seleccione a disciplina</option>
            {preview.subjects.map(row => <option key={row.subjectId} value={row.subjectId}>{row.name}</option>)}
          </select>
        </label>}
      </div>
      {loading && <p role="status" className="text-muted-foreground">{peer ? "A comparar as duas turmas…" : "A carregar turmas…"}</p>}
      {error && <div className="flex flex-wrap items-center gap-2">
        <p role="alert" className="text-destructive">{error}</p>
        <Button type="button" size="sm" variant="outline" onClick={() => peer ? setPreviewRevision(v => v + 1) : setRevision(v => v + 1)}>Tentar novamente</Button>
      </div>}
      {!loading && roster?.length === 0 && <p>Não há outra turma activa para comparar.</p>}
      {preview && preview.subjects.length === 0 && <p>Nenhuma disciplina em comum nos currículos publicados destas turmas.</p>}
      {subject && <div className="space-y-2 border-t border-border pt-2">
        <p className="text-muted-foreground">{teacherHint[subject.teacherState]}</p>
        {subject.windows.length ? <>
          <ul className="max-h-44 space-y-1 overflow-y-auto">
            {subject.windows.map(window => <li className="flex flex-wrap items-baseline justify-between gap-x-2" key={`${window.day}:${window.start}:${window.end}`}>
              <span>{days[window.day]} · {window.start.slice(0,5)}–{window.end.slice(0,5)}</span>
              <span className={window.blocked ? "font-medium text-destructive" : "text-muted-foreground"}>
                {window.blocked ? "Ocupado numa das turmas" : "Mesmo tempo nos dois quadros"}
              </span>
            </li>)}
          </ul>
          <p className="text-xs text-muted-foreground">A prévia não reserva professor nem sala.</p>
        </> : <p>Os dois quadros não têm tempos coincidentes para esta disciplina.</p>}
      </div>}
    </section>
  );
}
