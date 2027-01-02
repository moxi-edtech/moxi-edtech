#!/usr/bin/env bash
set -euo pipefail
url=${1:?disposable PostgreSQL URL}
dir=$(mktemp -d)
holder=''
cleanup() { touch "$dir/release"; if [[ -n "$holder" ]]; then kill "$holder" 2>/dev/null || true; wait "$holder" 2>/dev/null || true; fi; rm -rf "$dir"; }
trap cleanup EXIT
# Checkout's exact existing per-student advisory key. Independent actual
# academic mutation must refuse, not wait or partially change a title.
psql "$url" -v ON_ERROR_STOP=1 >"$dir/holder.log" 2>&1 <<SQL &
BEGIN;
SELECT pg_advisory_xact_lock(hashtextextended('financeiro:student:00000000-0000-4000-8000-000000000001:00000000-0000-4000-8000-000000000259',0));
\! touch '$dir/ready'
\! timeout 15 sh -c 'until test -e "$dir/release"; do sleep .05; done'
COMMIT;
SQL
holder=$!
for _ in $(seq 1 100); do [[ -e "$dir/ready" ]] && break; kill -0 "$holder" 2>/dev/null || { cat "$dir/holder.log"; exit 1; }; sleep .05; done
[[ -e "$dir/ready" ]] || { cat "$dir/holder.log"; exit 1; }
psql "$url" -v ON_ERROR_STOP=1 <<'SQL'
DO $assert$
DECLARE denied boolean:=false;
BEGIN
 BEGIN UPDATE public.matriculas SET turma_id='00000000-0000-4000-8000-000000000251' WHERE id='00000000-0000-4000-8000-000000000258';
 EXCEPTION WHEN serialization_failure THEN denied:=true; END;
 IF NOT denied OR NOT EXISTS(SELECT 1 FROM public.matriculas WHERE id='00000000-0000-4000-8000-000000000258' AND turma_id='00000000-0000-4000-8000-000000000250')
 OR NOT EXISTS(SELECT 1 FROM public.mensalidades WHERE id='00000000-0000-4000-8000-000000000265' AND turma_id='00000000-0000-4000-8000-000000000250' AND valor_pago_total=10)
 OR EXISTS(SELECT 1 FROM internal.mensalidade_transfer_holds WHERE mensalidade_id='00000000-0000-4000-8000-000000000265')
 OR EXISTS(SELECT 1 FROM internal.academic_protected_finance_transfer_proofs_v1 WHERE enrollment_id='00000000-0000-4000-8000-000000000258')
 THEN RAISE EXCEPTION 'Competing checkout key did not atomically refuse transfer'; END IF;
END $assert$;
SQL
touch "$dir/release"; wait "$holder"; holder=''
psql "$url" -v ON_ERROR_STOP=1 <<'SQL'
UPDATE public.matriculas SET turma_id='00000000-0000-4000-8000-000000000251' WHERE id='00000000-0000-4000-8000-000000000258';
DO $assert$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM internal.mensalidade_transfer_holds WHERE mensalidade_id='00000000-0000-4000-8000-000000000265' AND turma_destino_id='00000000-0000-4000-8000-000000000251')
 OR NOT EXISTS(SELECT 1 FROM internal.academic_protected_finance_transfer_proofs_v1 WHERE enrollment_id='00000000-0000-4000-8000-000000000258')
 OR NOT EXISTS(SELECT 1 FROM public.mensalidades WHERE id='00000000-0000-4000-8000-000000000265' AND turma_id='00000000-0000-4000-8000-000000000250' AND valor_pago_total=10)
 THEN RAISE EXCEPTION 'Retry after released checkout fence did not preserve partial title'; END IF;
END $assert$;
SELECT 'PASS independent checkout-key contention refused atomically, retry after release preserved partial title and canonical hold';
SQL
