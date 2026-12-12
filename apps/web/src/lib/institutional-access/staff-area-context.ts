/**
 * Presentation contract for the shadow-only, tenant-scoped minhas_areas RPC.
 * NOT an authorization source. Never use this projection in a guard or writer.
 * Until the identity foundation is reconciled and authoritative, no live caller.
 * Route destinations reuse the current K12 workspaces; no role switch or cookie.
 */
const areaRoutes = {
  docencia: "/professor",
  secretaria: "/secretaria/dashboard",
  pedagogico: "/admin/dashboard",
  financeiro: "/financeiro",
  direccao: "/direccao",
} as const;

export type StaffArea = keyof typeof areaRoutes;
export type StaffAreaScope = Readonly<{
  subjectId: string;
  schoolId: string;
  poloId: string | null;
}>;
export type StaffAreaLink = Readonly<{ area: StaffArea; href: string }>;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function isArea(value: unknown): value is StaffArea {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(areaRoutes, value);
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/** Bind presentation to the exact authenticated subject and requested scope.
 * Do not infer a school-wide grant from a null polo or vice versa.
 * Unknown/duplicate area identifiers fail closed; no role/JWT fallback.
 */
export function projectStaffAreas(payload: unknown, scope: StaffAreaScope): readonly StaffAreaLink[] | null {
  if (!uuid.test(scope.subjectId) || !uuid.test(scope.schoolId) ||
      (scope.poloId !== null && !uuid.test(scope.poloId))) return null;
  if (!isRecord(payload) || payload.version !== 1 || payload.mode !== "shadow" || payload.authoritative !== false ||
      payload.subject_id !== scope.subjectId || payload.school_id !== scope.schoolId ||
      payload.polo_id !== scope.poloId || !Array.isArray(payload.areas) ||
      payload.areas.length > Object.keys(areaRoutes).length) return null;
  const areas = new Set<StaffArea>();
  for (const area of payload.areas) {
    if (!isArea(area) || areas.has(area)) return null;
    areas.add(area);
  }
  return (Object.keys(areaRoutes) as StaffArea[]).filter(area => areas.has(area))
    .map(area => ({ area, href: "/escola/" + scope.schoolId + areaRoutes[area] + (scope.poloId === null ? "" : "?polo_id=" + encodeURIComponent(scope.poloId)) }));
}

/** The requested context is explicit; never redirect to a privileged default
 * when a previously available area has been removed. */
export function resolveStaffArea(links: readonly StaffAreaLink[], requested: unknown): StaffAreaLink | null {
  if (!isArea(requested)) return null;
  return links.find(link => link.area === requested) ?? null;
}

export function showStaffAreaTabs(links: readonly StaffAreaLink[]): boolean {
  return links.length > 1;
}
