import { papelEscolaSchema } from "@/lib/roles";

export const INSTITUTIONAL_STAFF_ROLES = ["diretor", "diretor_pedagogico"] as const;
export type InstitutionalStaffRole = typeof INSTITUTIONAL_STAFF_ROLES[number];

export const INSTITUTIONAL_STAFF_LABELS: Record<InstitutionalStaffRole, string> = {
  diretor: "Director da escola",
  diretor_pedagogico: "Director Pedagógico",
};

export const SCHOOL_STAFF_DISPLAY_LABELS = {
  ...INSTITUTIONAL_STAFF_LABELS,
  admin_financeiro: "Director-Geral",
  admin: "Administrador (legado · Pedagógico)",
  admin_escola: "Administrador da escola",
  secretaria: "Secretaria",
} as const;

// Presentation and provisioning contract only. Never use these labels or portal
// paths as authorization, and never translate an existing membership to another role.
export const SUPER_ADMIN_CANONICAL_STAFF_ROLES = ["admin_financeiro", "diretor_pedagogico", "secretaria", "diretor"] as const;
export type SuperAdminCanonicalStaffRole = typeof SUPER_ADMIN_CANONICAL_STAFF_ROLES[number];
export function isSuperAdminCanonicalStaffRole(role: unknown): role is SuperAdminCanonicalStaffRole {
  return SUPER_ADMIN_CANONICAL_STAFF_ROLES.some(candidate => candidate === role);
}

export const schoolStaffPapelSchema = papelEscolaSchema;

export function isInstitutionalStaffRole(role: unknown): role is InstitutionalStaffRole {
  return role === "diretor" || role === "diretor_pedagogico";
}

// Release gate; never a permission check. All changes still go through the
// existing school staff writer with its own tenant and actor checks.
export function institutionalStaffEnabled(): boolean {
  return process.env.NEXT_PUBLIC_KLASSE_INSTITUTIONAL_STAFF === "true";
}

export const DIRECTOR_GENERAL_STAFF_ROLES = ["secretaria", "financeiro", "diretor_pedagogico"] as const;

export function canDirectorGeneralManageRole(role: unknown): boolean {
  return DIRECTOR_GENERAL_STAFF_ROLES.some(candidate => candidate === role);
}

export function canAssignInstitutionalStaff(papel: string | null, globalActor: boolean, target?: unknown): boolean {
  return globalActor || papel === "admin" || papel === "admin_escola" || papel === "staff_admin" ||
    (papel === "admin_financeiro" && target === "diretor_pedagogico");
}
