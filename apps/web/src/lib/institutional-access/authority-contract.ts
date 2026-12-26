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
        !expected.every(c => caps.has(c))) return null;
    const extras = [...caps].filter(c => !(expected as readonly Capability[]).includes(c));
    const examCaps = ["exams.read","exams.review","exams.approve"] as const;
    const assignmentCaps = ["classes.read","teachers.read","teachers.assign"] as const;
    const classCaps = ["classes.create","classes.edit"] as const;
    const assignmentChangeCaps = ["teachers.replace","teachers.remove"] as const;
    const timetableCaps = ["schedules.read","schedules.publish_initial"] as const;
    // Wire contract of the approved per-school domain gates. These are allowed
    // payload shapes, never inferred grants from a preset or the portal.
    const domainReadCaps = ["students.read","attendance.read","lessons.review","reports.academic",
      "calendar.read","calendar.manage","academic.close","academic.settings.manage",
      "teachers.workload.manage","teachers.regime.manage"] as const;
    const academicDocumentCaps = ["documents.academic.read","documents.academic.issue"] as const;
    const examAuthoringCaps = ["exams.author","exams.distribute","exams.print"] as const;
    const domainCaps: readonly Capability[] = [...domainReadCaps,...academicDocumentCaps,...examAuthoringCaps];
    const allowedExtras: readonly Capability[] = [...examCaps,...assignmentCaps,...classCaps,...assignmentChangeCaps,...timetableCaps,"schedules.sync_assignments","schedules.manage","grades.read","grades.reopen","grades.write",...domainCaps];
    // DG receives only the certified class/teacher/timetable bundle. The
    // SQL authority still owns per-school gates; never infer these from role.
    const generalDirectorExtras: readonly Capability[] = [...assignmentCaps,...classCaps,...assignmentChangeCaps,...timetableCaps,"schedules.sync_assignments","schedules.manage"];
    if (v.membership_role === "diretor" && extras.some(c=>!generalDirectorExtras.includes(c))) return null;
    if (extras.some(c => !allowedExtras.includes(c)) ||
        (examCaps.some(c => caps.has(c)) && !examCaps.every(c => caps.has(c))) ||
        (assignmentCaps.some(c => caps.has(c)) && !assignmentCaps.every(c => caps.has(c))) ||
        (classCaps.some(c=>caps.has(c)) && (!classCaps.every(c=>caps.has(c)) || !assignmentCaps.every(c=>caps.has(c)))) ||
        (assignmentChangeCaps.some(c=>caps.has(c)) && (!assignmentChangeCaps.every(c=>caps.has(c)) || !assignmentCaps.every(c=>caps.has(c)))) ||
        (timetableCaps.some(c => caps.has(c)) && (!timetableCaps.every(c => caps.has(c)) || !assignmentCaps.every(c=>caps.has(c)))) ||
        (caps.has("schedules.sync_assignments") && (!assignmentCaps.every(c=>caps.has(c)) || !assignmentChangeCaps.every(c=>caps.has(c)) || !timetableCaps.every(c=>caps.has(c)))) ||
        (caps.has("schedules.manage") && !caps.has("schedules.sync_assignments")) ||
        ((caps.has("grades.reopen") || caps.has("grades.write")) && !caps.has("grades.read")) ||
        (domainCaps.some(c => caps.has(c)) && !assignmentCaps.every(c => caps.has(c))) ||
        (caps.has("calendar.manage") && !caps.has("calendar.read")) ||
        (caps.has("academic.close") && (!caps.has("grades.read") || !caps.has("attendance.read"))) ||
        (academicDocumentCaps.some(c => caps.has(c)) && !academicDocumentCaps.every(c => caps.has(c))) ||
        (examAuthoringCaps.some(c => caps.has(c)) && (!examAuthoringCaps.every(c => caps.has(c)) || !examCaps.every(c => caps.has(c))))) return null;
  }
  // No live route is approved during this foundation; route approvals must
  // originate in an audited server registry, not candidateRouteTemplates.
  // The installed RPC still emits "operacoes" for the exact pedagogical role.
  // Validate that legacy wire contract above, then project the canonical
  // pedagogical portal. This changes presentation only, never capabilities.
  const portal: InstitutionalPortal = v.membership_role === "diretor_pedagogico" ? "admin" : v.portal as InstitutionalPortal;
  return {userId,schoolId,portal,membershipRole:v.membership_role,
    capabilities:[...caps],approvedRouteTemplates:[]};
}
