import type { InstitutionalAuthority } from "./authority-contract";
import type { NavItem } from "../sidebarNav";

export function isDirectorRole(role: unknown): role is "diretor_geral" | "diretor_pedagogico" {
  return role === "diretor_geral" || role === "diretor_pedagogico";
}

// Exact routes, not a prefix grant. Additional domain routes are introduced
// only with their own server/RPC/RLS authorization.
export const DIRECTOR_LANDING = "/direccao";
export function isDirectorSchoolPath(suffix: string): boolean {
  if (suffix === "/operacoes/gestao-acessos" || suffix === "/admin/gestao-acessos") return true; // exact route; SQL verifies actual read capability
  return suffix === "" || suffix === "/" || suffix === DIRECTOR_LANDING || suffix === DIRECTOR_LANDING + "/";
}

export function directorNavigation(authority: InstitutionalAuthority | null, schoolId: string, userId: string): NavItem[] {
  if (!authority || authority.schoolId !== schoolId || authority.userId !== userId ||
      !isDirectorRole(authority.membershipRole) || !authority.capabilities.includes("dashboard.read")) return [];
  return [{href: `/escola/${schoolId}/direccao`, label: "Direcção", icon: "LayoutDashboard"}];
}
