#!/usr/bin/env bash
set -euo pipefail
: "${PGURL:?disposable PG17 connection required}"
case "$PGURL" in postgresql://postgres:postgres@127.0.0.1:5432/financeiro_repreco_test) ;; *) echo "Refusing non-disposable database"; exit 1;; esac
psql "$PGURL" -X -v ON_ERROR_STOP=1 -c "SELECT current_setting('server_version_num')::int BETWEEN 170000 AND 179999 AS pg17" | grep -Eq '^ t[[:space:]]*$'
fixture=$(mktemp)
trap 'rm -f "$fixture"' EXIT
awk '{ print } /^COMMIT;$/ { exit }' supabase/ops/tests/atomic_enrollment_tuition_sync.sql > "$fixture"
psql "$PGURL" -X -v ON_ERROR_STOP=1 -f "$fixture"
psql "$PGURL" -X -v ON_ERROR_STOP=1 -f supabase/ops/tests/financeiro_reaplicar_preco_concurrency_fixture.sql
psql "$PGURL" -X -v ON_ERROR_STOP=1 -f supabase/migration_candidates/financeiro_reaplicar_preco_v1.sql
key="hashtextextended('financeiro:student:57400000-0000-4000-8000-000000000010:57400000-0000-4000-8000-000000000001',0)"
psql "$PGURL" -X -v ON_ERROR_STOP=1 -c "BEGIN; SELECT pg_advisory_xact_lock($key); SELECT pg_sleep(15); ROLLBACK;" &
holder=$!
trap 'kill "$holder" 2>/dev/null || true; wait "$holder" 2>/dev/null || true; rm -f "$fixture"' EXIT
ready=false
for i in {1..40}; do
 if [[ "$(psql "$PGURL" -XAt -v ON_ERROR_STOP=1 -c "SELECT EXISTS (SELECT 1 FROM pg_locks WHERE locktype='advisory' AND granted AND pid<>pg_backend_pid() AND classid::bigint=(($key>>32)&4294967295) AND objid::bigint=($key&4294967295) AND objsubid=1)")" == t ]]; then ready=true; break; fi
 sleep 0.15
done
[[ "$ready" == true ]]
psql "$PGURL" -X -v ON_ERROR_STOP=1 <<'SQL'
BEGIN;
SELECT set_config('klasse.fixture_actor','57400000-0000-4000-8000-000000000090',true),set_config('klasse.fixture_school','57400000-0000-4000-8000-000000000010',true),set_config('klasse.fixture_allowed','on',true);
DO $test$
DECLARE v jsonb;
BEGIN
 v:=public.financeiro_reaplicar_preco_v1('57400000-0000-4000-8000-000000000010','57400000-0000-4000-8000-000000000020','57400000-0000-4000-8000-000000000060',5000,'all');
 IF (v->>'matched')::int<>1 THEN RAISE EXCEPTION 'fixture must have one eligible bill'; END IF;
 BEGIN
  PERFORM public.financeiro_reaplicar_preco_v1('57400000-0000-4000-8000-000000000010','57400000-0000-4000-8000-000000000020','57400000-0000-4000-8000-000000000060',5000,'all',v->>'token','Motivo de teste concorrente');
  RAISE EXCEPTION 'FAIL: competing payment lock was ignored';
 EXCEPTION WHEN serialization_failure THEN NULL; END;
 IF (SELECT valor FROM public.mensalidades WHERE id='57400000-0000-4000-8000-000000000080')<>4000 OR (SELECT valor_mensalidade FROM public.financeiro_tabelas WHERE id='57400000-0000-4000-8000-000000000060')<>4000 OR EXISTS(SELECT 1 FROM public.audit_logs WHERE action='PROPINA_REAPLICADA') THEN RAISE EXCEPTION 'FAIL: mutation despite conflict'; END IF;
END $test$;
COMMIT;
SQL
wait "$holder"
psql "$PGURL" -X -v ON_ERROR_STOP=1 <<'SQL'
BEGIN;
SELECT set_config('klasse.fixture_actor','57400000-0000-4000-8000-000000000090',true),set_config('klasse.fixture_school','57400000-0000-4000-8000-000000000010',true),set_config('klasse.fixture_allowed','on',true);
DO $test$
DECLARE v jsonb; result jsonb;
BEGIN
 v:=public.financeiro_reaplicar_preco_v1('57400000-0000-4000-8000-000000000010','57400000-0000-4000-8000-000000000020','57400000-0000-4000-8000-000000000060',5000,'all');
 result:=public.financeiro_reaplicar_preco_v1('57400000-0000-4000-8000-000000000010','57400000-0000-4000-8000-000000000020','57400000-0000-4000-8000-000000000060',5000,'all',v->>'token','Motivo de teste concorrente');
 IF (result->>'updated')::int<>1 OR (SELECT valor FROM public.mensalidades WHERE id='57400000-0000-4000-8000-000000000080')<>5000 OR (SELECT valor_mensalidade FROM public.financeiro_tabelas WHERE id='57400000-0000-4000-8000-000000000060')<>5000 THEN RAISE EXCEPTION 'FAIL: retry after release'; END IF;
 IF (SELECT count(*) FROM public.audit_logs WHERE action='PROPINA_REAPLICADA')<>1 THEN RAISE EXCEPTION 'FAIL: audit count'; END IF;
END $test$;
ROLLBACK;
SQL
echo "PASS: competing student lock, rollback, retry and audit"
