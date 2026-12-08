# Infrastructure reliability — phase 1

Production baseline 2026-12-07: 46 active pg_cron jobs; historical productivity RPC 107,837 calls, 1,095 ms average. These are accumulated statistics, not evidence of root cause or current latency.

- Dashboard only consumes documents count and alerts, not operator admissions/activity. Explicit view=alerts skips two queries while legacy endpoint and SQL signature remain supported; same RLS, no cross-request cache. Deploy migration before app. The new overload mirrors the legacy ACL; existing PUBLIC/anon grants warrant a separate authorization audit, not a silent change here.
- Two simple catalog MVs skip no-op refresh via exact set comparison against their stored definitions. Existing schedules/IDs and manual refresh functions remain. No new triggers on transactional writers. Comparison still scans the small sources; measure net I/O/WAL.
- Do not extend the catalog worker to time-sensitive or expensive MVs. Review dependencies and date boundaries before expanding the existing dirty/read-model mechanism.
- Do not touch receipts, payments, admissions, auth, RLS, outbox or their schedules.
- Before merge: execute rollback SQL in homologation with synthetic fixture school, verify authenticated roles and cross-tenant isolation, test dashboard API and check CI. Compare calls, total_exec_time, shared_blks_read and wal_bytes deltas without resetting statistics. Compare cron runtimes in equivalent windows.
- Rollback: deploy previous app first; restore the two existing cron commands to REFRESH MATERIALIZED VIEW CONCURRENTLY internal.mv_escola_info and internal.mv_escola_cursos_stats; keep compatible overload until no consumer uses it. No production rollout without validation.
