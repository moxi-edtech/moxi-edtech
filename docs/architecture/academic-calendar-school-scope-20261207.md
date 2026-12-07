# Academic year scope and authority — PR #575
Date: 2026-12-07. Status: **partial validation; do not merge/deploy yet.**

## Production evidence (read-only)
- Zinga session 1991e4fa-4643-4f1c-a3ff-21851e010b2f (2025, inactive) was created 2026-12-07 02:04:58 UTC, after the end of the academic year, with three unlinked periods. The real 2026 session remains active.
- Audit records include CREATE from portal outro (authenticated) and CREATE from portal admin at exactly the same time, consistent with the explicit audit written by setup_active_ano_letivo. The exact HTTP caller cannot be established from these records.
- The dry-run validation body of supabase/ops/reconcile_zinga_unused_2025_session.sql ran against the live catalog and data in a READ ONLY transaction; it completed without dependency exceptions. No DML in production.
- Earlier checks of 57 reference columns found no linked operational records. FK discovery is repeated dynamically before any approved deletion.

## PostgreSQL 17.12 homologation
Using synthetic fixture year 2025 in existing synthetic school Alfa (never the production Zinga UUID), with 3 periods, existing active 2026 years in Alfa and Beta:
1. Execute approved body, assert target and periods absent and both active years unchanged, repeat operation, assert again, ROLLBACK: passed.
2. Add school-event FK to target, execute approved body inside a subtransaction, require DEPENDENCY exception and preserved session/periods, ROLLBACK: passed.
3. Insert five synthetic auth users + memberships (admin, secretaria, admin_financeiro, professor, aluno); SET LOCAL ROLE authenticated and per-user scoped JWT claims. All five see Alfa's year and no Beta years/periods; ROLLBACK: passed. This is DB RLS role simulation, not HTTP authentication.
4. Under an actual authenticated DB role with a synthetic admin membership, direct INSERT into anos_letivos created a past inactive session. Rolled back: **security contract failed**.
5. Under the same role, setup_active_ano_letivo with ano=2025 and ativo=false created a past inactive session despite 2026 active. Rolled back: **security contract failed**.
No synthetic year/user persisted.

## Installed SQL writer inventory (production catalog)
Seven function signatures matched INSERT/UPDATE/DELETE of anos_letivos. All SECURITY DEFINER, executable by authenticated; none executable by anon:
- aplicar_calendario_med_canonico_v1: published calendar and course mapping validation. Reuse; verify earlier-year and concurrency guard at DB boundary (API helper already rejects older than active).
- provisionar_escola_from_onboarding(uuid,uuid,uuid): canonical onboarding published year. Keep.
- setup_active_ano_letivo(uuid,jsonb): role/tenant check, but rollback flag accepted; inactive earlier-year writes bypass anti-rollback. Reproduced. Harden this existing writer.
- cutover_ano_letivo_v3 and cutover_ano_letivo_retroativo: existing lifecycle callers; preserve transition invariants, review atomicity and permissions with year-close sprint.
- cutover_ano_letivo_v1/v2: callable legacy alternatives; no indexed web caller found. v1 does not validate both session identities/order before deactivation; v2 can rewrite historical enrolments/finance and lacks forward-only check. Reconcile/restrict grants before rollout; do not blindly drop functions.

Direct table paths remain:
- anos_letivos RLS INSERT/UPDATE/DELETE uses is_staff_escola; authenticated has table grants; SELECT scoped to current tenant.
- periodos_letivos SELECT-only RLS and official source triggers; calendar events DML RLS is tenant-only with separate source protections.
- legacy admin/ano-letivo/upsert -> setup RPC; indexed caller only backup wizard.
- onboarding/session/rotate: direct deactivation and upsert in separate requests; legacy year can bypass 2026 guard.
- onboarding/session/repair-names: rewrites dates to civil-year boundaries including official sessions.
- onboarding/session/[sessionId] DELETE: force path still deletes historical dependent records for pre-2026 years in multiple requests.
- onboarding/session/[sessionId]/reassign: separate legacy reassignment surface, requires deeper audit with closure work.
- fechamentoAcademicoOrchestrator: direct deactivation/activation in separate requests; must migrate to existing atomic lifecycle authority before revoking direct update privileges.
- calendar/ajustes: direct year update + period RPC + audit across requests; official guard exists for 2026+, preserve school deadline capability but migrate to atomic narrow writer.

