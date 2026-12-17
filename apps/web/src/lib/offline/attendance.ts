export type AttendanceStatus = "presente" | "falta" | "atraso";
export type AttendanceScope = { actorId: string; escolaId: string; professorId: string; anoLetivoId: string };
export type AttendanceContext = AttendanceScope & { turmaId: string; disciplinaId: string; data: string };
export const ATTENDANCE_TYPE = "professor_presencas";
export function sameAttendanceScope(a: AttendanceScope | undefined, b: AttendanceScope | undefined) {
  return Boolean(a && b && (["actorId", "escolaId", "professorId", "anoLetivoId"] as const).every(key => typeof a[key] === "string" && a[key].length > 0 && a[key] === b[key]));
}
export function attendanceContextKey(c: AttendanceContext) {
  return "attendance:" + JSON.stringify([c.actorId,c.escolaId,c.professorId,c.anoLetivoId,c.turmaId,c.disciplinaId,c.data]);
}
export function attendanceBatch(ids: string[], marks: Record<string, AttendanceStatus>) {
  if (!ids.length || new Set(ids).size !== ids.length) throw new Error("Lista de alunos inválida.");
  return ids.map(aluno_id => {
    const status = marks[aluno_id];
    if (status !== "presente" && status !== "falta" && status !== "atraso") throw new Error("Registe o estado de todos os alunos antes de guardar.");
    return { aluno_id, status };
  });
}
