export type DirectionScope = { userId: string; schoolParam: string };

// Presentation only; route authorization remains server-side.
export function preservesDirectionContext(
  pathname: string,
  scope: DirectionScope | null,
  userId: string | null,
): boolean {
  if (!scope || !userId || scope.userId !== userId) return false;
  const match = pathname.match(/^\/escola\/([^/]+)\/(admin|operacoes|secretaria|financeiro|horarios|professores|alunos)(?:\/|$)/);
  return Boolean(match && match[1] === scope.schoolParam);
}
