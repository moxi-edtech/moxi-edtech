/** Subscription and institutional lifecycle states are distinct.
 * Preserve existing non-active mappings; never persist the subscription spelling
 * "activa" as an institutional status. The database's school guard expects "ativa".
 */
export function schoolStatusFromSubscription(status: string): string {
  return status === "activa" ? "ativa" : status;
}
