export type AcademicAlunoListState = {
  q: string; orderBy: "" | "nome_asc"; turmaId: string; classeId: string;
  turno: "" | "manha" | "tarde" | "noite"; statusMatricula: string; yearId: string;
};
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const value = (input: unknown) => typeof input === "string" ? input : "";
const id = (input: unknown) => uuid.test(value(input)) ? value(input) : "";
export function academicAlunoListState(query: Record<string, unknown>): AcademicAlunoListState {
  const turno = value(query.turno);
  const status = value(query.status_matricula);
  return {
    q: value(query.q).trim().slice(0, 120), orderBy: query.order_by === "nome_asc" ? "nome_asc" : "",
    turmaId: id(query.turma_id), classeId: id(query.classe_id), yearId: id(query.ano_letivo_id),
    turno: turno === "manha" || turno === "tarde" || turno === "noite" ? turno : "",
    statusMatricula: ["ativa","ativo","active","pendente","transferido","cancelado","concluido"].includes(status) ? status : "",
  };
}
export function academicAlunoListHref(schoolId: string, state: AcademicAlunoListState, studentId?: string): string {
  const params = new URLSearchParams({ area: "alunos" });
  for (const [key, val] of Object.entries({
    q: state.q, order_by: state.orderBy, turma_id: state.turmaId, classe_id: state.classeId,
    turno: state.turno, status_matricula: state.statusMatricula, ano_letivo_id: state.yearId,
  })) if (val) params.set(key, val);
  if (studentId && uuid.test(studentId)) params.set("aluno", studentId);
  return "/escola/" + encodeURIComponent(schoolId) + "/admin/dashboard?" + params.toString();
}
