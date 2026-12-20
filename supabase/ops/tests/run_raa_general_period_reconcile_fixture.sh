#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
: "${PGURL:?Disposable PG17 required}"
p=(psql "$PGURL" -X -v ON_ERROR_STOP=1)
"${p[@]}" -c "DO \$\$ BEGIN IF current_database()<>'raa_period_fixture' THEN RAISE EXCEPTION 'DISPOSABLE_FIXTURE_REQUIRED'; END IF; END \$\$;"
"${p[@]}" -f "$root/supabase/ops/tests/raa_general_period_reconcile_fixture.sql"
school=$("${p[@]}" -Atc 'select public.fixture_uuid(1)')
year=$("${p[@]}" -Atc 'select public.fixture_uuid(11)')
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
python3 - "$root" "$work" <<'PY'
from pathlib import Path
import sys
root, out = map(Path,sys.argv[1:])
pre = (root/'supabase/ops/raa_106_26_general_reconciliation_preflight.sql').read_text().strip().rstrip(';')
(out/'manifest.sql').write_text("WITH p AS ("+pre+"\n) SELECT md5(string_agg(turma_disciplina_id::text||':'||old_snapshot_digest,',' ORDER BY turma_disciplina_id)) FROM p WHERE decision='candidate_pending_annex';")
(out/'past_window.sql').write_text("""BEGIN;
UPDATE public.periodos_letivos SET data_inicio=(now() AT TIME ZONE 'Africa/Luanda')::date-3,
 data_fim=(now() AT TIME ZONE 'Africa/Luanda')::date-2,trava_notas_em=NULL
 WHERE escola_id=:'escola_id'::uuid AND numero=1;
WITH p AS ("""+pre+"""
) SELECT count(*) FROM p WHERE decision='candidate_pending_annex';
ROLLBACK;
""")
(out/'targets.sql').write_text("WITH p AS ("+pre+"\n) SELECT jsonb_object_agg(turma_disciplina_id::text,jsonb_build_object('target','required','components',jsonb_build_array('fixture_written'))) FROM p WHERE decision='candidate_pending_annex' AND profile='exam_class';")
r = (root/'supabase/ops/raa_general_reconcile_rehearsal.sql').read_text()
assert r.rstrip().endswith('ROLLBACK;')
assert r.count("DO $check$")==1, "duplicated manifest validation"
assert r.count("ALTER TABLE raa_reconcile_plan ADD COLUMN new_snapshot")==1, "duplicated reconciliation body"
assert r.count("\nROLLBACK;")==1, "duplicated rollback boundary"
assert "i.exam_scope_digest,'') !~ '^[0-9a-f]{64}$'" in r, "invalid exam scope digest guard"
r = r[:r.rfind('ROLLBACK;')] + """
DO $$ BEGIN
 IF (SELECT count(*) FROM public.turma_disciplinas WHERE avaliacao_modelo_snapshot->'formula' ? 'raa_106_26_periods')<>249
 OR (SELECT count(*) FROM public.escola_auditoria WHERE acao='raa_model_reconciliation')<>249
 OR EXISTS(SELECT 1 FROM public.turma_disciplinas WHERE escola_id=public.fixture_uuid(2) AND avaliacao_modelo_snapshot->'formula' ? 'raa_106_26_periods')
 THEN RAISE EXCEPTION 'RAA_REHEARSAL_SCOPE_WRONG'; END IF;
 IF md5(pg_get_functiondef('internal.raa_offering_snapshot_guard_v1()'::regprocedure))<>'e219a54ecc075df6a45a073030a79856'
 THEN RAISE EXCEPTION 'RAA_REHEARSAL_GUARD_NOT_RESTORED'; END IF;
END $$;
ROLLBACK;
"""
(out/'rehearsal.sql').write_text(r)
PY
past_count=$("${p[@]}" -qAt -v escola_id="$school" -v ano_id="$year" -f "$work/past_window.sql")
[[ "$past_count" == 0 ]] || { echo "Elapsed period without explicit lock was eligible: $past_count"; exit 1; }
manifest=$("${p[@]}" -At -v escola_id="$school" -v ano_id="$year" -f "$work/manifest.sql")
targets=$("${p[@]}" -At -v escola_id="$school" -v ano_id="$year" -f "$work/targets.sql")
digest=$(printf '%s' 'SYNTHETIC FIXTURE - NOT AN OFFICIAL ANNEX' | sha256sum | cut -d' ' -f1)
scope_digest=$(printf '%s' 'SYNTHETIC EXAM TARGETS - NOT OFFICIAL' | sha256sum | cut -d' ' -f1)
policy='{"transition":{"periods":{"1":[{"code":"MAC","peso":50},{"code":"NPT","peso":50}],"2":[{"code":"MAC","peso":50},{"code":"NPT","peso":50}],"3":[{"code":"MAC","peso":50},{"code":"NPT","peso":50}]}},"exam_class":{"periods":{"1":[{"code":"MAC","peso":50},{"code":"NPT","peso":50}],"2":[{"code":"MAC","peso":50},{"code":"NPT","peso":50}],"3":[{"code":"MAC","peso":100}]}}}'
args=(-v escola_id="$school" -v ano_id="$year" -v expected_count=249 -v expected_manifest="$manifest" -v approved_period_policy="$policy" -v annex_digest="$digest" -v exam_scope_digest="$scope_digest" -v exam_targets="$targets" -f "$work/rehearsal.sql")
PGAPPNAME=raa_fixture_writer "${p[@]}" -c 'BEGIN; LOCK TABLE public.notas IN ROW EXCLUSIVE MODE; SELECT pg_sleep(8); ROLLBACK;' >"$work/writer.log" 2>&1 &
pid=$!
for i in $(seq 1 30); do
 locked=$("${p[@]}" -Atc "SELECT count(*) FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid WHERE a.application_name='raa_fixture_writer' AND l.relation='public.notas'::regclass AND l.granted AND l.mode='RowExclusiveLock'")
 [[ "$locked" == 1 ]] && break
 sleep 0.1
done
[[ "$locked" == 1 ]] || { wait "$pid"; echo 'Writer lock was not acquired'; exit 1; }
if "${p[@]}" -v VERBOSITY=verbose "${args[@]}" >"$work/blocked.log" 2>&1; then
 wait "$pid"; echo 'Concurrent writer did not block rehearsal'; exit 1
fi
grep -E '55P03|could not obtain lock' "$work/blocked.log"
wait "$pid"
"${p[@]}" "${args[@]}"
"${p[@]}" <<'SQL'
DO $$ BEGIN
 IF (SELECT count(*) FROM public.turma_disciplinas)<>272
 OR EXISTS(SELECT 1 FROM public.turma_disciplinas WHERE avaliacao_modelo_snapshot->'formula' ? 'raa_106_26_periods')
 OR EXISTS(SELECT 1 FROM public.escola_auditoria)
 THEN RAISE EXCEPTION 'RAA_REHEARSAL_ROLLBACK_FAILED'; END IF;
END $$;
SQL
echo RAA_249_SYNTHETIC_REHEARSAL_PASSED
