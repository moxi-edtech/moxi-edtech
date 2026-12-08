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
