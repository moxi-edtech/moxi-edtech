import { parseTurmaSearch } from "./turma-search";

export const academicTurmaTurns = { manha: "M", tarde: "T", noite: "N" } as const;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function academicTurmaDirectoryState(query: Record<"q" | "curso_id" | "classe_id" | "turno", unknown>) {
  const search = parseTurmaSearch(typeof query.q === "string" ? query.q : null);
  const id = (value: unknown) => typeof value === "string" && uuid.test(value) ? value.toLowerCase() : "todos";
  const turno = query.turno === "manha" || query.turno === "tarde" || query.turno === "noite" ? query.turno : "todos";
  return { search: search.valid ? search.value : "", course: id(query.curso_id), grade: id(query.classe_id), turno } as const;
}

export function academicTurmaTurnLabel(turno: string | null | undefined) {
  switch (turno) {
    case "M": case "manha": return "Manhã";
    case "T": case "tarde": return "Tarde";
    case "N": case "noite": return "Noite";
    default: return null;
  }
}
