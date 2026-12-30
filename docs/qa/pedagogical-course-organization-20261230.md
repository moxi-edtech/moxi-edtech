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
