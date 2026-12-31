# Grade progress contract after reviewed course transfer (#946)

## Incident

Authenticated QA of #948 (run 52271229294, job 161650675169) returned HTTP 503 identically on the grade-progress endpoint for 10 staff/tenant combinations. The other 110 checks passed. Read-only stage SQL reproduced `55000 SCHOOL_GRADE_PROGRESS_CONTRACT_CHANGED`. Production read-only inspection confirmed the same incompatible fingerprint: `school_grade_progress_impl_v2` (#918) expects the previous completion-writer body, but #946 added one authorisation line. The grade-deadline report also depends on this reader implementation.

The current writer fingerprint `86d08a343ab08b9ee4ddc988e9dc5062` becomes **exactly** the previously expected `73ccad71a3e23cc4436c249026db4d8d` when removing the single scoped `v_assigned := v_assigned OR coalesce(internal.course_transfer_revalidation_allowed_v1(...),false);` line. The full previous definition hash also reproduces #946's preflight `3c71b5017e46eae8b3f284fbdf13eeaf`. Therefore model/required components/roster/completion counters are byte-for-byte unchanged. No guard is removed.

## Remediation

`supabase/ops/candidates/grade_progress_946_contract_reconciliation_v1.sql` verifies the current writer, reconstructs the exact old writer fingerprint, verifies the scoped helper, core wrapper, exact reader fingerprint and private execute rights, then replaces only the expected guard digest. Final reader definition hash `cce00f89f4ae6fd42da96dac7930c800` (same corrected reader installed and tested on stage). The #918 and #946 candidates remain historical and must not be replayed. No data changes, no altered ACL, no policy changes.

Stage lacked the v2 reader, so the exact production wrapper and implementation were first brought into parity, with this one expected-digest correction. The stage curricular feature flag stays intentionally disabled; no production flag was modified.

## Verified stage evidence, 28/12

- `GRADE_PROGRESS_TEN_ROLE_SCHOOL_READS_OK`: 5 real QA staff sessions in each of two synthetic schools, exact reader returned valid item lists, summary totals and trimester without 55000.
- `GRADE_PROGRESS_READER_WRITER_PARITY_2_1_0_DONE_QA_OK`: an actual synthetic child enrollment/official curriculum in a single isolated transaction; MAC/NPT requirements 2 pending → 1 pending → 0 pending / ready, failed premature conclude, then exact canonical conclude and reader confirmed completed with 1 pupil / 2 components. Original grade/window/calendar/fixture state restored, no test student/assessment/conclusion left.
- Retry only the hosted auth QA job, not deploy or production. This separate increment is independent of the #948 product SQL. Production apply requires explicit approval, exact old fingerprints and private ACL readback.

Regression: `node --test apps/web/tests/unit/grade-progress-contract-reconciliation.spec.cjs`
