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

## Phase 2 — scoped reconciliation preflight (2026-12-14)

The canonical installed public.resolve_regime_academico distinguishes 194 transition offerings (84 class 10, 110 class 11) from 66 class 12 exam offerings. Eleven technical offerings are excluded even when class 12. No direct school-wide update. Checked existing notes, legacy launchers, conclusions, exam results, official sheets, historic results/locks and grade-window status via the executable read-only preflight in supabase/ops/raa_106_26_general_reconciliation_preflight.sql.

Proposed period contract: T1/T2 MAC + NPT, T3 MAC + NPT for transition and MAC only for exam class, consistent with the existing canonical exam regime and secondary reading of Annex III. Exam target remains per discipline, not class-wide. Class 12 canonical weights already 50/50; 6/9 and the other rules require primary annex verification. Primary qualitative cycles and technical/adult/unknown regimes are excluded from this numeric proposal. Article 14(2) confirms official integer rounding; no premature rounding of stored component values. Sources: https://www.angolex.com/paginas/decreto-executivo/regulamento-da-avaliacao-das-aprendizagens-dos-subsistemas-da-educacao-pre-escolar-ensino-geral-e-educacao-de-adultos-raa-106a-26a.html and secondary https://escolasimples.net/blog/como-calcular-a-media-mac-pt-mt.

Do not treat this preflight as authorization or a write guard: it is a point-in-time proposal. Any eventual transaction must lock the actual offering and writer/closure boundaries, recheck all evidence, preserve existing instrument IDs and historic snapshots, verify legal policy and exact hashes, and use a narrowly authorized audited writer. Do not remove NPP or NPT historical records. No DDL or mutation applied.

## Phase 3 — period-aware contract candidate
The draft uses one explicit period-component map frozen in the existing snapshot. Professor detailed and Secretariat grade-grid readers select the requested period and reject malformed contracts; the exam T3 preview intentionally does not mislabel MAC as MT3. The existing note trigger and completion RPC have catalog-digest-guarded candidates, and the generator candidate selects period components. Existing historical/technical models remain unchanged. A PG17 helper fixture and TS tests are included but have not been executed here.

The reconciliation script is a **rollback-only rehearsal**, not an executable production promotion. It locks the preflight evidence, recomputes a reviewed manifest, checks count and old snapshot digests, accepts an externally approved policy, stages the exact new snapshots, writes an audit entry, and restores the original guard. No direct writer grant, trigger disabling, or historical replay. The temporary table exception is postgres-only, exact-row and exact-snapshot, and exists only in the rehearsal transaction. Rehearsal must be run on isolated PG17 before promotion.

Release blockers: legal Annex III full official copy; actual owner/ACL on the patched RPCs and trigger, all alternate grade/assessment writes, existing assessment generation for new offerings, SQL official MFD/MV readers, exam target resolution, school progress reader, mini-pauta/official PDF and annual/portal readers. Current candidate does not certify those official calculations, and must not be deployed independently. The preflight period-offering scope also needs correction/verification against school_education_offerings before a production write. No live changes.
