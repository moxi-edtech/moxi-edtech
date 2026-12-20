# Incident 2026-12-09 — middleware resilience
Production evidence: HTTP 503 at 14:45:34 UTC; middleware wall time 9999ms. Supabase edge logs in the inspected window had zero 5xx. Cloudflare logs sampled at 10%; exact affected school request was not correlated.

## Candidate
- Request-scoped cancellation and timing for session rotation, Auth network, profile/membership, school resolution and Redis. Logs use fixed stage labels; no JWTs or upstream URLs. Timings logged for 5xx or >=1s.
- Memoize signed context decoding and fresh DB context within the same request only; profile and membership reads parallel after authoritative user lookup. No new cross-request authorization cache or RLS change. Password rotation RPC and director live guard remain independent.
- Shared refresh is aborted only when the last waiter leaves; an individual waiter can cancel independently. Cancellation is transport-level; a remote SQL transaction that has already started is not guaranteed to stop. No new SQL migration.
- Static branded 503 document with no-store, Retry-After 30, no automatic POST replay; APIs retain JSON.
- Synthetic availability check uses the existing test school and a least-privileged dedicated professor (no real school user, no service-role token). No write endpoint exercised; login naturally generates a session.

## Release gates
1. Typecheck Web and shared consumers, unit tests including refresh races and public-route contract, Cloudflare runtime compatibility for AbortSignal.any and timer semantics.
2. Homologate authenticated roles, stale/revoked JWT, invalid refresh, dual bearer/cookie, foreign tenant, RSC/server actions, no automatic replay, and no-store response headers. Inject stalled Auth, PostgREST and Redis calls; verify abort, 503 within budget and no late cookie writes. Measure before/after p50/p95/p99, including cold start.
3. Confirm no existing monitor duplicates this job. Configure synthetic professor only after verifying the fixture and explicit approval for CI quota use. Set repository secrets KLASSE_PROBE_IDENTIFIER/PASSWORD; enable variable KLASSE_AVAILABILITY_ENABLED=true only with a confirmed free runner budget. Schedule is every two hours (not immediate alerting); subscribe to Actions failures. Configure Cloudflare error-alert policy separately if included in existing plan. No resources created, no credentials provisioned by this PR.
4. Merge/deploy only after CI and homologation. No replay, no migrations, no paid upgrade.
