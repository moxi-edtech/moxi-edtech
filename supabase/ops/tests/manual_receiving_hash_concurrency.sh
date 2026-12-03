#!/usr/bin/env bash
set -euo pipefail
# Never run this synthetic mutation test on a hosted database.
case "${PGHOST:-}" in 127.0.0.1|/tmp/klasse533-*) ;; *) echo "Disposable local DB required"; exit 1;; esac
test "$(psql -XAt -c 'select current_database()')" = "manual_receipts_fixture"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
psql -X -v ON_ERROR_STOP=1 <<'SQL'
INSERT INTO pagamentos(id,escola_id,aluno_id,mensalidade_id,valor_pago)
VALUES
 ('00000000-0000-4000-8000-000000000a71','00000000-0000-4000-8000-000000000a11','00000000-0000-4000-8000-000000000a12','00000000-0000-4000-8000-000000000a26',50),
 ('00000000-0000-4000-8000-000000000a72','00000000-0000-4000-8000-000000000a11','00000000-0000-4000-8000-000000000a12','00000000-0000-4000-8000-000000000a36',200);
SQL
PGAPPNAME=klasse-proof-race-a psql -X -v ON_ERROR_STOP=1 >"$tmp/a.log" 2>&1 <<'SQL' &
BEGIN;
UPDATE pagamentos SET evidence_url='race-proof',meta=jsonb_build_object('lote_id','race-a','proof_sha256',repeat('c',64)) WHERE id='00000000-0000-4000-8000-000000000a71';
SELECT pg_sleep(3);
COMMIT;
SQL
a=$!
ready=0
for attempt in $(seq 1 40); do
  if [ "$(psql -XAt -c "SELECT count(*) FROM pg_stat_activity WHERE application_name='klasse-proof-race-a' AND wait_event='PgSleep'")" = 1 ]; then ready=1; break; fi
  sleep 0.05
done
if [ "$ready" != 1 ]; then wait "$a" || true; cat "$tmp/a.log"; exit 1; fi
if PGAPPNAME=klasse-proof-race-b psql -X -v ON_ERROR_STOP=1 >"$tmp/b.log" 2>&1 <<'SQL'
UPDATE pagamentos SET evidence_url='race-proof',meta=jsonb_build_object('lote_id','race-b','proof_sha256',repeat('c',64)) WHERE id='00000000-0000-4000-8000-000000000a72';
SQL
then
  wait "$a"; echo "Concurrent duplicate was accepted"; exit 1
fi
wait "$a"
grep -q 'já foi usado noutra operação' "$tmp/b.log"
test "$(psql -XAt -c "SELECT count(*) FROM pagamentos WHERE meta->>'proof_sha256'=repeat('c',64)")" = 1
echo MANUAL_RECEIVING_HASH_CONCURRENCY_PASS