## Portal selector evidence
- Secretariat and school sessions APIs both query anos_letivos with school filter; no template-based selector source.
- Archive, Balcao, documents, matriculas and finance consumers use school-sessions. Finance price settings uses schoolSessionsClient with explicit escolaId. Calendar settings queries anos_letivos directly with school filter. The phantom is a real row, not simply a static option.
- Professor and Secretariat calendars resolve academic context and query school data. Updated both to pass the same resolved school explicitly (Secretariat READ and WRITE, Professor READ).
- Shared selector no longer constructs fallback option from unknown URL id, aborts stale requests, and scopes loaded options. Added static contract tests. Admission wizard contains a separate hardcoded display fallback 2025/2026; review along with remaining local year controls and context banner.
- Browser E2E with real authenticated portal sessions is still required; SQL read tests do not prove UI functionality or login.

## CI
On f16883483a573b0bc3428a538c1da63fe47495c8: 6 workflows passed, KLASSE Portal Consolidation failed full-unit-suite (1947 pass, 1 fail, 4 skipped). Failure was obsolete assertion requiring clone-action condition in settings-loading-skeletons.spec.ts; retained loading/empty-state assertions and added absence of removed year writers. New head requires fresh CI, not reuse of older success.

## Release gate
Keep #575 draft. Before production: close direct writes and legacy RPC bypass using existing canonical setup/transition/import authorities; review compatibility of direct callers, including the parallel year-close sprint; test DML denial for roles, cross-tenant and no-session cases and lifecycle positive controls on PostgreSQL 17; verify authenticated portal flow; confirm CI on latest head. Only then execute exact Zinga operation with reviewed snapshot, maintenance window, explicit opt-in, and repeat post-check. No automatic historical migration replay. No RLS change or deletion applied in production.

## Authority hardening — subsequent implementation

Candidate: `supabase/ops/candidate_academic_year_authority_575.sql`.
Regression: `supabase/ops/tests/regression_academic_year_authority_575.sql`.

- Exact installed definitions of the five affected functions were compared across the principal and homologation. The candidate preflight refuses source-definition drift, rather than overwriting unreviewed changes from another branch.
- Direct year and period DML and TRUNCATE privileges are removed from PUBLIC, anon and authenticated; direct school-year SELECT and the existing tenant RLS remain. Privileged server/maintenance grants are retained. Old cutover V1 and V2 lose authenticated EXECUTE.
- setup_active_ano_letivo no longer creates sessions or accepts rollback, arbitrary dates, deactivation, archived targets or pointer changes for an established school. It confirms the current session idempotently or activates a previously prepared MED session for first setup with no other sessions. Provisioning remains authoritative for the initial creation. Existing provisioning implementation already locks the school row.
- The canonical MED applicator and the two current cutovers take the same school row lock before year locks. Cutover requires active origin, adjacent inactive unarchived target, current tenant and authorized actor, and repeats MED readiness before changing data. V3 raises before activation if the existing enrollment RPC returns errors. Retroactive path retains pending-history archival behavior.
- The existing bulk-period RPC becomes a deadline-only writer for existing active school-wide periods. School admin/direction can edit deadlines; identity, dates, weights and official source remain immutable. Official preparation owns new periods. Legacy manual historical setup or repair must be explicitly handled by KLASSE's existing privileged reconciliation, not tenant self-service.
- Calendar adjustments no longer write the year row. The old rotate, repair-names, DELETE and reassign endpoints return deterministic 410 without mutation (no indexed active callers found). The closure orchestrator calls the existing V3 RPC instead of two independent pointer updates. This deliberately consolidates the worker's activation with standard cutover including its existing enrollment logic; it requires a realistic enrollment/closure regression before release.

### Verified on PostgreSQL 17.12 (rollback rehearsal)

Executed the final candidate without its final COMMIT and the versioned regression in the same transaction in `klasse-homologacao`, then ROLLBACK. Result returned passed=true.
- Direct INSERT, UPDATE, DELETE, TRUNCATE denied; legacy cutover EXECUTE denied; anon direct DML denied via ACL assertions.
- Prior-year creation, rollback flag, changed dates, wrong tenant and generic setup bypass of standard transition denied.
- Existing active setup is idempotent; deadline changes permitted, new periods and changed weight denied; prior deadline restored.
- V3 transitions synthetic 2025 active to published 2026 target, rejects stale replay, leaves Beta unchanged.
- Retroactive transition retains archive-with-pending state; MED preparation reuse and first activation succeed.
- All fixture rows and temporary DDL changes rolled back. No production DDL/DML.

### Remaining gates
No production migration or deployment. The SQL is a staged incremental candidate, not yet registered as a CLI-generated migration (CLI unavailable in this execution). Do not merge only the frontend: deployment of compatible app + DB changes must be coordinated. CI on final commit pending; real enrollment promotion/rollback and concurrent transaction tests, authenticated HTTP and cross-branch reconciliation with ongoing year-end work remain. No claims of complete closure of all unrelated academic writers; direct calendar-event policy and historical import permissions require their own review if scope expands.
