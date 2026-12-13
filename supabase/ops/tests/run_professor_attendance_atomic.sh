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
"${sql[@]}" -f "$root/supabase/ops/tests/professor_attendance_atomic_assertions.sql"
race(){
 "${sql[@]}" -c "BEGIN; SET ROLE authenticated; SET test.uid='10000000-0000-4000-8000-000000000002'; SET test.school='10000000-0000-4000-8000-000000000001'; SET test.role='professor'; SET test.live='yes'; SET test.polo='yes'; SELECT 'replayed='||(public.upsert_frequencias_batch(fid(1),fid(5),fid(10),'2026-12-17',test_batch('concurrent'))->>'replayed'); SELECT pg_sleep(0.5); COMMIT;"
}
race >"$tmp/one.log" & first=$!
race >"$tmp/two.log" & second=$!
wait "$first"; wait "$second"
test "$(grep -h '^replayed=' "$tmp/one.log" "$tmp/two.log" | sort | paste -sd, -)" = 'replayed=false,replayed=true'
"${sql[@]}" -c "SELECT public.assert_true((SELECT count(*)=3 FROM public.frequencias WHERE data='2026-12-17'),'race row count'); SELECT public.assert_true((SELECT count(*)=1 FROM public.audit_logs WHERE details->>'data'='2026-12-17'),'single atomic audit under retry')" >/dev/null
"${sql[@]}" -c "SELECT public.assert_true((SELECT count(*)=3 FROM public.audit_logs),'one audit per operation'); SELECT public.assert_true((SELECT count(*)=3 FROM public.aulas),'one aula per day')"
if "${sql[@]}" -f "$candidate" >"$tmp/replay.log" 2>&1; then echo 'unexpected replay'; exit 1; fi
grep -q ATTENDANCE_ATOMIC_BASELINE_CHANGED "$tmp/replay.log"
echo 'PASS: atomic receipt, actor/tenant/year/roster, legacy explicit marks and concurrent retry'
