#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
: "${PGURL:?Disposable PG17 required}"
p=(psql "$PGURL" -X -v ON_ERROR_STOP=1)
"${p[@]}" <<'SQL'
DO $$ BEGIN
 IF current_database()<>'raa_period_fixture'
 OR (SELECT count(*) FROM public.turma_disciplinas)<>272
 OR EXISTS(SELECT 1 FROM public.escola_auditoria) THEN RAISE EXCEPTION 'DISPOSABLE_REHEARSED_FIXTURE_REQUIRED'; END IF;
END $$;
-- Extend only the existing isolated synthetic fixture. No production data/roles.
CREATE TABLE public.escolas(id uuid PRIMARY KEY);
INSERT INTO public.escolas VALUES(public.fixture_uuid(1)),(public.fixture_uuid(2)),(public.fixture_uuid(3));
ALTER TABLE public.anos_letivos ADD COLUMN arquivado_em timestamptz;
-- A third school has a still-active previous year. It must remain untouched.
INSERT INTO public.anos_letivos(id,escola_id,ano,ativo) VALUES(public.fixture_uuid(13),public.fixture_uuid(3),2025,true);
INSERT INTO public.cursos VALUES(public.fixture_uuid(24),public.fixture_uuid(3),'esg_puniv_cej','puniv');
INSERT INTO public.classes VALUES(public.fixture_uuid(36),public.fixture_uuid(3),10);
INSERT INTO public.turmas VALUES(public.fixture_uuid(47),public.fixture_uuid(3),public.fixture_uuid(13),2025,public.fixture_uuid(24),public.fixture_uuid(36),'ABERTO','ativo');
INSERT INTO public.turma_disciplinas SELECT public.fixture_uuid(1273),public.fixture_uuid(3),public.fixture_uuid(47),public.fixture_uuid(2273),avaliacao_modelo_snapshot,modelo_avaliacao_id,periodos_ativos,carga_horaria_semanal FROM public.turma_disciplinas WHERE id=public.fixture_uuid(1001);
INSERT INTO public.curso_matriz VALUES(public.fixture_uuid(2273),public.fixture_uuid(3),public.fixture_uuid(9273),100,3);
CREATE TABLE public.exame_sessoes(id uuid);
CREATE TABLE public.exame_componentes(id uuid);
CREATE FUNCTION public.safe_auth_uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULL::uuid $$;
-- This stub satisfies the installed-contract presence check only. Real signed
-- JWT document reads are exercised in the existing separate workflow job.
CREATE FUNCTION public.raa_document_period_rows_v1(uuid,uuid,uuid[],uuid[]) RETURNS void LANGUAGE sql AS $$ SELECT NULL::void $$;
-- This fixture is disposable; test the same pinned-definition gate using a
-- synthetic definition digest. The production script never accepts a
-- caller-supplied digest or a mock resolver.
CREATE FUNCTION internal.klasse_raw_resolve_estado_resultado_academico_base(uuid,uuid) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{"fixture":true}'::jsonb $$;
CREATE FUNCTION internal.raa_general_exam_final_from_percurso_v1(integer,numeric,text,numeric,integer,integer) RETURNS numeric LANGUAGE sql AS $$ SELECT NULL::numeric $$;
INSERT INTO public.avaliacoes(id,escola_id,turma_disciplina_id,ano_letivo,trimestre,tipo)
 VALUES(public.fixture_uuid(9000),public.fixture_uuid(1),public.fixture_uuid(1260),2026,1,'NPP');
INSERT INTO public.notas(id,escola_id,avaliacao_id,matricula_id,valor,is_isento)
 VALUES(public.fixture_uuid(9001),public.fixture_uuid(1),public.fixture_uuid(9000),public.fixture_uuid(9002),13,false);
SQL
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
python3 - "$root" "$work" <<'PY'
from pathlib import Path
import sys
root, out = map(Path, sys.argv[1:])
s=(root/'supabase/ops/raa_general_reconcile_apply.sql').read_text()
assert s.rstrip().endswith('COMMIT;')
assert s.count('\nCOMMIT;')==1
assert s.count('DO $patch$')==1
assert s.count('END $restore$;')==1
plan=s[s.index('WITH params AS ('):s.index('DELETE FROM raa_reconcile_plan')].strip().rstrip(';')
policy="""{"transition":{"periods":{"1":[{"code":"MAC","peso":50},{"code":"NPT","peso":50}],"2":[{"code":"MAC","peso":50},{"code":"NPT","peso":50}],"3":[{"code":"MAC","peso":50},{"code":"NPT","peso":50}]}},"exam_class":{"periods":{"1":[{"code":"MAC","peso":50},{"code":"NPT","peso":50}],"2":[{"code":"MAC","peso":50},{"code":"NPT","peso":50}],"3":[{"code":"MAC","peso":100}]}}}"""
(out/'manifest.sql').write_text("WITH p AS ("+plan+"), c AS (SELECT * FROM p WHERE decision='candidate_pending_annex'), e AS (SELECT jsonb_object_agg(turma_disciplina_id::text,jsonb_build_object('target','required','components',jsonb_build_array('fixture_written'))) AS targets FROM c WHERE profile='exam_class') SELECT jsonb_build_object('expected_count',count(*),'expected_manifest',md5(string_agg(turma_disciplina_id::text||':'||old_snapshot_digest,',' ORDER BY turma_disciplina_id)),'policy','"+policy+"'::jsonb,'annex_digest',encode(sha256(convert_to('SYNTHETIC FIXTURE NOT OFFICIAL','UTF8')),'hex'),'exam_targets',e.targets,'exam_scope_digest',encode(sha256(convert_to(e.targets::text,'UTF8')),'hex'),'approval_ref','synthetic-fixture-only') FROM c CROSS JOIN e GROUP BY e.targets;")
PY
manifest=$("${p[@]}" -At -f "$work/manifest.sql")
# Production pins cannot be satisfied by this isolated fixture. The unmodified
# writer must fail closed first; only then adapt its exact pins for fixture tests.
production_script="$root/supabase/ops/raa_general_reconcile_apply.sql"
if "${p[@]}" -v activation_manifest="$manifest" -f "$production_script" >"$work/resolver.log" 2>&1; then
 echo "unverified final resolver accepted"; exit 1
