#!/usr/bin/env bash
set -euo pipefail
# Disposable PostgreSQL 17 only. Existing fixture uses a validator/materializer double.
cd "$(dirname "$0")"
P=(psql -X -qAt -v ON_ERROR_STOP=1)
if [[ -n "${PGURL:-}" ]]; then P+=("$PGURL"); fi
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
"${P[@]}" -f curriculum_self_service_batch_fixture.sql >"$tmp/fixture"
grep -q 'PASS: batch transaction' "$tmp/fixture"
actor='{"sub":"00000000-0000-4000-8000-000000000054","escola_id":"00000000-0000-4000-8000-000000000001"}'
args="batch_id(1),batch_id(31),jsonb_build_array(jsonb_build_object('cursoId',batch_id(301),'classeId',batch_id(311)),jsonb_build_object('cursoId',batch_id(302),'classeId',batch_id(312))),batch_id(320),'[{\"nome\":\"Ingles\",\"carga\":3,\"classificacao\":\"core\"},{\"nome\":\"Frances\",\"carga\":2,\"classificacao\":\"optativa\"}]'::jsonb"
auth() {
 printf '%s\n' 'BEGIN;' 'SET LOCAL ROLE authenticated;' "SET LOCAL request.jwt.claims='$actor';" "$1" 'COMMIT;' | "${P[@]}"
}
ready() {
 for _ in $(seq 1 100); do
  if [[ "$("${P[@]}" -c "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE application_name='$1' AND wait_event='PgSleep')")" == t ]]; then return; fi
  sleep .1
 done
 echo 'Transaction did not reach hold point'; exit 1
}
revision=$(auth "SELECT public.curriculo_self_service_batch_v1($args)->>'revision';")
[[ "$revision" =~ ^[a-f0-9]{32}$ ]]
apply="SELECT public.curriculo_self_service_batch_v1($args,'$revision');"
# Canonical teacher lock: reject before modifying any class or catalogue.
PGAPPNAME=batch-teacher-lock "${P[@]}" -c "BEGIN; SELECT pg_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||batch_id(1)::text,0)); SELECT pg_sleep(3); COMMIT;" >"$tmp/teacher" 2>&1 &
holder=$!
ready batch-teacher-lock
if auth "$apply" >"$tmp/conflict" 2>&1; then
 echo 'Unexpected batch publication during teacher assignment'; exit 1
fi
grep -q ACADEMIC_CONTEXT_RETRY "$tmp/conflict"
wait "$holder"
[[ "$("${P[@]}" -c "SELECT count(*) FROM public.curso_curriculos WHERE curso_id IN(batch_id(301),batch_id(302));")" == 3 ]]
# Two browser sessions applying one reviewed revision. Only one commits.
PGAPPNAME=batch-first auth "$apply SELECT pg_sleep(3);" >"$tmp/first" 2>&1 &
holder=$!
ready batch-first
if auth "$apply" >"$tmp/second" 2>&1; then
 echo 'Stale batch applied twice'; exit 1
fi
grep -Eq 'CURRICULO_CHANGED|CURRICULO_SOURCE_REVIEW_REQUIRED|CURRICULO_SUBJECT_ALREADY_PRESENT' "$tmp/second"
wait "$holder"
grep -q '"classes": 2' "$tmp/first"
"${P[@]}" <<'SQL'
DO $$ BEGIN
 IF (SELECT count(*) FROM public.curso_curriculos WHERE curso_id IN(batch_id(301),batch_id(302)))<>5
 OR (SELECT count(*) FROM public.curso_curriculos WHERE curso_id IN(batch_id(301),batch_id(302)) AND status='published')<>3
 OR (SELECT count(*) FROM public.disciplinas_catalogo WHERE escola_id=batch_id(1) AND nome='Frances')<>1
 OR (SELECT count(*) FROM public.curso_matriz WHERE id IN(batch_id(361),batch_id(362),batch_id(363)))<>3
 THEN RAISE EXCEPTION 'BATCH_RETRY_OR_HISTORY_INVALID'; END IF;
END $$;
SQL
echo 'PASS: competing batch revisions and shared teacher lock (fixture doubles)'

