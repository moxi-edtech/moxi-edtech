#!/usr/bin/env bash
set -euo pipefail
url=${1:?disposable PostgreSQL URL}
# Both contenders use actual triggers. No production/stage database, no
# trigger override or bypass. Two directions exercise existing row locks.
dir=$(mktemp -d)
holder=''
cleanup() { touch "$dir/release"; if [[ -n "$holder" ]]; then kill "$holder" 2>/dev/null || true; wait "$holder" 2>/dev/null || true; fi; rm -rf "$dir"; }
trap cleanup EXIT
wait_ready() {
  for _ in $(seq 1 100); do [[ -e "$dir/ready" ]] && return 0; kill -0 "$holder" 2>/dev/null || { cat "$dir/holder.log"; return 1; }; sleep .05; done
  cat "$dir/holder.log"; return 1
}
# First direction: actual curriculum update obtains the school fence.
psql "$url" -v ON_ERROR_STOP=1 >"$dir/holder.log" 2>&1 <<SQL &
BEGIN;
UPDATE public.curso_matriz SET ativo=false WHERE id='00000000-0000-4000-8000-000000000095';
\! touch '$dir/ready'
\! timeout 15 sh -c 'until test -e "$dir/release"; do sleep .05; done'
COMMIT;
SQL
holder=$!
wait_ready
psql "$url" -v ON_ERROR_STOP=1 <<'SQL'
DO $assert$
DECLARE denied boolean:=false; n int;
BEGIN
 SELECT count(*) INTO n FROM internal.academic_temporal_eligibility_events_v1 WHERE kind='observed';
 BEGIN
 UPDATE public.matriculas SET ativo=false,status='desistente' WHERE id='00000000-0000-4000-8000-000000000090';
 EXCEPTION WHEN SQLSTATE 'PT409' THEN
  IF SQLERRM<>'TEMPORAL_ELIGIBILITY_CONCURRENT_REVIEW' THEN RAISE; END IF; denied:=true;
 END;
 IF NOT denied OR (SELECT count(*) FROM internal.academic_temporal_eligibility_events_v1 WHERE kind='observed')<>n
 OR NOT EXISTS(SELECT 1 FROM public.matriculas WHERE id='00000000-0000-4000-8000-000000000090' AND ativo AND status='ativo')
 THEN RAISE EXCEPTION 'Competing status edit was not atomically rejected'; END IF;
END $assert$;
SQL
touch "$dir/release"; wait "$holder"; holder=''
rm "$dir/ready" "$dir/release"
# Reverse direction: actual status update holds the fence.
psql "$url" -v ON_ERROR_STOP=1 >"$dir/holder.log" 2>&1 <<SQL &
BEGIN;
UPDATE public.matriculas SET ativo=false,status='desistente' WHERE id='00000000-0000-4000-8000-000000000090';
\! touch '$dir/ready'
\! timeout 15 sh -c 'until test -e "$dir/release"; do sleep .05; done'
COMMIT;
SQL
holder=$!
wait_ready
psql "$url" -v ON_ERROR_STOP=1 <<'SQL'
DO $assert$
DECLARE denied boolean:=false;
BEGIN
 BEGIN
 UPDATE public.curso_matriz SET ativo=true WHERE id='00000000-0000-4000-8000-000000000095';
 EXCEPTION WHEN SQLSTATE 'PT409' THEN
  IF SQLERRM<>'TEMPORAL_ELIGIBILITY_CONCURRENT_REVIEW' THEN RAISE; END IF; denied:=true;
 END;
 IF NOT denied OR EXISTS(SELECT 1 FROM public.curso_matriz WHERE id='00000000-0000-4000-8000-000000000095' AND ativo)
 THEN RAISE EXCEPTION 'Competing curricular edit was not atomically rejected'; END IF;
END $assert$;
SQL
touch "$dir/release"; wait "$holder"; holder=''
psql "$url" -v ON_ERROR_STOP=1 <<'SQL'
DO $assert$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.matriculas WHERE id='00000000-0000-4000-8000-000000000090' AND NOT ativo AND status='desistente')
 OR NOT EXISTS(SELECT 1 FROM internal.academic_temporal_eligibility_events_v1 WHERE enrollment_id='00000000-0000-4000-8000-000000000090' AND NOT active_value AND status_value='desistente' AND kind='observed')
 THEN RAISE EXCEPTION 'Winning transaction did not record prospective state'; END IF;
END $assert$;
SELECT 'PASS independent connections: curriculum/status fence both directions, losing mutation rolled back, winning observation retained';
SQL
