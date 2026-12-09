import { z } from "zod";
import { papelEscolaSchema } from "@/lib/roles";

export const INSTITUTIONAL_STAFF_ROLES = ["diretor", "diretor_pedagogico"] as const;
export type InstitutionalStaffRole = typeof INSTITUTIONAL_STAFF_ROLES[number];

export const INSTITUTIONAL_STAFF_LABELS: Record<InstitutionalStaffRole, string> = {
  diretor: "Director da escola",
  diretor_pedagogico: "Director pedagógico",
};

export const schoolStaffPapelSchema = papelEscolaSchema.or(z.enum(INSTITUTIONAL_STAFF_ROLES));

export function isInstitutionalStaffRole(role: unknown): role is InstitutionalStaffRole {
  return role === "diretor" || role === "diretor_pedagogico";
}

// Release gate; never a permission check. All changes still go through the
// existing school staff writer with its own tenant and actor checks.
export function institutionalStaffEnabled(): boolean {
  return process.env.NEXT_PUBLIC_KLASSE_INSTITUTIONAL_STAFF === "true";
}

export function canAssignInstitutionalStaff(papel: string | null, globalActor: boolean): boolean {
  return globalActor || papel === "admin" || papel === "admin_escola" || papel === "staff_admin";
}
