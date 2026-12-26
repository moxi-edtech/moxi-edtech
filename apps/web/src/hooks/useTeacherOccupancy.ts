"use client";
import { useEffect, useState } from "react";
import { readTeacherOccupancy, type TeacherOccupancy } from "@/lib/horarios/teacher-occupancy";

/** Uma leitura por revisão do quadro. Se falhar, o quadro fica sem a ajuda e a
 * publicação continua a validar; nunca mostra dados de outra turma ou revisão. */
export function useTeacherOccupancy(schoolId?: string | null, turmaId?: string | null, yearId?: string | null, version?: string | null): TeacherOccupancy | null {
  const scope = schoolId && turmaId && yearId && version ? JSON.stringify([schoolId, turmaId, yearId, version]) : null;
  const [state, setState] = useState<{ scope: string; data: TeacherOccupancy } | null>(null);
  const [visit, setVisit] = useState(0);
  // Ao voltar a esta janela lê de novo: a aula pode ter sido mudada na outra turma.
  useEffect(() => {
    const back = () => { if (document.visibilityState === "visible") setVisit((value) => value + 1); };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, []);
  useEffect(() => {
    if (!scope) return;
    const [school, turma, year] = JSON.parse(scope) as string[];
    const controller = new AbortController();
    void readTeacherOccupancy({ schoolId: school!, turmaId: turma!, yearId: year! }, controller.signal)
      .then((data) => { if (!controller.signal.aborted) setState({ scope, data }); })
      .catch(() => { /* Ajuda opcional. */ });
    return () => controller.abort();
  }, [scope, visit]);
  return scope && state?.scope === scope ? state.data : null;
}
