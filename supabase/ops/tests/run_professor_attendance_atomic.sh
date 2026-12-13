#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
pg="${PG17_BIN:-/usr/local/opt/postgresql@17/bin}"
tmp="$(mktemp -d /tmp/klasse-attendance.XXXXXX)"
cleanup(){ "$pg/pg_ctl" -D "$tmp/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf -- "$tmp"; }
trap cleanup EXIT
"$pg/initdb" -D "$tmp/data" -U postgres -A trust --no-locale >/dev/null
"$pg/pg_ctl" -D "$tmp/data" -l "$tmp/log" -o "-k $tmp -p 55481 -c listen_addresses=''" start >/dev/null
sql=("$pg/psql" -X -qAt -v ON_ERROR_STOP=1 -h "$tmp" -p 55481 -U postgres -d postgres)
"${sql[@]}" -f "$root/supabase/ops/tests/professor_attendance_atomic_fixture.sql"
# Reconstruct only the exact historical function body in the disposable fixture.
node - "$root" <<'JS' | "${sql[@]}"
const fs=require('fs'); const source=fs.readFileSync(process.argv[2]+'/supabase/migrations/20260301000000_harden_rpc_guards_and_boletim_refresh.sql','utf8');
const match=source.match(/CREATE OR REPLACE FUNCTION public\.upsert_frequencias_batch\([\s\S]*?\n\$\$;/);
if(!match)throw Error('baseline unavailable');
process.stdout.write(match[0].replace('SET status = EXCLUDED.status, updated_at = now()','SET status = EXCLUDED.status')+'\n');
JS
"${sql[@]}" -c "REVOKE ALL ON FUNCTION public.upsert_frequencias_batch(uuid,uuid,uuid,date,jsonb) FROM PUBLIC,anon; GRANT EXECUTE ON FUNCTION public.upsert_frequencias_batch(uuid,uuid,uuid,date,jsonb) TO authenticated,service_role"
candidate="$root/supabase/ops/candidates/professor_attendance_atomic_retry.sql"
"${sql[@]}" -f "$candidate"
"${sql[@]}" <<'SQL'
CREATE FUNCTION public.test_snapshot(day date) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.upsert_frequencias_batch(fid(1),fid(5),fid(10),day,test_batch('snapshot')||jsonb_build_object('mode','snapshot'))
$$;
CREATE FUNCTION public.test_versioned_batch(mutation text,day date) RETURNS jsonb LANGUAGE sql AS $$
 SELECT test_batch(mutation)||jsonb_build_object('base_version',test_snapshot(day)->>'base_version')
$$;
SQL
"${sql[@]}" -f "$root/supabase/ops/tests/professor_attendance_atomic_assertions.sql"
payload=$("${sql[@]}" -c "SET ROLE authenticated; SET test.uid='10000000-0000-4000-8000-000000000002'; SET test.school='10000000-0000-4000-8000-000000000001'; SET test.role='professor'; SET test.live='yes'; SET test.polo='yes'; SELECT test_versioned_batch('concurrent','2026-12-17');")
race(){
 "${sql[@]}" -c "BEGIN; SET ROLE authenticated; SET test.uid='10000000-0000-4000-8000-000000000002'; SET test.school='10000000-0000-4000-8000-000000000001'; SET test.role='professor'; SET test.live='yes'; SET test.polo='yes'; SELECT 'replayed='||(public.upsert_frequencias_batch(fid(1),fid(5),fid(10),'2026-12-17','$payload'::jsonb)->>'replayed'); SELECT pg_sleep(0.5); COMMIT;"
}
race >"$tmp/one.log" & first=$!
race >"$tmp/two.log" & second=$!
wait "$first"; wait "$second"
test "$(grep -h '^replayed=' "$tmp/one.log" "$tmp/two.log" | sort | paste -sd, -)" = 'replayed=false,replayed=true'
"${sql[@]}" -c "SELECT public.assert_true((SELECT count(*)=3 FROM public.frequencias WHERE data='2026-12-17'),'race row count'); SELECT public.assert_true((SELECT count(*)=1 FROM public.audit_logs WHERE details->>'data'='2026-12-17'),'single atomic audit under retry')" >/dev/null
"${sql[@]}" -c "SELECT public.assert_true((SELECT count(*)=3 FROM public.audit_logs),'one audit per operation'); SELECT public.assert_true((SELECT count(*)=3 FROM public.aulas),'one aula per day')"
# Two devices hold the same official version but submit different mutations.
first_payload=$("${sql[@]}" -c "SET ROLE authenticated; SET test.uid='10000000-0000-4000-8000-000000000002'; SET test.school='10000000-0000-4000-8000-000000000001'; SET test.role='professor'; SET test.live='yes'; SET test.polo='yes'; SELECT test_versioned_batch('device-one','2026-12-19');")
second_payload=$(node -e 'let p=JSON.parse(process.argv[1]);p.mutation_id="device-two";p.presencas[0].status="falta";console.log(JSON.stringify(p))' "$first_payload")
device(){
 "${sql[@]}" -c "BEGIN; SET ROLE authenticated; SET test.uid='10000000-0000-4000-8000-000000000002'; SET test.school='10000000-0000-4000-8000-000000000001'; SET test.role='professor'; SET test.live='yes'; SET test.polo='yes'; SELECT public.upsert_frequencias_batch(fid(1),fid(5),fid(10),'2026-12-19','$1'::jsonb); SELECT pg_sleep(0.3); COMMIT;"
}
device "$first_payload" >"$tmp/device-one.log" 2>&1 & d1=$!
device "$second_payload" >"$tmp/device-two.log" 2>&1 & d2=$!
d1rc=0; wait "$d1" || d1rc=$?
d2rc=0; wait "$d2" || d2rc=$?
test "$((d1rc!=0 ? 1 : 0))" -ne "$((d2rc!=0 ? 1 : 0))"
grep -q ATTENDANCE_VERSION_CONFLICT "$tmp/device-one.log" "$tmp/device-two.log"
"${sql[@]}" -c "SELECT public.assert_true((SELECT count(*)=3 FROM public.frequencias WHERE data='2026-12-19'),'one winning batch'); SELECT public.assert_true((SELECT count(*)=1 FROM public.audit_logs WHERE details->>'data'='2026-12-19'),'one winning audit');"
echo 'PASS: distinct device mutations cannot overwrite a newer official version'
# Exact installed closure function, tested in the disposable schema.
"${sql[@]}" <<'SQL'
ALTER TABLE public.periodos_letivos ADD COLUMN trava_notas_em timestamptz;
ALTER TABLE public.audit_logs ADD COLUMN entity_id text;
ALTER TABLE public.frequencia_status_periodo ADD COLUMN aluno_id uuid,ADD COLUMN matricula_id uuid,ADD COLUMN aulas_previstas integer,ADD COLUMN presencas integer,ADD COLUMN faltas integer,ADD COLUMN atrasos integer,ADD COLUMN percentual_presenca numeric,ADD COLUMN frequencia_min_percent numeric,ADD COLUMN abaixo_minimo boolean,ADD COLUMN updated_at timestamptz;
ALTER TABLE public.frequencia_status_periodo ADD UNIQUE(escola_id,turma_id,periodo_letivo_id,aluno_id);
CREATE FUNCTION public.academic_grade_window_state(date,date,timestamptz,timestamptz) RETURNS text LANGUAGE sql AS $$SELECT 'past'::text$$;
CREATE FUNCTION public.frequencia_resumo_periodo(uuid,uuid) RETURNS TABLE(escola_id uuid,turma_id uuid,periodo_letivo_id uuid,aluno_id uuid,matricula_id uuid,aulas_previstas integer,presencas integer,faltas integer,atrasos integer,percentual_presenca numeric,frequencia_min_percent numeric,abaixo_minimo boolean) LANGUAGE sql AS $$
 SELECT m.escola_id,m.turma_id,$2,m.aluno_id,m.id,count(f.*)::integer,count(*) FILTER(WHERE f.status='presente')::integer,count(*) FILTER(WHERE f.status='falta')::integer,count(*) FILTER(WHERE f.status='atraso')::integer,100::numeric,75::numeric,false FROM public.matriculas m JOIN public.frequencias f ON f.matricula_id=m.id AND f.periodo_letivo_id=$2 WHERE m.turma_id=$1 GROUP BY m.escola_id,m.turma_id,m.aluno_id,m.id
$$;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT INSERT,UPDATE ON public.frequencia_status_periodo TO authenticated;
GRANT INSERT ON public.audit_logs TO authenticated;
SQL
"${sql[@]}" -f "$root/supabase/ops/tests/professor_attendance_closure_baseline.sql"
"${sql[@]}" -f "$root/supabase/ops/candidates/professor_attendance_period_serialization.sql"
late_payload=$("${sql[@]}" -c "SET ROLE authenticated; SET test.uid='10000000-0000-4000-8000-000000000002'; SET test.school='10000000-0000-4000-8000-000000000001'; SET test.role='professor'; SET test.live='yes'; SET test.polo='yes'; SELECT test_versioned_batch('late','2026-12-18');")
# Close while a second connection tries to submit a valid old snapshot.
"${sql[@]}" -c "BEGIN; SET ROLE authenticated; SET test.uid='10000000-0000-4000-8000-000000000012'; SET test.school='10000000-0000-4000-8000-000000000001'; SET test.role='admin'; SET test.live='yes'; SET test.polo='yes'; SELECT public.fechar_periodo_academico(fid(1),fid(5),fid(20)); SELECT pg_sleep(1); COMMIT;" >"$tmp/close.log" & closer=$!
# Wait until the exclusive transaction lock is held, not just a wall-clock delay.
for attempt in $(seq 1 50); do
  if [ "$("${sql[@]}" -c "SELECT EXISTS(SELECT 1 FROM pg_locks WHERE locktype='advisory' AND mode='ExclusiveLock' AND granted)")" = t ]; then break; fi
  sleep 0.03
done
"${sql[@]}" -c "SET ROLE authenticated; SET test.uid='10000000-0000-4000-8000-000000000002'; SET test.school='10000000-0000-4000-8000-000000000001'; SET test.role='professor'; SET test.live='yes'; SET test.polo='yes'; SELECT public.reject(\$\$SELECT public.upsert_frequencias_batch(fid(1),fid(5),fid(10),'2026-12-18','$late_payload'::jsonb)\$\$,'40001');"
wait "$closer"
"${sql[@]}" -c "SELECT public.assert_true((SELECT count(*)=0 FROM public.frequencias WHERE data='2026-12-18'),'late write refused after closure');"
echo 'PASS: concurrent closure uses the same transaction fence'
if "${sql[@]}" -f "$candidate" >"$tmp/replay.log" 2>&1; then echo 'unexpected replay'; exit 1; fi
grep -q ATTENDANCE_ATOMIC_BASELINE_CHANGED "$tmp/replay.log"
echo 'PASS: atomic receipt, actor/tenant/year/roster, legacy explicit marks and concurrent retry'
