"use client";

import { useSearchParams } from "next/navigation";
import { ProfessorPlanosWorkspace } from "@/components/professor/ProfessorPlanosWorkspace";

export default function PlanosAulaPage() {
  const searchParams = useSearchParams();
  const requestedTurmaId = searchParams?.get("turma_id") ?? "";
  const requestedDisciplinaId = searchParams?.get("disciplina_id") ?? "";
  const requestedAcademicYearId = searchParams?.get("ano_letivo_id") ?? "";
  return <ProfessorPlanosWorkspace key={JSON.stringify([requestedTurmaId, requestedDisciplinaId, requestedAcademicYearId])} requestedAcademicYearId={requestedAcademicYearId} requestedTurmaId={requestedTurmaId} requestedDisciplinaId={requestedDisciplinaId} />;
}
