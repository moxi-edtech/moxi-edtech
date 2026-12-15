/**
 * Shared response contract for canonical write APIs.
 * Clients must treat `revalidate_required: true` as an obligation to call
 * `afterCanonicalWrite` (invalidate S4/S5 cache + re-read domain intelligence).
 * A 2xx body is never proof that operational pendencies are resolved.
 */
export type CanonicalWriteRevalidation = {
  revalidate_required: true;
  escola_id: string;
  /** Present when the server could compute a post-write intelligence snapshot. */
  domain_snapshot_version?: string | null;
  ano_letivo?: number | null;
};

export function canonicalWriteRevalidation(
  escolaId: string,
  opts?: { domainSnapshotVersion?: string | null; anoLetivo?: number | null }
): CanonicalWriteRevalidation {
  return {
    revalidate_required: true,
    escola_id: escolaId,
    domain_snapshot_version: opts?.domainSnapshotVersion ?? null,
    ano_letivo: opts?.anoLetivo ?? null,
  };
}
