# Academic & Pedagogical — reconciliation handoff

Base: `1f6db765563648e68612db3a709e3a1e232c3b26` (main after #714). Integration branch: `integration/academic-pedagogical`. Draft only: **do not merge, install SQL, activate RAA or deploy** until the gates below pass. No migration history was modified or replayed. The consolidated diff reconstructs net changes, not old branch history. The unpublished intermediate commits were squashed to remove fixture credentials from connection URLs without bypassing the secret scanner.

| Source | Reconciliation | Remaining acceptance |
| --- | --- | --- |
| #681 `2ec25b58` | Canonical assignment reader; year propagated across standalone/dashboard/class drawer | Authenticated professor without timetable; expired/revoked assignment; materials remain separate |
| #699 `381f03ab` | Isolated turma choice with release gate and #714 impact preview preserved | SQL predecessor, live pedagogical authority, same-turma scope and sibling unchanged |
| #698 `e4b7a86e` | Class-wide generic language path explicitly excluded from turma-only scope; operational SQL kept outside automatic migrations | Validate current regulatory evidence and full incremental PG17/JWT fixtures; no bulk activation or production evidence fabrication |
| #684 `c55df009` | Shared grade workspace retains main grade completeness, deferred average, period and settings/pendency behaviour | Older SQL grade candidate explicitly refuses RAA-marked offers; reconcile period-specific read/write with installed canonical functions, including authority, ACL and concurrency. Verify occupancy/closure and Storage separately |
| #646 `d9683ce3` | Existing main preserves filter and full navigation from official PDF; newer scoped pedagogical reader retained | Teacher/class/year filters are not exposed for restricted pedagogical reads; expand only with bounded authorized backend; verify authenticated paths |
| #610 `5b610704` | Recovered direction workspace, current AppShell, teacher directory and timetable editor. Ordinary attendance scope retained | SQL is a candidate, not migration; validate canonical professor vs legacy membership IDs, all readers/writers, school/year/polo isolation, revocation, timetable proposals, composed identities and legacy flag removal. No guessed ID conversion |

## Ownership after baseline is validated

- ChatGPT / academic-core: SQL candidates and ops; API routes and server-side authority; grade models, revisions, closure and document contracts. Do not replace Identity Core definitions with old bodies. Reconcile the actual predecessor function and ACL before any new candidate is approved; no structural KLASSE ID changes. Own the exact backend reader contract for Muse filters.
- Muse / academic-experience: grade overview, shared grade entry workspace and grid, plan/material selection, class direction workspaces, profile and timetable UI. Reuse components and APIs. Do not modify SQL, RLS, auth capability grants or migration ledger. Work only after the shared API contract is agreed; do not reintroduce incomplete provisional averages, duplicated dashboards or nested drawers. Preserve current academic shell and #714 impact guard.
- Dot / independent QA: compare source deltas against current main, review marked vs legacy models, validate signed-JWT permutations and synthetic data only, CI and hosted observations, document unresolved regulatory evidence and deployment/rollback readiness. Read-only on production and GitHub source, no automatic merges or activation.
- Shared files with one writer at a time: `GradeEntryWorkspace.tsx`, `GradeEntryGrid.tsx`, `GradeOverview.tsx`, `TurmaCurriculoModal.tsx`, `ProfessorPortalLayout.tsx`, `professor/page.tsx`, `AppShell.tsx`, `HorarioEditor.tsx`. ChatGPT defines server contract, Muse owns presentation, Dot reviews.

## Gates

1. Typecheck and focused tests; verify source and runtime contracts, not just source regex assertions. Run full required CI without historical replay; do not bypass checks.
2. Reconcile all SQL against installed predecessor hashes and ACLs. No SQL candidate in this branch is approved for production. The older class-direction migration timestamp has been quarantined as a candidate. No rewrite of historic notes or class director IDs.
3. The draft carries the atomic edit flag consistently in build/runtime/release validation. The #714 fresh SQL readiness guard remains mandatory before the RPC. Do not deploy this flag until the installed predecessor and coordinated release are verified.
4. PG17 disposable fixtures, independent signed sessions, cross-tenant denial, suspended/revoked actors, period windows, revision conflicts, concurrency, idempotency, document integrity and visual acceptance. For RAA marked subjects test each term, including deferred exam terms; never write a legacy component to a marked offer.
5. Publish the consolidated base before creating `feat/academic-core` and `feat/academic-experience`. Do not close the six original PRs until each source delta is proven absorbed; a draft integration PR is not proof of functional completeness.

Validation at reconciliation: focused unit tests 90 passed / 0 failed; web TypeScript typecheck exit 0; PostgreSQL 17.7 disposable class-direction fixture passed; RAA period helpers, 249-offer rehearsal and 250-offer synthetic activation fixture passed (including stale-manifest rejection). Historical migration tree and candidate hash verified. Signed-JWT HTTP, full integrated CI and actual hosted predecessor/ACL acceptance remain pending. No production action performed.
