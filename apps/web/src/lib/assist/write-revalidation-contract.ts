/**
 * Shared response contract for canonical write APIs.
 * Clients must treat `revalidate_required: true` as an obligation to call
 * `afterCanonicalWrite` (invalidate S4/S5 cache + re-read domain intelligence).
 * A 2xx body is never proof that operational pendencies are resolved.
 *
 * Concurrency obligations on writers:
 * - Price (update_price): client sends expected_valor_base; server compare-and-set → 409 if stale
 * - Import: client sends stagingRevision; server rejects mismatch; serialization → IMPORT_RETRY
 * - Reconcile: optional idempotency_key; prior report never deleted
 */
export type CanonicalWriteRevalidation = {
  revalidate_required: true;
  escola_id: string;
  /** Present when the server could compute a post-write intelligence snapshot. */
  domain_snapshot_version?: string | null;
  ano_letivo?: number | null;
  /** Optional server-side write token when the writer supports idempotent replay. */
  write_token?: string | null;
};

export function canonicalWriteRevalidation(
  escolaId: string,
  opts?: {
    domainSnapshotVersion?: string | null;
    anoLetivo?: number | null;
    writeToken?: string | null;
  }
): CanonicalWriteRevalidation {
  return {
    revalidate_required: true,
    escola_id: escolaId,
    domain_snapshot_version: opts?.domainSnapshotVersion ?? null,
    ano_letivo: opts?.anoLetivo ?? null,
    write_token: opts?.writeToken ?? null,
  };
}
