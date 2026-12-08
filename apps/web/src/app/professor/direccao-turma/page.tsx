"use client";

import Link from "next/link";
import { useState } from "react";
import { PortalDrawerNavigator } from "@/components/portal/ui/PortalDrawerNavigator";
import { ProfessorClassOverview } from "@/components/professor/ProfessorClassOverview";
import { ProfessorTurmaHorario } from "@/components/professor/ProfessorTurmaHorario";
import { ProfessorTurmaRoster } from "@/components/professor/ProfessorTurmaRoster";
import { usePathname } from "next/navigation";
import { BarChart3, CalendarDays, CalendarCheck, Clock, MapPin, UsersRound } from "lucide-react";
import { useProfessorDirection } from "@/components/professor/layout/ProfessorDirectionContext";
import { buildPortalHref, getEscolaParamFromPath } from "@/lib/navigation";

export default function ProfessorDirectionPage() {
  const { state, reload } = useProfessorDirection();
  const escola = getEscolaParamFromPath(usePathname());
  const [selected, setSelected] = useState<{ id: string; view: "alunos" | "assiduidade" | "horario" | "aproveitamento" } | null>(null);
  const [open, setOpen] = useState(false);
  const openClass = (id: string, view: "alunos" | "assiduidade" | "horario" | "aproveitamento" = "alunos") => { setSelected({ id, view }); setOpen(true); };
  const turmaSeleccionada = state.status === "ready" ? state.items.find(item => item.id === selected?.id) : undefined;
  const yearId = state.status === "ready" ? state.anoLetivoId : "";
  return <section className="space-y-5">
    <header>
      <h1 className="text-2xl font-semibold tracking-tight text-klasse-green">Direcção de turma</h1>
      {state.status === "ready" && <p className="mt-1 text-sm text-muted-foreground">Ano lectivo {state.anoLetivo}</p>}
    </header>
    {state.status === "loading" && <p role="status" className="text-sm text-muted-foreground">A carregar turmas…</p>}
    {state.status === "error" && <div role="alert" className="rounded-xl border border-border bg-card p-4">
      <p className="text-sm">Não foi possível carregar as turmas.</p>
      <button type="button" onClick={reload} className="mt-3 min-h-11 rounded-xl bg-klasse-gold px-4 text-sm font-semibold text-klasse-gold-900">Tentar novamente</button>
    </div>}
    {state.status === "ready" && (state.items.length === 0 ?
      <div className="rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground">Não tem turmas atribuídas para direcção neste ano lectivo.</div> :
      <><div className="rounded-xl border border-border bg-card p-4">
        <p className="text-sm text-muted-foreground">Turmas sob a sua direcção</p>
        <p className="mt-1 text-3xl font-semibold tabular-nums text-klasse-green">{state.items.length}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {state.items.map(turma => <article key={turma.id} className="rounded-xl border border-border bg-card p-4">
          <div className="flex items-center gap-3"><UsersRound className="h-5 w-5 shrink-0 text-klasse-green" aria-hidden /><h2 className="text-base font-semibold">{turma.nome}</h2></div>
          <p className="mt-3 flex items-center gap-2 text-sm text-muted-foreground"><MapPin className="h-4 w-4" aria-hidden />{[turma.turno, turma.sala].filter(Boolean).join(" · ") || "Turno e sala por definir"}</p>
          <button type="button" aria-haspopup="dialog" onClick={() => openClass(turma.id)} className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-xl bg-klasse-gold px-4 text-sm font-semibold text-klasse-gold-900"><UsersRound className="h-4 w-4" aria-hidden />Ver alunos</button>
          <button type="button" aria-haspopup="dialog" onClick={() => openClass(turma.id, "assiduidade")} className="ml-2 mt-4 inline-flex min-h-11 items-center gap-2 rounded-xl border border-border bg-card px-3 text-sm font-medium"><CalendarCheck className="h-4 w-4" aria-hidden />Assiduidade</button>
          <button type="button" aria-haspopup="dialog" onClick={() => openClass(turma.id, "horario")} className="ml-2 mt-4 inline-flex min-h-11 items-center gap-2 rounded-xl border border-border bg-card px-3 text-sm font-medium"><Clock className="h-4 w-4" aria-hidden />Horário</button>
          <button type="button" aria-haspopup="dialog" onClick={() => openClass(turma.id, "aproveitamento")} className="mt-3 flex min-h-11 w-full items-center gap-2 rounded-xl border border-border bg-card px-3 text-sm font-medium"><BarChart3 className="h-4 w-4" aria-hidden />Aproveitamento e pendências</button>
        </article>)}
      </div>
      <Link href={buildPortalHref(escola, "/professor/calendario")} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border bg-card px-4 text-sm font-medium"><CalendarDays className="h-4 w-4" aria-hidden />Consultar calendário</Link>
      </>)}
    {escola && turmaSeleccionada && <PortalDrawerNavigator key={JSON.stringify([escola, yearId, turmaSeleccionada.id, selected?.view])} open={open} onClose={() => setOpen(false)} onReopen={() => setOpen(true)} root={{ id: `direction:${escola}:${yearId}:${turmaSeleccionada.id}:${selected?.view}`, title: turmaSeleccionada.nome, description: selected?.view === "aproveitamento" ? "Aproveitamento e pendências" : selected?.view === "horario" ? "Horário publicado" : selected?.view === "assiduidade" ? "Assiduidade" : "Alunos da turma", content: selected?.view === "aproveitamento" ? <ProfessorClassOverview turmaId={turmaSeleccionada.id} academicYearId={yearId} directionSchool={escola} /> : selected?.view === "horario" ? <ProfessorTurmaHorario turmaId={turmaSeleccionada.id} embedded academicYearId={yearId} directionSchool={escola} /> : <ProfessorTurmaRoster turmaId={turmaSeleccionada.id} academicYearId={yearId} directionSchool={escola} attendance={selected?.view === "assiduidade"} /> }} />}
  </section>;
}
