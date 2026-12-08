# Academic calendar authority — release gate (2026-12-08)

## Product contract

Calendar settings display the active school year only. The official dates and period weights are plain text; the only period mutation is the grade-entry deadline. Historical read access remains in existing academic consumers. Local events remain available; do not add a second calendar or history store.

## Evidence

- PR #575 is on main and included in the production application deployment.
- The versioned migration `20261207093613_academic_year_authority_575.sql` already exists. Do not replay historical migrations or create a duplicate.
- Read-only catalog checks on 2026-12-08 showed authenticated table DML grants on production years and periods, and EXECUTE grants on legacy cutover v1/v2. Homologation denies these table and function privileges.
- Production hashes for the five current RPCs match the versioned migration's preflight. Homologation has different definitions consistent with the already hardened variant. Verify the migration ledger and installed definitions before any apply; production subsequently returned a database accessibility error.

## Release blockers

1. The existing migration narrows arbitrary setup and removes direct writes, but the canonical MED preparer and V3/retroactive transition still allow school roles. The product decision to reserve official creation and activation to KLASSE requires central authorization of those writes, with a defined central execution path and preservation of tenant scoping and initial provisioning. Do not silently treat a school-authorized formal cutover as central authorization.
2. Review the closure worker and legacy synchronous closing route: both still perform a direct legacy-period deadline update before 2026. Reuse a narrowly authorized existing period writer or explicitly retire the legacy path; do not accidentally leave historic closures half-complete.
3. Re-run the PostgreSQL 17 regression (including live-session denial), positive provisioning, realistic enrollment and finance transition controls, concurrent transitions and negative tests for school and cross-tenant roles. The migration must not be applied in production before these checks and the actual ledger are verified.
4. Confirm historical reads, role-specific deadline changes, and local-event policy protections; test the calendar on mobile. Full CI and coordinated production deployment are required.

No production data was altered, no historical year was deleted, and no financial changes were made.

## Compatibility verification — 2026-12-08

- Homologation PostgreSQL 17.12: migration 20261207093613 is registered. Re-executed the existing rollback-only SQL regression; final passed=true. Initial activation, MED reuse, V3 and retroactive transitions, deadline-only updates, cross-school denial and expired-session denial passed.
- Ran a separate rollback-only provisioning scenario with synthetic super-admin, live session, school without academic years, reviewed onboarding request, and approved commercial terms. The actual provisionar_escola_from_onboarding RPC created the active year with dates matching the published MED calendar. Retrying returned the same year ID and already_provisioned=true. Exactly one subscription existed, then the transaction rolled back. The fixture initially failed length and review guards; corrected the synthetic token and performed the real structure-review update before calling the RPC. No guards were disabled.
- Synchronous and Inngest closure now use the same orchestrator. The synchronous route claims a pending job for the exact school/executor before executing, and records a failure if execution throws. The validated annual destination is held across execution and checked again before the atomic V3 RPC. Missing/inactive origin or invalid destination fail before closure writes.
- Deliberate behavior change for pre-2026 legacy periods: closing a trimester no longer automatically clears the next period's grade-entry lock. Any explicit change belongs to the existing deadline-only authority; do not replace the removed direct write with a privileged bypass. The 2026+ behavior is unchanged.
- Local targeted unit/contract tests: 63/63 passed. No production database changes, no production deploy, no history replay.
- Release still blocked on central-exclusive authorization design for formal MED preparation/activation, end-to-end actual provisioner including Auth and curricular installation, realistic enrollment/financial transition and concurrency tests, and full CI. The successful SQL provision test is not a full onboarding E2E.

## Central release and incremental verification — 2026-12-08

- Supersedes the earlier pending candidate `20261208093725_central_academic_year_authority.sql` (confirmed not registered in either hosted environment). The monotonic successor is `20280127010000_central_academic_year_authority.sql`, with preflight requiring the #575 writer privileges and definitions before installation.
- Local PostgreSQL 17.7 disposable fixture: exact candidate and existing authority RPC bodies passed negative role/tenant checks, explicit central release, preparation, empty standard cutover, retroactive debtor/non-debtor cutover, first activation and central bootstrap of three periods. Two independent connections produced one successful transition, one stale rejection, one active year and one audit event. Financial fixture values remained intact.
- Fiscal guard: 41/41 local tests passed; approval is pinned to the reviewed SHA-256 and continues to reject fiscal/AGT activation, academic/financial data rewrites and RLS bypasses.
- Historical payment migration remains byte-for-byte unchanged. Disposable replay compatibility stages its exact RPC body only, with an empty-financial-tables guard and empty backup table. Scratch staging passed; complete historical replay has not yet been verified. No historical replay is required for the incremental PG17 job.
- Added independent incremental PG17 workflow. This fixture does not replace full CRM, Auth, curriculum and realistic school end-to-end verification.
- Before production, reconcile the missing #575 prerequisite against the actual installed RPC hashes and grants, validate the two migrations in order, and coordinate application deployment. No hosted migration or deployment was executed in this work.

## Reconciliation with main

- Main at 4d2f01e61 merged without conflicts. The former candidate version 20280127000300 is occupied by the installed school setup curriculum migration in production. Both hosted ledgers confirm 20280127010000 is available and the central candidate is not installed. Renamed only the uninstalled candidate; SQL SHA-256 is unchanged (a6718db478d511feff9454f8f187c881503d081ef49d4fa255a9279d0757d96a).
- Local verification: 1,103 unique migration versions, 41 fiscal scope tests, six Connect ledger tests, incremental PG17 and independent-session concurrency passed.
- Both September historical finance migrations are byte-identical to main. Disposable staging preserves each exact function definition and source assertions with an empty-finance precondition; removes only psql directives and production-specific repair/probes from staged copies. Scratch staging passed; complete remote historical replay remains to be confirmed.


## Scope correction — incremental validation only

Owner explicitly requested no historical replay, including CI for PR #604. Restore the historical compatibility script to main, without changing any original migration. The two unrelated full-schema replay jobs retain their normal behavior for other PRs and manual dispatch; PR #604 uses the central-academic-year incremental PG17 gate, whose scope check rejects any changes outside the reviewed academic files and exact candidate SHA. The Connect migration contract, provisioning fixture, diagnostics operational reports, full unit suite, typecheck and other regression jobs remain enabled. No hosted migration is run.

The reference fixture models the required installed authority contracts and loads actual source RPC bodies, not a full production schema snapshot. Full CRM/GoTrue/curriculum provisioning and populated V3 re-enrollment remain release blockers until independently verified against a compatible schema-only reference. A skipped historical replay is not an executed full-schema test. Do not promote based on it.
