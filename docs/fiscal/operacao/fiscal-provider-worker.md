# Fiscal Provider worker — phase 3 foundation (sandbox)

Status: versioned proposal; no production application, no scheduler, no external call. Only mock/sandbox connections can be claimed. Existing fiscal, financial and native-engine tables remain unchanged.

## Model

- `fiscal_operations` stays the immutable request and outbox (append-only; its `status` records admission only).
- `fiscal_operation_processing` holds all mutable processing state, one row per operation, created atomically with the request by trigger: `queued → leased → succeeded | failed | retry | reconcile | dead`.
- `fiscal_operation_events` is append-only and written in the same transaction as every transition (`enqueued`, `claimed`, `reclaimed`, `succeeded`, `failed`, `retry_scheduled`, `reconcile_scheduled`, `dead`) with fencing token, attempt, worker and mode.
- Both tables are RLS-enabled and private to `service_role`; school users cannot read them. A guard trigger pins identity, keeps terminal states final, prevents fencing/attempt regression and forged rows.

## Lifecycle contract

- `fiscal_provider_claim_sandbox(worker, lease 15–600 s, limit 1–50)` claims due work with `SKIP LOCKED` (concurrent workers never share an operation), increments the fencing token and share-locks the connection so claim and disable serialize. Disabled connections are never claimed.
- An expired lease is never re-issued blindly: the previous attempt may have reached the provider, so it is reclaimed in **reconcile** mode with a new token.
- `fiscal_provider_complete_sandbox(operation, token, outcome, …)` accepts only the current token; a stale holder gets `FISCAL_LEASE_FENCED`. The token, not the wall clock, is the authority.
- Outcomes: `issued` (requires the provider document reference) → succeeded; `rejected` → failed; `retryable` (provider provably not reached) → retry, or stays reconcile in reconcile mode; `unknown` → reconcile; `not_found` (reconcile only, provider proved non-issuance) → retry. Exponential backoff 30 s … 1 h. After 8 attempts, or an exhausted expired lease, the operation is `dead`: manual resolution, never another automatic attempt.

## Worker (TypeScript)

`apps/web/src/lib/fiscal/providers/worker.ts` (`processFiscalSandboxBatch`) and `postgres-work-store.ts`. Sequential, bounded batch; per-call timeout must leave half of the lease. Connection and request snapshot are loaded server-side from the outbox; identity (operation id, idempotency key, document type) comes from row columns, never from the payload; amounts must be decimal strings. A failure after the provider call started is `unknown`, never `retryable`. Resolution failures (disabled connection, tenant mismatch, production) never reach the provider. Not registered in Inngest or any route.

## Evidence (CI, disposable PostgreSQL 17)

- `fiscal_provider_pg17_worker_assert.sql`: privileges/RLS, bounded arguments, fencing, expiry → reconcile, backoff, audit trail, unknown never re-issued, rejection final, attempt exhaustion, disabled connection, regression/forgery guards.
- `fiscal_provider_pg17_concurrency.sql` K1–K4 (two real sessions, blocking proven): concurrent claims receive distinct work without waiting; a stale holder waits for the reclaim and is fenced; the current holder completing after expiry beats a reclaimer; claim waits for an in-flight disable and claims nothing.
- `fiscal-provider-worker.spec.ts` (decisions) and `fiscal-provider-worker-pg.spec.ts` (real lifecycle against PG17, including crash before and after the provider issued: the second recovers the same document, no second issuance).

## Not covered (separate gates)

Scheduler/Inngest activation, official documents and webhook events, credit notes, atomic payment integration, private credentials, real partner adapter, Super Admin manual resolution of `dead` operations, authenticated read projections, full migration-history replay and hosted advisors.