fi
grep RAA_ACTIVATION_FINAL_RESOLVER_REQUIRED "$work/resolver.log"
fixture_digest=$("${p[@]}" -Atc "select md5(pg_get_functiondef('internal.klasse_raw_resolve_estado_resultado_academico_base(uuid,uuid)'::regprocedure))")
script="$work/activation.sql"
sed -e "s/8b3e8513d653126da6300fc42f1749b5/$fixture_digest/g" -e "s/f9f73acfcfcc05f9f30657fe91be7a54/$fixture_digest/g" "$production_script" > "$script"
bad=$(python3 -c 'import json,sys; x=json.loads(sys.argv[1]); x["expected_count"]+=1; print(json.dumps(x))' "$manifest")
if "${p[@]}" -v activation_manifest='{}' -f "$script" >"$work/missing.log" 2>&1; then
 echo "missing evidence accepted"; exit 1
fi
grep RAA_ACTIVATION_EVIDENCE_REQUIRED "$work/missing.log"
if "${p[@]}" -v activation_manifest="$bad" -f "$script" >"$work/stale.log" 2>&1; then
 echo "stale manifest accepted"; exit 1
fi
grep RAA_RECONCILIATION_MANIFEST_CHANGED "$work/stale.log"
PGAPPNAME=raa_global_fixture_writer "${p[@]}" -c 'BEGIN; LOCK TABLE public.notas IN ROW EXCLUSIVE MODE; SELECT pg_sleep(8); ROLLBACK;' >"$work/lock.log" 2>&1 &
pid=$!
for i in $(seq 1 30); do
 locked=$("${p[@]}" -Atc "SELECT count(*) FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid WHERE a.application_name='raa_global_fixture_writer' AND l.relation='public.notas'::regclass AND l.granted AND l.mode='RowExclusiveLock'")
 [[ "$locked" == 1 ]] && break
 sleep 0.1
done
[[ "$locked" == 1 ]] || { wait "$pid"; exit 1; }
if "${p[@]}" -v activation_manifest="$manifest" -f "$script" >"$work/blocked.log" 2>&1; then
 wait "$pid"; echo "concurrent writer accepted"; exit 1
fi
grep -E 'could not obtain lock' "$work/blocked.log"
wait "$pid"
"${p[@]}" -v activation_manifest="$manifest" -f "$script"
"${p[@]}" <<'SQL'
DO $$ BEGIN
 IF (SELECT count(*) FROM public.turma_disciplinas WHERE avaliacao_modelo_snapshot->'formula' ? 'raa_106_26_periods')<>250
 OR (SELECT count(*) FROM public.turma_disciplinas WHERE escola_id=public.fixture_uuid(2) AND avaliacao_modelo_snapshot->'formula' ? 'raa_106_26_periods')<>1
 OR EXISTS(SELECT 1 FROM public.turma_disciplinas WHERE escola_id=public.fixture_uuid(3) AND avaliacao_modelo_snapshot->'formula' ? 'raa_106_26_periods')
 OR (SELECT count(*) FROM public.escola_auditoria WHERE acao='raa_model_reconciliation')<>250
 OR (SELECT count(*) FROM public.notas)<>1
 OR (SELECT valor FROM public.notas WHERE id=public.fixture_uuid(9001)) IS DISTINCT FROM 13::numeric
 OR md5(pg_get_functiondef('internal.raa_offering_snapshot_guard_v1()'::regprocedure))<>'e219a54ecc075df6a45a073030a79856'
 THEN RAISE EXCEPTION 'RAA_GLOBAL_COMMIT_VERIFICATION_FAILED'; END IF;
END $$;
SQL
if "${p[@]}" -v activation_manifest="$manifest" -f "$script" >"$work/replay.log" 2>&1; then
 echo "replay accepted"; exit 1
fi
grep RAA_RECONCILIATION_MANIFEST_CHANGED "$work/replay.log"
echo RAA_GLOBAL_250_SYNTHETIC_COMMIT_PASSED
