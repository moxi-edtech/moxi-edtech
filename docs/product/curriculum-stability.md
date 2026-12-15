# Curriculum Stability — P0
Baseline main: 08f14f8c9698c7988b081ab3f1b4e3a758b7cdaa.

## Evidence
2026-12-15 UTC: 4 self-service failures (42883, enum = text); two publication timeouts (57014) at 01:39:16 and 01:40:00, after deploy. 12 publication HTTP calls, 10 HTTP 200, 2 HTTP 500; HTTP 200 is not evidence of ok=true. PostgreSQL statement statistics: 4.97 s mean of 10 completed calls. No causal attribution to an individual trigger yet.

## Increment 1
Install only curriculum_stability_status_enum_v1.sql using the authorized transactional writer-owner protocol. Baseline definition MD5 dd83e34ae5d83eb6847ba1373c33ea5d; homologation resulting MD5 e41205cb4d4611adf3c0fa8e0a3ef4ca. Owner and ACL unchanged, no persistent schema CREATE; no historical migration replay, no data mutation. The existing director CI fixture now converts its status column to the actual enum before installing the writer and runs existing evidence/authority/atomicity tests. Existing writer candidates remain unchanged.

## Increment 2: profile before optimizing
The rollback-only synthetic profile measures publication separately from draft preparation. Exclusive time identifies expensive PL/pgSQL functions; inclusive time is not additive. CI fixture is not equivalent to hosted PostgreSQL or signed JWT tests. Homologation had zero curricula and turmas at inspection. Populate synthetic offerings through sanctioned writers and actual JWTs for general/pedagogical directors; do not seed around guards. Capture successful ok=true publications at representative 1, 5 and 25 turma scenarios; compare lock waits, execution times, trigger call counts and materialization rows. Determine whether unchanged rows cause unnecessary trigger work before making a targeted optimization. Keep transaction, canonical writer, RLS, academic evidence, audit, assignment and timetable integrity. Do not raise timeout or disable triggers. Proposed normal-case target <2s, not a release claim.

## Promotion gates
- CI green (actual enum, both roles, cross-tenant, atomic rollback, evidence).
- Hosted signed JWT positive/negative tests: add/replace, draft/official, stale revision, concurrent edits, tenant denial, preserved notes/attendance/teacher/assessment/timetable.
- Representative profiling and regression comparison. Confirm no false success from HTTP 200 with ok=false.
- Review owner/ACL and baseline hash in production before incremental installation. Reconcile main; merge/deploy coordinated only after approval. No production install performed in this sprint increment.
