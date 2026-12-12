import type { InstitutionalAuthority } from "./authority-contract";
import type { NavItem } from "../sidebarNav";
import { getDefaultK12PortalPathForRole } from "../permissions";

export function isDirectorRole(role: unknown): role is "diretor" | "diretor_pedagogico" {
  return role === "diretor" || role === "diretor_pedagogico";
}

// Exact aliases point only to an already-authorized academic workspace.
// Neither the route registry nor the requested area grants capabilities.
export const DIRECTOR_LANDING = "/direccao";
export type DirectorArea = "dashboard" | "notas" | "provas" | "docencia" | "turmas" | "professores" | "horarios" | "curriculo" | "reaberturas" | "alunos";
const pedagogicalAliases: ReadonlyMap<string, DirectorArea> = new Map([
  ["/admin/dashboard", "dashboard"],
  ["/admin/notas", "notas"], ["/operacoes/notas", "notas"],
  ["/admin/provas", "provas"], ["/operacoes/provas", "provas"],
  ["/admin/turmas", "turmas"], ["/operacoes/turmas", "turmas"],
  ["/admin/professores", "professores"], ["/operacoes/professores", "professores"], ["/professores", "professores"],
  ["/horarios/quadro", "horarios"], ["/operacoes/horarios/quadro", "horarios"],
  ["/admin/configuracoes/turmas", "curriculo"], ["/operacoes/configuracoes/turmas", "curriculo"],
]);
const areaCapabilities = {
  dashboard: ["dashboard.read"], notas: ["grades.read"],
  provas: ["exams.review", "exams.approve"],
  docencia: ["classes.read", "teachers.read", "teachers.assign"],
  turmas: ["classes.read", "teachers.read", "teachers.assign"],
  professores: ["classes.read", "teachers.read", "teachers.assign"],
  horarios: ["teachers.assign", "schedules.read"],
  curriculo: ["curriculum.read", "curriculum.manage"],
  reaberturas: ["grades.read", "grades.reopen"], alunos: ["students.read"],
} as const;

export function directorRouteAlias(suffix: string, role: unknown): DirectorArea | null {
  if (role !== "diretor_pedagogico") return null;
  return pedagogicalAliases.get(suffix.replace(/\/$/, "")) ?? null;
}

export function isDirectorSchoolPath(suffix: string, role?: unknown): boolean {
  return directorRouteAlias(suffix, role) !== null ||
    suffix === "" || suffix === "/" || suffix === DIRECTOR_LANDING || suffix === DIRECTOR_LANDING + "/";
}

// Dashboard historically accepts ?area for existing bookmarks. All other aliases
// fix the destination area, regardless of the caller's query string.
export function rewriteDirectorQuery(query: URLSearchParams, area: DirectorArea) {
  if (area !== "dashboard") query.set("area", area);
}

export function canAccessDirectorArea(authority: InstitutionalAuthority | null, area: unknown): boolean {
  if (!authority || authority.membershipRole !== "diretor_pedagogico") return false;
  const selected = area === undefined ? "dashboard" : area;
  if (typeof selected !== "string" || !Object.prototype.hasOwnProperty.call(areaCapabilities, selected)) return false;
  return areaCapabilities[selected as DirectorArea].every(capability => authority.capabilities.includes(capability));
}

export function directorNavigation(authority: InstitutionalAuthority | null, schoolId: string, userId: string): NavItem[] {
  if (!authority || authority.schoolId !== schoolId || authority.userId !== userId ||
      !isDirectorRole(authority.membershipRole) || !authority.capabilities.includes("dashboard.read")) return [];
  return [{href: getDefaultK12PortalPathForRole(authority.membershipRole, schoolId), label: "Dashboard", icon: "LayoutDashboard"}];
}
