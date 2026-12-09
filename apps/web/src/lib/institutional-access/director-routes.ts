import type { InstitutionalAuthority } from "./authority-contract";
import type { NavItem } from "../sidebarNav";

export function isDirectorRole(role: unknown): role is "diretor_geral" | "diretor_pedagogico" {
  return role === "diretor_geral" || role === "diretor_pedagogico";
}

export function directorDashboardPath(role: "diretor_geral" | "diretor_pedagogico") {
  return role === "diretor_geral" ? "/operacoes/dashboard" : "/admin/dashboard";
}

// Exact destination, no prefix or legacy role inheritance.
export const DIRECTOR_LANDING = "/direccao";
export function isDirectorSchoolPath(role: unknown, suffix: string): boolean {
  return isDirectorRole(role) && (suffix === "" || suffix === "/" ||
    suffix === directorDashboardPath(role) || suffix === directorDashboardPath(role)+"/" ||
    suffix === DIRECTOR_LANDING || suffix === DIRECTOR_LANDING+"/");
}

export function directorNavigation(authority: InstitutionalAuthority | null, schoolId: string, userId: string): NavItem[] {
  if (!authority || authority.schoolId !== schoolId || authority.userId !== userId ||
      !isDirectorRole(authority.membershipRole) || !authority.capabilities.includes("dashboard.read")) return [];
  return [{href: `/escola/${schoolId}${directorDashboardPath(authority.membershipRole)}`, label: "Dashboard", icon: "LayoutDashboard"}];
}
