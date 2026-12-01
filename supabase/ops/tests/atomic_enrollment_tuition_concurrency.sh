#!/usr/bin/env bash
# Runs against the disposable PostgreSQL fixture only; never a school DB.
set -euo pipefail
: "${PGURL:?PGURL must point to isolated fixture}"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
psql_cmd=(psql "$PGURL" -X -v ON_ERROR_STOP=1 -q)
school=11111111-1111-1111-1111-111111111111
student=eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee
enrollment=dddddddd-dddd-dddd-dddd-dddddddddddd
target=66666666-6666-6666-6666-666666666666
actor=22222222-2222-2222-2222-222222222222
auth_sql="SELECT set_config('klasse.fixture_actor','$actor',true); SELECT set_config('klasse.fixture_school','$school',true); SELECT set_config('klasse.fixture_allowed','on',true);"
bill="$("${psql_cmd[@]}" -Atc "SELECT id FROM public.mensalidades WHERE matricula_id='$enrollment' AND status='pendente'")"
[[ "$bill" =~ ^[0-9a-f-]{36}$ ]]
wait_sleep() {
  local app="$1"
  for ((n=0;n<100;n++)); do
    if [[ "$("${psql_cmd[@]}" -Atc "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE application_name='$app' AND wait_event='PgSleep')")" == t ]]; then return 0; fi
    sleep .1
  done
  echo "session $app did not reach synchronization barrier" >&2; return 1
}
expect_error() {
  local file="$1" code="$2"
  if "${psql_cmd[@]}" -v VERBOSITY=verbose -f "$file" >"$tmp/error.log" 2>&1; then
    cat "$tmp/error.log"; echo "expected $code" >&2; exit 1
  fi
  grep -q "$code" "$tmp/error.log" || { cat "$tmp/error.log"; exit 1; }
}
cat >"$tmp/transfer.sql" <<SQL
BEGIN;
SET LOCAL lock_timeout='12s';
$auth_sql
SELECT public.retificar_classe_matricula('$enrollment','$target','Teste de concorrência financeira',true);
COMMIT;
SQL

# Payment-first: the canonical per-student advisory lock is held while a
# pending payment is written. A concurrent rectification must retry safely.
PGAPPNAME=klasse_payment_first "${psql_cmd[@]}" >"$tmp/payment.log" 2>&1 <<SQL &
BEGIN;
SELECT pg_advisory_xact_lock(hashtextextended('financeiro:student:$school:$student',0));
INSERT INTO public.pagamentos(escola_id,aluno_id,mensalidade_id,status,valor_pago)
VALUES('$school','$student','$bill','pending',4000);
SELECT pg_sleep(5);
COMMIT;
SQL
pid=$!
wait_sleep klasse_payment_first
expect_error "$tmp/transfer.sql" 40001
wait "$pid" || { cat "$tmp/payment.log"; exit 1; }
# Once committed, external evidence still prevents transfer; do not turn an
# already issued payment into a silently blocked or repriced obligation.
expect_error "$tmp/transfer.sql" P1064
[[ "$("${psql_cmd[@]}" -Atc "SELECT valor=4000 AND turma_id='55555555-5555-5555-5555-555555555555' FROM public.mensalidades WHERE id='$bill'")" == t ]]
# Fixture only: remove rejected test evidence so the next case tests a clean title.
"${psql_cmd[@]}" -c "UPDATE public.pagamentos SET status='rejected' WHERE mensalidade_id='$bill'; DELETE FROM public.pagamentos WHERE mensalidade_id='$bill' AND status='rejected';"

# Transfer-first: a reference attempt with the old amount must wait on the
# title lock, then see the committed tariff and reject the stale amount.
PGAPPNAME=klasse_transfer_first "${psql_cmd[@]}" >"$tmp/transfer.log" 2>&1 <<SQL &
BEGIN;
$auth_sql
SELECT public.retificar_classe_matricula('$enrollment','$target','Teste de concorrência financeira',true);
SELECT pg_sleep(5);
COMMIT;
SQL
pid=$!
wait_sleep klasse_transfer_first
cat >"$tmp/reference.sql" <<SQL
BEGIN;
SET LOCAL lock_timeout='12s';
INSERT INTO public.payment_references(school_id,obligation_id,amount,status)
VALUES('$school','$bill',4000,'pending');
COMMIT;
SQL
expect_error "$tmp/reference.sql" P1063
wait "$pid" || { cat "$tmp/transfer.log"; exit 1; }
[[ "$("${psql_cmd[@]}" -Atc "SELECT valor=5000 AND turma_id='$target' FROM public.mensalidades WHERE id='$bill'")" == t ]]
[[ "$("${psql_cmd[@]}" -Atc "SELECT count(*) FROM public.payment_references WHERE obligation_id='$bill'")" == 0 ]]
echo 'Concurrent checkout/transfer and stale external reference cases passed'
