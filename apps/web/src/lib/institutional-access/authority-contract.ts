import { recognizedCapabilities, type Capability, type InstitutionalPortal } from "./catalog";
import type { InstitutionalPresentationSnapshot } from "./workspace";

export type InstitutionalAuthority = InstitutionalPresentationSnapshot & {
  membershipRole: string;
  capabilities: readonly Capability[];
};
const portals: readonly InstitutionalPortal[] = ["admin","operacoes","secretaria","financeiro"];
// Only approved legacy bridge roles; no CRM or proposed institutional preset.
const legacyRoles = new Set(["admin","admin_escola","staff_admin","admin_financeiro","secretaria","admin_secretaria","admin_secretario","secretaria_financeiro","financeiro","diretor","diretor_pedagogico"]);
export function parseInstitutionalAuthority(value: unknown, userId: string, schoolId: string): InstitutionalAuthority | null {
  if (!value || typeof value !== "object" || Array.isArray(value) || !userId || !schoolId) return null;
  const v = value as Record<string,unknown>;
  if (v.user_id !== userId || v.school_id !== schoolId || typeof v.membership_role !== "string" ||
      !legacyRoles.has(v.membership_role) || !portals.includes(v.portal as InstitutionalPortal) ||
      !Array.isArray(v.capabilities) || !Array.isArray(v.approved_route_templates) ||
      v.approved_route_templates.length !== 0) return null;
  const caps = recognizedCapabilities(v.capabilities);
  if (caps.size !== v.capabilities.length || !caps.has("dashboard.read")) return null;
  if (v.membership_role === "diretor" || v.membership_role === "diretor_pedagogico") {
    const expected = ["dashboard.read", "academic.summary", "curriculum.read", "curriculum.manage"] as const;
    if (v.portal !== (v.membership_role === "diretor" ? "admin" : "operacoes") ||
        !expected.every(c => caps.has(c)) || !(caps.size === expected.length || (v.membership_role === "diretor_pedagogico" && caps.size === expected.length+3 && ["exams.read","exams.review","exams.approve"].every(c => caps.has(c as Capability))))) return null;
  }
  // No live route is approved during this foundation; route approvals must
  // originate in an audited server registry, not candidateRouteTemplates.
  return {userId,schoolId,portal:v.portal as InstitutionalPortal,membershipRole:v.membership_role,
    capabilities:[...caps],approvedRouteTemplates:[]};
}
