// Deterministic business conflicts must require a fresh user review, not a
// PostgREST transaction retry or another submission of the same stale payload.
const reasons: Record<string, string> = {
  ATTENDANCE_PERIOD_INVALID: "Não foi possível confirmar o período de chamada. Reveja o calendário antes de marcar presenças.",
  ATTENDANCE_PERIOD_CHANGED: "O período de chamada mudou. Reabra a aula para confirmar o período actual.",
  ATTENDANCE_PERIOD_CLOSED: "O período de chamada está fechado. Nenhuma presença foi alterada.",
  ATTENDANCE_ROSTER_CHANGED: "A lista de alunos mudou. Reabra a aula para carregar a lista actual.",
  ATTENDANCE_VERSION_CONFLICT: "Os dados da chamada mudaram. Reabra a aula para carregar a lista actual.",
  ATTENDANCE_MUTATION_CONFLICT: "Os dados da chamada mudaram. Reabra a aula para carregar a lista actual.",
  ATTENDANCE_OFFERING_AMBIGUOUS: "Não foi possível confirmar a disciplina desta turma. Reveja a atribuição antes de marcar presenças.",
  ATTENDANCE_LESSON_AMBIGUOUS: "Existe mais de um registo de aula neste horário. Consulte o horário oficial antes de marcar presenças.",
  ATTENDANCE_WRITE_INCOMPLETE: "Não foi possível confirmar todas as presenças. Nenhuma foi alterada. Reabra a aula antes de tentar novamente.",
};
export function attendanceConflictMessage(message: string) {
  return Object.prototype.hasOwnProperty.call(reasons,message) ? reasons[message] : null;
}
