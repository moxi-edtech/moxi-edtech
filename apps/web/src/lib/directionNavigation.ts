import type { SidebarRole } from "./sidebarNav";
import { isOperationsPortalPath } from "./sidebarNav";

const SHARED_SCHOOL_MODULES = new Set([
  "admin", "operacoes", "secretaria", "financeiro", "horarios", "professores", "alunos",
  "avaliacoes", "biblioteca", "dashboard", "eventos", "funcionarios", "rotina", "turmas",
]);

export type DirectionScope = { userId: string; schoolParam: string };

// Presentation only; route authorization remains server-side.
export function preservesDirectionContext(
  pathname: string,
  scope: DirectionScope | null,
  userId: string | null,
): boolean {
  if (!scope || !userId || scope.userId !== userId) return false;
  // These are the modules mounted by the common school layout; the individual
  // student/teacher portals deliberately use different layouts.
  const match = pathname.match(/^\/escola\/([^/]+)\/([^/]+)(?:\/|$)/);
  return Boolean(match && match[1] === scope.schoolParam && SHARED_SCHOOL_MODULES.has(match[2]!));
}

// Use the verified membership for the visual shell, not the destination module.
// Legacy explicit operations links still use the existing presentation contract.
export function resolvePortalNavigationRole(
  pathname: string,
  inferredRole: SidebarRole | null,
  scope: DirectionScope | null,
  userId: string | null,
): SidebarRole | null {
  if (preservesDirectionContext(pathname, scope, userId)) return "operacoes";
  if (isOperationsPortalPath(pathname)) return "operacoes";
  if (/^\/(?:escola\/[^/]+\/)?admin\/operacoes-academicas(?:\/|$)/.test(pathname)) return "operacoes";
  return inferredRole;
}
