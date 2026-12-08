#!/usr/bin/env bash
set -euo pipefail
# No historical replay; only the disposable fixture, never a remote project.
test "${PGDATABASE:-}" = central_year_fixture
case "${PGHOST:-}" in localhost|127.0.0.1|/tmp/klasse-central-pg17.*) ;; *) echo 'Not a disposable host' >&2; exit 1;; esac
psql -XAt -v ON_ERROR_STOP=1 -c "select current_setting('server_version_num')::int between 170000 and 179999" | grep -qx t
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
# Hold the source school lock in one transaction and overlap two actual
# sessions. The second must fail the old writer's stale-transition check.
cat > "$work/first.sql" <<'SQL'
BEGIN;
SET LOCAL ROLE authenticated;
SELECT public.fixture_set_actor(101,201,5);
SELECT public.cutover_ano_letivo_v3(aid(5),aid(51),(SELECT id FROM public.anos_letivos WHERE escola_id=aid(5) AND ano=2026));
SELECT pg_sleep(2);
COMMIT;
SQL
cat > "$work/second.sql" <<'SQL'
BEGIN;
SET LOCAL ROLE authenticated;
SELECT public.fixture_set_actor(101,201,5);
SELECT public.cutover_ano_letivo_v3(aid(5),aid(51),(SELECT id FROM public.anos_letivos WHERE escola_id=aid(5) AND ano=2026));
COMMIT;
SQL
PGAPPNAME=central_year_race_a psql -X -v ON_ERROR_STOP=1 -f "$work/first.sql" >"$work/a.log" 2>&1 &
first=$!
# Wait for the first transaction's lock-holding sleep, rather than assume a
# fixed launch delay. Both clients have independent transactions.
ready=false
for i in $(seq 1 40); do
  if psql -XAt -v ON_ERROR_STOP=1 -c "select exists(select 1 from pg_stat_activity where application_name='central_year_race_a' and wait_event='PgSleep')" | grep -qx t; then ready=true; break; fi
  sleep 0.05
done
test "$ready" = true
if PGAPPNAME=central_year_race_b psql -X -v ON_ERROR_STOP=1 -f "$work/second.sql" >"$work/b.log" 2>&1; then
  cat "$work/b.log"; echo 'Duplicate transition accepted' >&2; exit 1
fi
wait "$first"
grep -q 'ACADEMIC_YEAR_INVALID_TRANSITION' "$work/b.log"
psql -XAt -v ON_ERROR_STOP=1 -c "select count(*)=1 and bool_and(ano=2026) from public.anos_letivos where escola_id=aid(5) and ativo" | grep -qx t
psql -XAt -v ON_ERROR_STOP=1 -c "select count(*)=1 from public.audit_logs where escola_id=aid(5) and action='ANO_LETIVO_CUTOVER_V3'" | grep -qx t
echo 'PASS: two independent sessions; one transition, one stale rejection, one active year, one audit event'
