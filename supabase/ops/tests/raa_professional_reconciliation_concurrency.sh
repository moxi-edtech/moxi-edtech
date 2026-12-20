#!/usr/bin/env bash
# Run only after raa_professional_model_execution_v1.sql on its disposable DB.
set -euo pipefail
test -n "$PGURL"
db() { psql "$PGURL" -X -qAt -v ON_ERROR_STOP=1 "$@"; }
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
[[ "$(db -c "SELECT pg_get_functiondef('auth.uid()'::regprocedure) LIKE '%fixture.actor%'")" == t ]]
db <<'SQL'
BEGIN;
SELECT set_config('fixture.school','00000000-0000-4000-8000-000000000010',false),
 set_config('fixture.actor','00000000-0000-4000-8000-000000000011',false);
ALTER TABLE public.modelos_avaliacao DROP CONSTRAINT IF EXISTS raa_typed_model_default_activation_gate_v1;
UPDATE public.modelos_avaliacao SET componentes='[{"code":"DESEMPENHO","peso":60},{"code":"RELATORIO","peso":40}]'
 WHERE id='00000000-0000-4000-8000-000000000031';
SELECT public.raa_set_model_default_v1('00000000-0000-4000-8000-000000000010',NULL,'estagio','00000000-0000-4000-8000-000000000031');
DELETE FROM public.virada_importacao_linhas;
COMMIT;
SQL
cat > "$work/call.sql" <<'SQL'
SELECT set_config('fixture.school','00000000-0000-4000-8000-000000000010',false),
 set_config('fixture.actor','00000000-0000-4000-8000-000000000011',false);
SET statement_timeout='15s';
SET ROLE authenticated;
SQL
cat > "$work/rpc.sql" <<'SQL'
SELECT public.raa_prepare_stage_v1('00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000085','00000000-0000-4000-8000-000000000080','00000000-0000-4000-8000-000000000053');
SQL
wait_marker() {
  local logfile=$1 marker=$2 pid=$3
  for i in $(seq 1 100); do
    if grep -q "$marker" "$logfile"; then return 0; fi
    if ! kill -0 "$pid" 2>/dev/null; then cat "$logfile"; return 1; fi
    sleep .1
  done
  cat "$logfile"; return 1
}
assert_legacy_unchanged() {
  [[ "$(db -c "SELECT count(*) FROM public.avaliacoes WHERE turma_disciplina_id='00000000-0000-4000-8000-000000000080' AND tipo='MAC'")" == 1 ]]
  [[ "$(db -c "SELECT count(*) FROM public.audit_logs WHERE action='RAA_STAGE_LEGACY_RECONCILED'")" == 0 ]]
}
db >"$work/holder.log" 2>&1 <<'SQL' &
BEGIN;
SELECT id FROM public.avaliacoes WHERE turma_disciplina_id='00000000-0000-4000-8000-000000000080' FOR SHARE;
\echo RAA_LOCK_HELD
SELECT pg_sleep(4);
ROLLBACK;
SQL
holder=$!
wait_marker "$work/holder.log" RAA_LOCK_HELD "$holder"
if db -v VERBOSITY=verbose -f "$work/call.sql" -f "$work/rpc.sql" >"$work/blocked.log" 2>&1; then
  cat "$work/blocked.log"; echo "Concurrent assessment lock bypassed"; exit 1
fi
grep -q '55P03' "$work/blocked.log" || { cat "$work/blocked.log"; exit 1; }
wait "$holder"
assert_legacy_unchanged
db >"$work/outbox.log" 2>&1 <<'SQL' &
BEGIN;
INSERT INTO public.outbox_events(escola_id,payload,dedupe_key)
 SELECT escola_id,jsonb_build_object('avaliacao_id',id),'fixture' FROM public.avaliacoes
 WHERE turma_disciplina_id='00000000-0000-4000-8000-000000000080';
\echo RAA_OUTBOX_HELD
SELECT pg_sleep(4);
ROLLBACK;
SQL
holder=$!
wait_marker "$work/outbox.log" RAA_OUTBOX_HELD "$holder"
if db -v VERBOSITY=verbose -f "$work/call.sql" -f "$work/rpc.sql" >"$work/blocked-outbox.log" 2>&1; then
  cat "$work/blocked-outbox.log"; echo "Concurrent outbox writer bypassed"; exit 1
fi
grep -q '55P03' "$work/blocked-outbox.log" || { cat "$work/blocked-outbox.log"; exit 1; }
wait "$holder"
assert_legacy_unchanged
{
  cat "$work/call.sql"
  echo 'BEGIN;'
  cat "$work/rpc.sql"
  echo '\echo RAA_FIRST_REPLACED'
  echo 'SELECT pg_sleep(4);'
  echo 'COMMIT;'
} > "$work/first.sql"
db -f "$work/first.sql" >"$work/first.log" 2>&1 &
first=$!
wait_marker "$work/first.log" RAA_FIRST_REPLACED "$first"
db -f "$work/call.sql" -f "$work/rpc.sql" >"$work/second.log" 2>&1 &
second=$!
wait "$first" || { cat "$work/first.log"; exit 1; }
wait "$second" || { cat "$work/second.log"; exit 1; }
grep -Eq '"instrumentos_substituidos": *1' "$work/first.log"
grep -Eq '"instrumentos_substituidos": *0' "$work/second.log"
grep -Eq '"instrumentos_criados": *0' "$work/second.log"
[[ "$(db -c "SELECT count(*) FROM public.audit_logs WHERE action='RAA_STAGE_LEGACY_RECONCILED'")" == 1 ]]
[[ "$(db -c "SELECT count(*) FROM public.avaliacoes WHERE turma_disciplina_id='00000000-0000-4000-8000-000000000080' AND tipo IN ('DESEMPENHO','RELATORIO')")" == 2 ]]
echo RAA_STAGE_CONCURRENT_RECONCILIATION_PASSED
