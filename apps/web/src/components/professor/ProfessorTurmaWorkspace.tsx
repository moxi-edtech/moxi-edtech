"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { PortalTabActivity, usePortalDrawerNavigation } from "@/components/portal/ui/PortalDrawerNavigator";
import { ProfessorTurmaRoster } from "./ProfessorTurmaRoster";
import { ProfessorTurmaHorario } from "./ProfessorTurmaHorario";
import { ProfessorGradesWorkspace } from "./ProfessorGradesWorkspace";
import { ProfessorFrequenciasWorkspace } from "./ProfessorFrequenciasWorkspace";
import { ProfessorPlanosWorkspace } from "./ProfessorPlanosWorkspace";
import { ProfessorMateriaisWorkspace } from "./ProfessorMateriaisWorkspace";

export type ProfessorAssignment = {
  id: string;
  turma_disciplina_id?: string | null;
  curso_matriz_id?: string | null;
  turma: { id: string; nome: string | null; status_fecho?: string | null };
  disciplina: { id: string | null; nome: string | null };
};

const actions = [
  { id: "chamada", label: "Chamada" }, { id: "notas", label: "Notas" },
  { id: "planos", label: "Plano de aula" }, { id: "materiais", label: "Materiais" },
  { id: "horario", label: "Horário da turma" },
] as const;
type Section = "alunos" | typeof actions[number]["id"];
const sections: Section[] = ["alunos", ...actions.map(action => action.id)];

export function ProfessorTurmaWorkspace({ turmaId, yearId, historical, assignments, canonicalAssignmentsReady = false }: {
  turmaId: string; yearId: string; historical: boolean; assignments: ProfessorAssignment[]; canonicalAssignmentsReady?: boolean;
}) {
  const navigation = usePortalDrawerNavigation();
  const [tab, setTab] = useState<Section>("alunos");
  const [chosen, setChosen] = useState("");
  const links = useMemo(() => assignments.flatMap(item => item.turma.id === turmaId && item.disciplina.id
    ? [{ ...item, disciplina: { ...item.disciplina, id: item.disciplina.id } }] : []), [assignments, turmaId]);
  const selected = links.length === 1 ? links[0] : links.find(item => item.disciplina.id === chosen);
  const agenda = useMemo(() => selected ? [{
    turma_id: turmaId, turma_nome: selected.turma.nome,
    disciplina_id: selected.disciplina.id, disciplina_nome: selected.disciplina.nome,
  }] : [], [turmaId, selected]);
  const subjects = useMemo(() => links.map(item => item.disciplina), [links]);
  const prefix = "professor-turma";
  const container = useRef<HTMLDivElement>(null);
  const positions = useRef<Partial<Record<Section, number>>>({});
  useLayoutEffect(() => {
    const body = container.current?.closest<HTMLElement>("[data-portal-sheet-body]");
    if (body) body.scrollTop = positions.current[tab] ?? 0;
  }, [tab]);
  function activate(next: Section) {
    if (next === tab || navigation?.busy) return;
    const body = container.current?.closest<HTMLElement>("[data-portal-sheet-body]");
    if (body) positions.current[tab] = body.scrollTop;
    setTab(next);
  }
  function panel(section: Section) {
    if (section === "alunos") return <ProfessorTurmaRoster turmaId={turmaId} academicYearId={yearId} subjects={subjects} />;
    if (section === "horario") return <ProfessorTurmaHorario turmaId={turmaId} embedded />;
    if (!yearId) return <p role="status">Ano lectivo indisponível para esta turma.</p>;
    if (!selected) return links.length ? null : <p role="status">Sem disciplina atribuída nesta turma.</p>;
    if (section === "notas") return <ProfessorGradesWorkspace embedded fixedAssignment={selected} requestedAnoLetivoId={yearId} />;
    if (section === "chamada") return <ProfessorFrequenciasWorkspace embedded fixedAssignment={selected} historicalContext={historical} requestedAcademicYearId={yearId} />;
    if (historical) return <p>Disponível no ano lectivo activo.</p>;
    const props = { embedded: true, initialAgenda: agenda, requestedTurmaId: turmaId, requestedDisciplinaId: selected.disciplina.id };
    return section === "planos" ? <ProfessorPlanosWorkspace embedded requestedAcademicYearId={yearId} requestedTurmaId={turmaId} requestedDisciplinaId={selected.disciplina.id} canonicalAssignments={canonicalAssignmentsReady ? links : undefined} /> : <ProfessorMateriaisWorkspace {...props} />;
  }
  return <div ref={container} className="min-w-0 space-y-4">
    <p className="text-sm text-muted-foreground">{subjects.map(subject => subject.nome).filter(Boolean).join(" · ")}</p>
    <div role="group" aria-label="Operações da turma" className="grid grid-cols-2 gap-2">
      {actions.map(({ id, label }) => <button key={id} id={prefix + "-tab-" + id} type="button"
        aria-pressed={tab === id} aria-controls={prefix + "-panel-" + id} disabled={navigation?.busy}
        onClick={() => activate(tab === id ? "alunos" : id)}
        className={`min-h-11 rounded-xl px-2 text-sm font-semibold focus-visible:ring-2 focus-visible:ring-klasse-gold ${id === "horario" ? "col-span-2 border border-border" : ""} ${tab === id || (tab === "alunos" && id === "chamada") ? "bg-klasse-gold text-klasse-gold-900" : id === "horario" ? "bg-card text-foreground" : "bg-muted text-foreground"}`}>
        {label}
      </button>)}
    </div>
    {tab !== "alunos" && <button type="button" onClick={() => activate("alunos")} className="min-h-11 text-sm font-semibold text-primary">Alunos da turma</button>}
    {tab !== "alunos" && tab !== "horario" && links.length > 1 && <label className="block text-sm font-semibold">Disciplina
      <select className="mt-1 min-h-11 w-full rounded-xl border border-border bg-card px-3" value={chosen}
        disabled={navigation?.dirty || navigation?.busy} onChange={event => setChosen(event.target.value)}>
        <option value="">Seleccione a disciplina</option>
        {links.map(item => <option key={item.disciplina.id} value={item.disciplina.id}>{item.disciplina.nome || item.disciplina.id}</option>)}
      </select>
    </label>}
    {sections.map(id => <section key={id} id={prefix + "-panel-" + id} role="region" aria-label={id === "alunos" ? "Alunos da turma" : undefined}
      aria-labelledby={id === "alunos" ? undefined : prefix + "-tab-" + id} hidden={id !== tab}>
      <PortalTabActivity key={id === "alunos" || id === "horario" ? id : selected?.disciplina.id}
        active={id === tab}>{panel(id)}</PortalTabActivity>
    </section>)}
  </div>;
}
