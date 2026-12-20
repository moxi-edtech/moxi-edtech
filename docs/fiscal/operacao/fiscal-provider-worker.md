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

## Manual resolution of dead operations (migration 20280326000300)

- Authority: only an active Super Admin session. `fiscal_provider_resolve_dead_sandbox` is SECURITY DEFINER, derives the actor from `auth.uid()` and re-checks `public.is_super_admin()`; `service_role` cannot execute it and cannot leave `dead` by updating the row (guard: a status change out of `dead` must point to the resolution taken for that exact fencing token and attempt count, so older decisions cannot be replayed).
- Decisions (reason 10–1000 characters, idempotency key mandatory): `requeue_reconcile` → reconcile; `confirm_not_issued` (evidence reference) → retry in issue mode; `confirm_issued` (evidence plus provider document id and number) → succeeded; `abandon` → failed with `MANUAL_ABANDONED`. Each decision is an append-only `fiscal_operation_resolutions` row (actor, role, company, reason, evidence, before/after status, previous error, token, attempts) plus a `resolved` event, in one transaction.
- Concurrency: decisions serialize on the processing row; a second decision on the same operation is refused (`FISCAL_OPERATION_NOT_DEAD`); a double submit with the same key returns the first decision; the same key with different content or another actor is a conflict.
- Supervised attempt: the attempt counter is not reset, so after a decision the worker makes one attempt and any non-final outcome (including a `not_found` proof) returns the operation to `dead` for the next decision. Nothing is re-issued automatically after exhaustion.
- Super Admin API (caller session, `no-store`, no service role): `GET /api/super-admin/fiscal/operacoes-mortas` (keyset page ≤ 50) and `POST /api/super-admin/fiscal/operacoes-mortas/{operationId}/resolucao`. Screen: Super Admin → Saúde da rede → separador Fiscal (queue, reason, evidence and document fields per decision; one idempotency key per opened form, so a retried submit is never a second decision). School users cannot read the resolutions ledger.
- Evidence: `fiscal_provider_pg17_resolution_assert.sql` D1–D9, races K5–K6 in `fiscal_provider_pg17_concurrency.sql`, `fiscal-provider-dead-resolution.spec.ts`, and the PG17 integration case "Super Admin confirms non-issuance, the worker issues once". The PG17 fixture models `auth.uid()`, `profiles` and `is_super_admin()` with the same body as main; the real Supabase auth path , the HTTP routes and the rendered screen are not exercised in CI (the screen logic and wiring are covered by `fiscal-provider-dead-resolution-ui.spec.ts`).

## Not covered (separate gates)

Scheduler/Inngest activation, official documents and webhook events, credit notes, atomic payment integration, private credentials, real partner adapter, resolution history view for Super Admin, authenticated read projections, full migration-history replay and hosted advisors.
