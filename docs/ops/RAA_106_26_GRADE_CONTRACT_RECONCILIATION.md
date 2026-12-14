# RAA 106/26 — grade contract reconciliation (draft, 2026-12-14)

Scope: initial corrective code, not a release. Articles 20/22 specify continuous and quarterly evaluation plus national examinations where applicable. The complete official Annex III remains a release blocker (secondary reports suggest 50/50, not sufficient to change official weights).

Production read-only evidence: Zinga has 260 general and 11 technical offerings in academic year 2026; 270 total quarterly frozen legacy snapshots across both regimes, 1 pending stage. 777 NPP instruments and no NPP notes in the Zinga query; Curtume has 17 existing NPP values. Never infer that NPP values are MAC or NPT; retain historical evidence and official closure. Do not overwrite an immutable snapshot, disable its guard, change all school defaults, or replay historical migrations.

This first patch stops the client from computing a new preview with missing required grades, normalizes PT/NPT aliases and refuses incomplete explicit weights. Candidate SQL changes only generation for resolved quarterly snapshots: use the actual active component set; legacy fallback retained pending explicit reconciliation; no deletion or update of existing assessments. It retains the current writer owner and authorization predicates. This candidate must not be installed standalone.

Remaining release gates:
- Confirm official annex, class/cycle and exam trimester rules, scale and rounding.
- Resolve general-course contract using authoritative regime, not school-wide or a name heuristic; do not apply to technical courses or preschool.
- Authorised snapshot reconciliation for open eligible offerings, preserve evidence, classify the 17 NPP values with academic decision; never recalculate closed results.
- Reconcile default creation, all grade writers (including historical and alternate routes), completeness and SQL/TS formula readers, materialized views, publication and reopening, official documents and pupil portal. Do not let a hidden field be a security boundary.
- Verify exact installed definitions/owner/ACL, PG17 fixtures, real JWT two tenants and role/polo/closure tests, CI and coordinated deployment. No deployment or DDL applied.
