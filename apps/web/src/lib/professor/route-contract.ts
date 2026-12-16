// Public teacher page contract. Never treat an arbitrary path as a valid redirect.
export const professorStaticPaths = [
  "/professor", "/professor/atividades", "/professor/calendario", "/professor/fluxos",
  "/professor/direccao-turma", "/professor/frequencias", "/professor/intervencoes", "/professor/materiais",
  "/professor/notas", "/professor/perfil", "/professor/planos-aula", "/professor/provas",
] as const;

const safeSegment = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/;
export function isProfessorPagePath(path: string): boolean {
  if (professorStaticPaths.some(item => item === path)) return true;
  const segments = path.split("/");
  return (segments.length === 4 && segments[1] === "professor" &&
    segments[2] === "atividades" && safeSegment.test(segments[3])) ||
    (segments.length === 5 && segments[1] === "professor" &&
      segments[2] === "turmas" && safeSegment.test(segments[3]) && segments[4] === "horario");
}

export function resolveLegacyProfessorPath(path: string, school: string | null | undefined): string | null {
  if (!school || !safeSegment.test(school) || !isProfessorPagePath(path)) return null;
  return "/escola/" + school + path;
}
