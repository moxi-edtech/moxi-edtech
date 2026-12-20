import { parseTurmaSearch } from "./turma-search";

export const academicTurmaTurns = { manha: "M", tarde: "T", noite: "N" } as const;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function academicTurmaDirectoryState(query: Record<"q" | "curso_id" | "classe_id" | "turno", unknown>) {
  const search = parseTurmaSearch(typeof query.q === "string" ? query.q : null);
  const id = (value: unknown) => typeof value === "string" && uuid.test(value) ? value.toLowerCase() : "todos";
  const turno = query.turno === "manha" || query.turno === "tarde" || query.turno === "noite" ? query.turno : "todos";
  return { search: search.valid ? search.value : "", course: id(query.curso_id), grade: id(query.classe_id), turno } as const;
}
