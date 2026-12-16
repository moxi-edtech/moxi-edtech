# Curriculum Stability — consolidated into #714

## Baseline evidence (#696)
The original investigation reported four self-service enum/text errors and two publication timeouts on 2026-12-15. The final #714 batch writer already contains both explicit enum casts; do not apply the standalone #696 repair over that writer. Preserve the disposable enum fixture for baseline regression reproduction. The old profiling script invoking the now-revoked atomic public writer is superseded by the reviewed-publication hosted profile.

## Final candidate profiling (2026-12-16)
Hosted homologation, synthetic I Ciclo offering, capacity 43, no students or real school data. The complete final candidate from 5a622fe was installed in each rollback-only transaction, with 3 s lock timeout and 30 s statement timeout. All writes use the existing installer/generator and reviewed publication. Only missing synthetic assessment rows are removed to exercise the actual write path.

| Classes (turmas) | Offering rows | Preview samples (ms) | Publication with missing assessments (ms) | No-op publication (ms) | Generation (ms) | Tracking |
|---:|---:|---|---:|---:|---:|---|
| 1 | 14 | 81.061, 80.475, 80.559 | 9885.304 | 9953.341 | 1146.532 | pl |
| 1 | 14 | 88.102, 86.306, 87.208 | 10876.733 | 10572.720 | 1218.392 | none |
| 5 | 70 | 263.145, 270.551, 268.280 | not measured | not measured | 5355.183 | none |
| 25 | — | not reached | not measured | not measured | SQLSTATE 57014 during generation of assessments | none |

The instrumented 1-turma run returned exact preview and actual counts (one missing assessment recreated, zero duplicate impact), 126 total evaluations. Two publications invoked internal.curricular_cohort_matrix_ids_v1 5910 times (14612.115 ms exclusive; 15146.026 ms inclusive); curriculo_sync_published_offerings consumed 16399.601 ms inclusive. Additional observed calls: guard_avaliacoes_when_turma_fechada 252, enforce_avaliacoes_consistency 252, current_tenant_escola_id 25765, safe_auth_uid 31533. Inclusive timings are not additive. These are database timings, not signed HTTP or browser timings. The 25-turma run stopped inside the scoped assessment generator, with auth checks in the cancellation context; this is not proof of a single root cause for that timeout.

## Reproduction
Use only an authorized, empty synthetic homologation database. Never use production. Run the final candidate plus the hosted profile in one transaction, preserving the guard and ROLLBACK. Set transaction-local klasse.profile_size to 1, 5, or 25; set klasse.profile_preview_only=on to measure provisioning and read-only preview only. Set track_functions=pl for per-function timing, none for elapsed-time comparison. Keep the existing statement and lock timeouts. The hosted profile starts with BEGIN and ends with ROLLBACK: insert the candidate and settings immediately after the initial transaction/timeout lines, with the empty-synthetic guard executed before installing the candidate. Do not install outside the transaction. The signed-Auth provisioning utility requires explicit --apply and authorized synthetic credentials; it is not rollback-only and was not run in this assessment.

## Release decision
BLOCKED: proposed normal-case publication target <2 s is not met even with one turma; larger publication scenarios and hosted signed JWT HTTP measurements are outstanding. Profile the repeated resolver calls in the sync writer and materialization guards; avoid redundant updates and resolve expected matrix IDs once per turma only where a stable locked snapshot permits it. Do not cache across writes, disable integrity triggers, change authority/RLS, raise timeout or replay migrations. After targeted fixes repeat the same profiles and test real draft publication, stale digest, multi-class changes, tenant denial, preserved academic history, and concurrent sessions.

## Revalidation after targeted optimization (2026-12-16)
- Instrumented 1 turma: publication 373.344 ms, no-op 356.093 ms; resolver 2 calls in two publications (previously 5910).
- Five turmas: 70 offerings, 630 evaluations, publication 1163.247 ms, no-op 1105.499 ms, generation 5116.197 ms.
- Final scoped assessment query and bounded activity JSON: 25 turmas, 350 offerings, 3150 evaluations; 25 missing recreated exactly; preview 1523–1534 ms, publication 5382.700 ms, no-op 5214.535 ms, generation 25166.010 ms. Installation and generation now measured as distinct statements in the same rollback-only transaction, matching separate RPC calls. No timeout increased. This is a bounded synthetic SQL result, not a p95/SLA or signed HTTP result.
- Final hosted impact fixture passed: exact items, multi-class drafts, new cohort only, old cohort untouched, direct assessment RPC blocked. Keep the canonical audit details intact; oversized activity events retain a bounded structured summary and source audit ID rather than truncating serialized JSON.
- Promotion requires current CI and final incremental installation verification; 25-turma generation is still close to the existing timeout and must be monitored.
