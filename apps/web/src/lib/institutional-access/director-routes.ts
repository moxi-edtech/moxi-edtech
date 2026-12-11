import type { InstitutionalAuthority } from "./authority-contract";
import type { NavItem } from "../sidebarNav";

export function isDirectorRole(role: unknown): role is "diretor" | "diretor_pedagogico" {
  return role === "diretor" || role === "diretor_pedagogico";
}

// Exact routes, not a prefix grant. Additional domain routes are introduced
// only with their own server/RPC/RLS authorization.
export const DIRECTOR_LANDING = "/direccao";
export function isDirectorSchoolPath(suffix: string, role?: unknown): boolean {
  if ((suffix === "/operacoes/gestao-acessos" || suffix === "/admin/gestao-acessos") && isDirectorRole(role)) return true;
  if(role==="diretor_pedagogico" && (suffix==="/admin/dashboard" || suffix==="/admin/dashboard/" || suffix==="/admin/notas" || suffix==="/admin/notas/")) return true;
  return suffix === "" || suffix === "/" || suffix === DIRECTOR_LANDING || suffix === DIRECTOR_LANDING + "/";
}

export function directorNavigation(authority: InstitutionalAuthority | null, schoolId: string, userId: string): NavItem[] {
  if (!authority || authority.schoolId !== schoolId || authority.userId !== userId ||
      !isDirectorRole(authority.membershipRole) || !authority.capabilities.includes("dashboard.read")) return [];
  return [{href: `/escola/${schoolId}${authority.membershipRole==="diretor_pedagogico"?"/admin/dashboard":"/direccao"}`, label: "Dashboard", icon: "LayoutDashboard"}];
}
