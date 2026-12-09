import { recognizedCapabilities, type Capability, type InstitutionalPortal } from "./catalog";
import type { InstitutionalPresentationSnapshot } from "./workspace";

export type InstitutionalAuthority = InstitutionalPresentationSnapshot & {
  membershipRole: string;
  capabilities: readonly Capability[];
  summary?: {alunos:number;turmas:number;docentes:number}|null;
};
const portals: readonly InstitutionalPortal[] = ["admin","operacoes","secretaria","financeiro"];
// Only approved legacy bridge roles; no CRM or proposed institutional preset.
const legacyRoles = new Set(["admin","admin_escola","staff_admin","admin_financeiro","secretaria","admin_secretaria","admin_secretario","secretaria_financeiro","financeiro","diretor_geral","diretor_pedagogico"]);
export function parseInstitutionalAuthority(value: unknown, userId: string, schoolId: string): InstitutionalAuthority | null {
  if (!value || typeof value !== "object" || Array.isArray(value) || !userId || !schoolId) return null;
  const v = value as Record<string,unknown>;
  if (v.user_id !== userId || v.school_id !== schoolId || typeof v.membership_role !== "string" ||
      !legacyRoles.has(v.membership_role) || !portals.includes(v.portal as InstitutionalPortal) ||
      !Array.isArray(v.capabilities) || !Array.isArray(v.approved_route_templates) ||
      v.approved_route_templates.length !== 0) return null;
  const caps = recognizedCapabilities(v.capabilities);
  if (caps.size !== v.capabilities.length || !caps.has("dashboard.read")) return null;
  if (v.membership_role === "diretor_geral" || v.membership_role === "diretor_pedagogico") {
    const expected: readonly Capability[] = ["dashboard.read","academic.summary","staff.summary"];
    if (v.portal !== (v.membership_role === "diretor_geral" ? "operacoes" : "admin") ||
        caps.size !== expected.length || !expected.every(c => caps.has(c))) return null;
    const raw=v.summary as Record<string,unknown>|null|undefined;
    if(raw!==null&&raw!==undefined&&(!raw||typeof raw!=="object"||!["alunos","turmas","docentes"].every(k=>typeof raw[k]==="number"&&Number.isSafeInteger(raw[k])&&Number(raw[k])>=0)))return null;
    return {userId,schoolId,portal:v.portal as InstitutionalPortal,membershipRole:v.membership_role,
      capabilities:[...caps],approvedRouteTemplates:[],summary:raw?{alunos:Number(raw.alunos),turmas:Number(raw.turmas),docentes:Number(raw.docentes)}:null};

  }
  // No live route is approved during this foundation; route approvals must
  // originate in an audited server registry, not candidateRouteTemplates.
  return {userId,schoolId,portal:v.portal as InstitutionalPortal,membershipRole:v.membership_role,
    capabilities:[...caps],approvedRouteTemplates:[]};
}
