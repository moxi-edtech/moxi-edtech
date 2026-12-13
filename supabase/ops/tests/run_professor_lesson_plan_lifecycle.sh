#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
pg="${PG17_BIN:-/usr/local/opt/postgresql@17/bin}"
tmp="$(mktemp -d /tmp/klasse-plan-lifecycle.XXXXXX)"
cleanup(){ "$pg/pg_ctl" -D "$tmp/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf -- "$tmp"; }
trap cleanup EXIT
"$pg/initdb" -D "$tmp/data" -A trust --no-locale >/dev/null
"$pg/pg_ctl" -D "$tmp/data" -l "$tmp/log" -o "-k $tmp -p 55479 -c listen_addresses=''" start >/dev/null
sql=("$pg/psql" -X -qAt -v ON_ERROR_STOP=1 -h "$tmp" -p 55479 -d postgres)
"${sql[@]}" -f "$root/supabase/ops/tests/professor_lesson_plan_lifecycle_fixture.sql"
"${sql[@]}" -f "$root/supabase/ops/candidates/professor_lesson_plan_lifecycle_guard.sql"
"${sql[@]}" -f "$root/supabase/ops/tests/professor_lesson_plan_lifecycle_assertions.sql"
if "${sql[@]}" -f "$root/supabase/ops/candidates/professor_lesson_plan_lifecycle_guard.sql" >"$tmp/replay.log" 2>&1; then echo 'unexpected replay'; exit 1; fi
grep -q LESSON_PLAN_LIFECYCLE_BASELINE_CHANGED "$tmp/replay.log"
# Two reviewers race on the same submitted plan; one state-qualified write wins.
"${sql[@]}" -c "SET ROLE authenticated; SET test.uid='30000000-0000-0000-0000-000000000001'; SET test.school='20000000-0000-0000-0000-000000000001'; SET test.role='professor'; SET test.live='yes'; SET test.polo='yes'; INSERT INTO public.planos_aula(id,escola_id,professor_id,turma_disciplina_id,data,status,tema) VALUES('c0000000-0000-0000-0000-000000000002',public.current_tenant_escola_id(),'10000000-0000-0000-0000-000000000001','b0000000-0000-0000-0000-000000000001',current_date+1,'enviado','Concorrência');"
review(){
 "${sql[@]}" -c "BEGIN; SET ROLE authenticated; SET test.uid='$2'; SET test.school='20000000-0000-0000-0000-000000000001'; SET test.role='admin'; SET test.live='yes'; SET test.polo='yes'; WITH decided AS (UPDATE public.planos_aula SET status='$1',returned_reason='Rever' WHERE id='c0000000-0000-0000-0000-000000000002' AND status='enviado' RETURNING id) SELECT 'decisions='||count(*) FROM decided; SELECT pg_sleep(0.5); COMMIT;"
}
review aprovado 30000000-0000-0000-0000-000000000002 >"$tmp/approve.log" & first=$!
review devolvido 30000000-0000-0000-0000-000000000003 >"$tmp/return.log" & second=$!
wait "$first"; wait "$second"
test "$(grep -h '^decisions=' "$tmp/approve.log" "$tmp/return.log" | sort | paste -sd, -)" = 'decisions=0,decisions=1'
echo 'PASS: competing reviewers commit exactly one decision'
echo 'PASS: lesson-plan lifecycle, role isolation, review, immutable approval, replay guard'

"${sql[@]}" -f "$root/supabase/ops/tests/professor_lesson_plan_private_read.sql"
"${sql[@]}" -f "$root/supabase/ops/candidates/professor_lesson_plan_private_read.sql"
"${sql[@]}" -f "$root/supabase/ops/tests/professor_lesson_plan_private_read_assertions.sql"
echo 'PASS: raw plan privacy and published student projection'
