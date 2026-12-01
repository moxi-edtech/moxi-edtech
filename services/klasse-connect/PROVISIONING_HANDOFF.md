# KLASSE Connect school provisioning — P0 handoff
Status: candidate; no production changes. Keep PR Draft until release gates pass.

## Implemented
- Explicit global-admin configuration, private pre-association authorization, atomic transfer on real modem association, audit and stale-write guard.
- Existing school_modem remains the effective source of truth once associated; no extra school installation steps.
- Service-only RPC with active global profile check, same-origin API and all global feature gates.
- Existing Super Admin Connect page and activation modal.
- Worker START: all four school gates revalidated under the existing school_modem lock, plus test requester active membership, including admin_financeiro. Existing live checks for manual, finance and automation preserved. Invalid leased jobs terminate not_sent/business_invalidated without payload. Already authorized physical submissions cannot be recalled; ACK and reconciliation preserved.
- Isolated PG17 SQL and independent-session race fixtures; generation of incremental migration using pinned Supabase CLI in CI. Base migration remains byte-for-byte unchanged.
- Full-schema workflow also generates the incremental migration before disposable replay and asserts grants and START guard.

## Release blockers
- Confirm incremental-migration CI result, download generated SQL, commit it with its exact ledger version and narrow fiscal-scope allowlist/digest. Re-run CI after committing, ensure the old compiler excludes this successor. No migration applied.
- Verify isolated PG17 results, role grants and actual schema test, including suspended/deleted school policy, actual k12 roles and concurrent permission revocation.
- Verify opt-in event preferences and pending work policy on reactivation; no automatic retroactive sends or quota changes assumed.
- Verify API auth/CSRF, typecheck and visual desktop/mobile; real Windows installer v0.1.1, modem, test/manual/finance/automation, history and acknowledgement. A software-only runner is not physical homologation.
- Remote Mac command timed out again; local execution container has no PostgreSQL or Supabase CLI. No tests or generated migration claimed until results are retrieved.

