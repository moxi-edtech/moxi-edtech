# Autonomia académica — mudar curso na mesma classe

## Causa e solução

The Pedagogical student dossier uses the canonical institutional organization
endpoint. Its original transfer and class correction modes intentionally
only offered destinations in the same course. The separate, already installed
reviewed cross-course contract was not reachable through this portal.

Add an explicit **Mudar curso** action in the matrícula tab. It reuses
the canonical student/year/pole reader, the restrictive session RLS on
classes, and the existing reviewed `preview_course_transfer_v1` /
`reconcile_course_transfer_v1` writer. Same year and numeric grade; active
open classes only. Full course names; one list read per opening; no financial
records returned. Keep every existing guard and require a fresh revision,
reason and explicit historical confirmation. No new credential, table,
writer, permission or policy. Existing transfer/class/archiving paths unchanged.

The canonical archive reader previously included only same-course moves.
One separately deployable SQL increment adds already-authorised cross-course
reviews, retains both class scopes and student scope, and preserves the same
50-row bound and academic-only projection. It additionally requires the
existing cross-course actor authority for these rows. No raw matricula grants.
Apply once only after the exact predecessor is verified. To reverse restore
the previous function definition from the recorded preflight, not data.

## Evidence and deployment gates

- Four installed source/source-review/writer/history RPC definitions matched
  production and homologação. Restrictive class RLS verified. Raw enrolment
  SELECT is correctly inaccessible to the Pedagógico; the canonical RPC
  provides context instead.
- 46 local tests and focussed TypeScript compilation passed. New synthetic
  Chromium fixture is part of the portal visual CI (desktop/mobile, no
  duplicate list, exact confirmed payload, unauthorised action absent).
  Local browser execution was blocked by missing Chromium and unavailable
  download. Do not count the browser fixture as passed until CI confirms.
- Hosted **homologação** rollback-only synthetic DP scenario used the existing
  installed writer, not a reinstallation. Source context and target list
  passed with role authenticated, 8 equivalent notes reassociated, 3 retained
  only in original history, all 11 originals and 11 monthly obligations
  preserved, 4 completions revalidated and 4 returned to pending. Stale and
  cross-tenant write/read blocked; idempotency proved; canonical new history
  returned all 11 original notes. The new candidate was exercised ONLY within
  this rollback. No persistent change: students, assessments, enrollments and
  archive zero, flags and original history definition restored.
- Reproduction: `node scripts/qa/course-organization-pedagogical.mjs` generates
  the rollback-only SQL for the pre-existing empty synthetic #840 pair.
  Execute solely in homologação; never run in production. Check cleanup.
- Before publishing, check exact head CI and authenticated hosted portal on
  synthetic users, including the actual move, readback, history and isolation.
  Confirm the SQL candidate approval, apply exactly once, then publish code
  and smoke production. No real student used as a write fixture.

## Complete dependency review (additional scope)

The database audit inspected foreign keys, enrollment/learner-scoped tables,
active triggers and derived readers. Classification:
- Canonical matrícula ID, learner ID, school, year, process number, amounts
  and discounts remain identical. Roll number in the destination is generated
  by the existing assignment trigger. Only the grade's assessment reference
  changes if equivalent; original note ID, value, exemption and metadata
  are retained. Non-equivalents and original completions are archived.
- Both classes' published curricula must have complete required offerings,
  no unrelated or duplicated links; individualized options remain protected.
- Legacy grade entries, frequency/presence, official examinations, appeals,
  improvements, transition dependencies, archived year locks and official
  pautas remain protected by the existing planner. The new three-argument
  cross-course planner increment explicitly refuses course-offering
  memberships, PAP and EJA records, learning activity submissions, current
  assessment decisions, active transition/desistance/intervention/admission
  processes, academic close jobs, pending import/payment services and
  current issued academic attestations. Never reinterpret an actual
  historical record; jointly review unsupported dependencies first.
- Posted financial records, payment/receipt IDs, historical admissions and
  previous audit entries remain immutable. An active title is re-linked by
  the canonical trigger, which aborts on incompatible tariff, protected
  payment or repricing. The writer checks entire before/after rows. The
  matrícula ID is preserved for other relations independent of class.
- Existing source dirty triggers and scheduled derived readers are preserved;
  no forced global refresh. Canonical roster is authoritative immediately,
  whereas summary materialized views follow their existing refresh cadence.

Candidate `pedagogical_course_dependency_guard_v1.sql` has the exact live
preflight for the three-argument planner; the four-argument same-course
overload and existing writer are unchanged. Added blocker list to the
review fingerprint. Detailed Portuguese messages in both authorized entry
points. In homologação, seeded synthetic pending withdrawal and an active
close job: both identified, reviewed write refused, source enrollment and
archive unchanged. Then positive case passed with 8 equivalent + 3 history,
11 obligations, and no fixture residue after rollback. Both candidate
definitions restored to their exact original hashes.

Before production, apply both only as reviewed increments; do not replay
migration history. Hosted UI still requires the separate browser evidence.


## Authenticated hosted follow-up (2026-12-30)

Trusted QA run 52741378718 passed 120/120 general authenticated checks at head 5eb91767. An existing synthetic Pedagógico account in KLASSE Homologação Alfa (not the separate #840 test school) was reused. Browser: Alunos → Ficha → Matrícula → Mudar curso, actual current-year destination list, preview and explicit review, then cancellation. A zero-note enrollment was incorrectly blocked by the legacy planner; the zero-note case now uses the same guarded reconciliation, verified with 11 unchanged fee records and zero original notes, with a readable academic history entry, inside rollback. A second synthetic enrollment had two protected financial obligations; the original writer correctly refused, and preview now detects protected evidence before confirmation. The revised planner also passed the original 8 equivalent + 3 archived + 11 fees + 4/4 completion test. The browser reached final review after the SQL adjustment without submitting. A separate attempt to seed notes for an empty #831 pair was refused by ACADEMIC_MED_PROFILE_NOT_RECONCILED; no guards bypassed and all rows rolled back. Original stage definitions and flags restored; 19 existing Alfa enrollments, no new archive, no live student changes. Full hosted browser write is not certified; actual writer proved in isolated transaction. The unit and visual fixtures now cover zero-note previews as well as note-bearing previews. Production unchanged.
