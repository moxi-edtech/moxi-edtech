# Production load audit — 8 December 2026

## Baseline (read-only, production)
- 1,629 non-deleted students, 13 client connections and one active query in the initial snapshot. No transaction older than 30 s.
- pg_stat_statements window began 09:28:13 UTC. Operational tuition status 3 calls / 7,813.50 ms mean; admin counts 4 / 2,290.46 ms; WAL consumer 6,160 / 7.67 ms; password/session pre-request 3,191 / 0.92 ms. These are cumulative samples, not concurrent users or causality.
- 46 active Cron jobs; 217 executions in the preceding hour, zero failed. Receipts and DB outbox workers each executed 59 times; mean 39 ms and 38 ms respectively. Keep both and reconciliation active.
- 8 tables in supabase_realtime: aulas, aula_eventos, notificacoes, admin_activity_events, outbox_notificacoes, atividades_pedagogicas, atividade_entregas, planos_aula. Repository clients directly subscribe to the first four; four others need confirmation of external/legacy consumers before removal. No slot backlog issue was evident (48,968 bytes retained per logical slot at sample). Most published table counters were zero in the database's current stats window; admin_activity_events had four inserts. This does not measure event delivery fanout or long-term workload.
- internal.mv_admin_dashboard_counts had no dependent view in pg_depend; public.vw_admin_dashboard_counts is live, not backed by that MV. The refresh at minutes 19 and 49 is a retirement candidate, but direct or dynamic SQL consumers may exist. Verify grants, SQL references, external consumers and telemetry over a representative period before unscheduling.

## Changes in this PR
- Scope tuition status by school and active year before aggregating; preserve legacy status mapping. Use existing role authority once per statement in the SELECT policy, without bypassing RLS or changing write policies / live-session guard.
- Scope admin counts to the current school and active year while preserving distinct-student and professor counts. Both existing consumers call the same invoker RPC; no new materialized view or periodic refresh.
- No silent success with failed core reads, and explicitly scope cash view to the school. API reuses its verified user within the same request; no cross-request auth cache introduced.
- Activity feeds, notification dropdown and operational lessons release their Realtime subscriptions when hidden and catch up when visible/reconnected; polling remains bounded. Manual receipt badge unchanged, as payment signals are operationally important.
- Isolated PostgreSQL 17 fixture (30,000 tuition titles): parity for six synthetic access scenarios; 297.114 ms -> 19.020 ms for representative tuition aggregation, with actual index conditions on both school and year. Production timings and full auth/RLS matrix still require validation.

## Next gates
- Confirm production view/policy baseline still matches, test all real school roles (including polo, professor, finance, student, super admin, revoked sessions), and exercise active year rollover, nonempty counts, and incomplete data.
- Measure actual request count, CPU, I/O and WAL fanout over matching traffic windows; do not infer CPU from cumulative SQL time.
- Verify every Realtime consumer and MV dependency; then propose a reversible publication/refresh reduction. Do not turn off receipt generation, outbox retries, reconciliation, or session guards.
- CI, typecheck, and HTTP validation before coordinated release. No historical replay, no prod migration in this PR yet.
