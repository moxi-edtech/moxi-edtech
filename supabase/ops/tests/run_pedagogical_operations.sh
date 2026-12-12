#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
pg="${PG17_BIN:-/usr/local/opt/postgresql@17/bin}"
tmp="$(mktemp -d /private/tmp/klasse-662-operations.XXXXXX)"
cleanup() {
 "$pg/pg_ctl" -D "$tmp/data" -m immediate stop >/dev/null 2>&1 || true
 case "$tmp" in /private/tmp/klasse-662-operations.*) rm -rf -- "$tmp" ;; esac
}
trap cleanup EXIT
"$pg/initdb" -D "$tmp/data" -A trust --no-locale >/dev/null
"$pg/pg_ctl" -D "$tmp/data" -l "$tmp/log" -o "-k $tmp -p 55442 -c listen_addresses=''" start >/dev/null
sql=("$pg/psql" -X -qAt -v ON_ERROR_STOP=1 -h "$tmp" -p 55442 -d postgres)
for f in pedagogical_domain_fence_local_fixture pedagogical_domain_fence_fixture pedagogical_direct_write_fixture pedagogical_domain_capabilities_baseline; do
 "${sql[@]}" -f "$root/supabase/ops/tests/$f.sql"
done
"${sql[@]}" -f "$root/supabase/ops/candidates/pedagogical_domain_fence.sql"
"${sql[@]}" -f "$root/supabase/ops/tests/pedagogical_domain_capabilities_fixture.sql"
for f in pedagogical_direct_write_containment pedagogical_domain_capability_gates; do
 "${sql[@]}" -f "$root/supabase/ops/candidates/$f.sql"
done
"${sql[@]}" -f "$root/supabase/ops/tests/pedagogical_operations_fixture.sql"
node - "$root" <<'JS' | "${sql[@]}"
const fs=require('fs');const source=fs.readFileSync(process.argv[2]+'/supabase/migrations/20271022142000_cc003_canonical_polo_rls.sql','utf8');
for(const name of ['is_school_admin','is_enforced','allowed_turma']) {
 const expression=new RegExp('CREATE OR REPLACE FUNCTION cc_security\\.'+name+'\\([\\s\\S]*?AS \\$\\$[\\s\\S]*?\\$\\$;');
 const match=source.match(expression);if(!match)throw Error(name);process.stdout.write(match[0]+'\n');
}
JS
"${sql[@]}" -f "$root/supabase/ops/tests/pedagogical_operations_calendar_baseline.sql"
"${sql[@]}" -c "INSERT INTO public.fixture_calendar_meta SELECT oid,proowner,proacl,prosecdef,prorettype FROM pg_proc WHERE oid IN ('public.calendario_avaliacoes_validate()'::regprocedure,'public.calendario_avaliacoes_realizacao_guard()'::regprocedure,'public.publicar_calendario_avaliacoes(uuid[])'::regprocedure)"
candidate="$root/supabase/ops/candidates/pedagogical_operation_scope_reconciliation.sql"
"${sql[@]}" -f "$candidate"
"${sql[@]}" -f "$root/supabase/ops/tests/pedagogical_operations_assertions.sql"
if "${sql[@]}" -f "$candidate" >"$tmp/replay.log" 2>&1; then
 echo 'FAIL: operation candidate accepted replay' >&2; exit 1
fi
grep -q 'PEDAGOGICAL_OPERATIONS_BASELINE_CHANGED' "$tmp/replay.log"
"${sql[@]}" -f "$root/supabase/ops/tests/pedagogical_remaining_writers_fixture.sql"
"${sql[@]}" -f "$root/supabase/ops/tests/pedagogical_remaining_writers_baseline.sql"
"${sql[@]}" -c "CREATE TABLE public.fixture_writer_meta AS SELECT oid,proowner,proacl,prosecdef,prorettype,provolatile FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname IN ('configure_teacher_workload_atomic','get_teacher_workload_config','assign_teacher_regime_atomic','replace_teacher_titular_atomic','replace_teacher_subjects_atomic','gerar_mapa_aproveitamento_turma')"
"${sql[@]}" -f "$root/supabase/ops/candidates/pedagogical_remaining_domain_writers.sql"
"${sql[@]}" -f "$root/supabase/ops/tests/pedagogical_remaining_writers_assertions.sql"
if "${sql[@]}" -f "$root/supabase/ops/candidates/pedagogical_remaining_domain_writers.sql" >"$tmp/writers-replay.log" 2>&1; then
 echo 'FAIL: writers accepted baseline drift/replay' >&2; exit 1
fi
grep -q 'PEDAGOGICAL_WRITERS_BASELINE_CHANGED' "$tmp/writers-replay.log"
review() {
 "${sql[@]}" -c "BEGIN; SET ROLE authenticated; SET test.uid='10000000-0000-4000-8000-000000000001'; SET test.school='00000000-0000-4000-8000-000000000001'; WITH decided AS (UPDATE public.planos_aula SET status='$1',returned_reason='review' WHERE id='21000000-0000-4000-8000-000000000004' AND status='enviado' RETURNING id) SELECT 'decisions='||count(*) FROM decided; SELECT pg_sleep(1); COMMIT;"
}
review aprovado >"$tmp/approve.log" & first=$!
review devolvido >"$tmp/return.log" & second=$!
wait "$first"
wait "$second"
test "$(grep -h -c '^decisions=1$' "$tmp/approve.log" "$tmp/return.log" | awk '{n+=$1} END {print n}')" = 1
test "$(grep -h -c '^decisions=0$' "$tmp/approve.log" "$tmp/return.log" | awk '{n+=$1} END {print n}')" = 1
echo 'PASS: operation scopes, gated RLS, plan transitions, calendar invokers, batch atomicity and academic-job recursion'
echo 'PASS: competing authenticated-role plan decisions commit exactly once'
echo 'PASS: existing report/workload/regime writers, immutable HR contract, scope denial, metadata and policy preservation'
