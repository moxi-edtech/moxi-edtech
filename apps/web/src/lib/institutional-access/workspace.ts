import { recognizedCapabilities, type InstitutionalPortal } from "./catalog";
import { composeInstitutionalNavigation } from "./navigation";
import { selectInstitutionalMetrics, projectInstitutionalMetrics, type InstitutionalMetricValues } from "./dashboard";

/** Contract for a future server-side authority adapter.
 * These fields must be derived from a current authenticated school membership,
 * not accepted from a client request, CRM record, preset or stale JWT.
 * This projection does not authenticate the snapshot or authorize an operation. */
export type InstitutionalPresentationScope = {
  userId: string;
  schoolId: string;
  portal: InstitutionalPortal;
};
export type InstitutionalPresentationSnapshot = InstitutionalPresentationScope & {
  capabilities: readonly unknown[];
  approvedRouteTemplates: readonly string[];
};
export function composeInstitutionalWorkspace(
  expected: InstitutionalPresentationScope,
  snapshot: InstitutionalPresentationSnapshot | null,
  alreadyAuthorizedValues: InstitutionalMetricValues = {},
) {
  if (!snapshot || !expected.userId || !expected.schoolId ||
      snapshot.userId !== expected.userId || snapshot.schoolId !== expected.schoolId ||
      snapshot.portal !== expected.portal) {
    return {navigation:[], metricIds:[], values:{}};
  }
  const caps = [...recognizedCapabilities(snapshot.capabilities)];
  return {
    navigation:composeInstitutionalNavigation(expected.portal,caps,snapshot.approvedRouteTemplates),
    metricIds:selectInstitutionalMetrics(caps),
    values:projectInstitutionalMetrics(caps,alreadyAuthorizedValues),
  };
}
