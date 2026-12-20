#!/usr/bin/env bash
set -euo pipefail
# Run only against an empty disposable PostgreSQL 17 database.
: "${PGURL:?Supply a disposable database URL}"
cd "$(dirname "$0")"
psql "$PGURL" -X -v ON_ERROR_STOP=1 -f curriculum_template_first_atomic_fixture.sql
psql "$PGURL" -X -v ON_ERROR_STOP=1 -f curriculum_template_first_atomic_verify.sql
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
actor='{"sub":"00000000-0000-4000-8000-000000000051","escola_id":"00000000-0000-4000-8000-000000000001"}'
install="SELECT public.curriculo_install_orchestrated('00000000-0000-4000-8000-000000000001','esg_puniv_cej','00000000-0000-4000-8000-000000000031',true,false,NULL,NULL,NULL);"
# Hold the first transaction briefly after publication; the second must wait and re-read.
printf '%s\n' 'BEGIN;' 'SET LOCAL ROLE authenticated;' "SELECT set_config('request.jwt.claims','$actor',true);" "$install" 'SELECT pg_sleep(2);' 'COMMIT;' | psql "$PGURL" -XAt -v ON_ERROR_STOP=1 > "$tmp/a" &
a=$!
sleep 0.3
printf '%s\n' 'BEGIN;' 'SET LOCAL ROLE authenticated;' "SELECT set_config('request.jwt.claims','$actor',true);" "$install" 'COMMIT;' | psql "$PGURL" -XAt -v ON_ERROR_STOP=1 > "$tmp/b" &
b=$!
wait "$a"; wait "$b"
cat "$tmp/a" "$tmp/b"
grep -q '"classes_published": 2' "$tmp/a"
grep -q 'CURRICULO_JA_PUBLICADO' "$tmp/b"
psql "$PGURL" -X -v ON_ERROR_STOP=1 <<'SQL'
DO $$ BEGIN
 IF (SELECT count(*) FROM public.curso_curriculos WHERE status='published')<>2 THEN RAISE EXCEPTION 'publication duplicate or missing'; END IF;
 IF EXISTS ((SELECT * FROM public.curso_matriz EXCEPT SELECT * FROM public.fixture_original)
 UNION ALL (SELECT * FROM public.fixture_original EXCEPT SELECT * FROM public.curso_matriz)) THEN RAISE EXCEPTION 'customized matrix changed'; END IF;
 IF (SELECT nome FROM public.cursos LIMIT 1)<>'CEJ escolar' THEN RAISE EXCEPTION 'course renamed'; END IF;
END $$;
SQL
draft="SELECT public.curriculo_ensure_editable_class('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000021','00000000-0000-4000-8000-000000000031');"
printf '%s\n' 'BEGIN;' 'SET LOCAL ROLE authenticated;' "SELECT set_config('request.jwt.claims','$actor',true);" "$draft" 'SELECT pg_sleep(2);' 'COMMIT;' | psql "$PGURL" -XAt -v ON_ERROR_STOP=1 > "$tmp/c" &
c=$!
sleep 0.3
printf '%s\n' 'BEGIN;' 'SET LOCAL ROLE authenticated;' "SELECT set_config('request.jwt.claims','$actor',true);" "$draft" 'COMMIT;' | psql "$PGURL" -XAt -v ON_ERROR_STOP=1 > "$tmp/d" &
d=$!
wait "$c"; wait "$d"
cat "$tmp/c" "$tmp/d"
grep -q '"createdDraft": true' "$tmp/c"
grep -q '"createdDraft": false' "$tmp/d"
psql "$PGURL" -X -v ON_ERROR_STOP=1 <<'SQL'
DO $$ BEGIN
 IF (SELECT count(*) FROM public.curso_curriculos WHERE status='draft')<>1 THEN RAISE EXCEPTION 'draft duplicated'; END IF;
 IF (SELECT count(*) FROM public.curso_matriz cm JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id WHERE cc.status='draft')<>2 THEN RAISE EXCEPTION 'draft not cloned completely'; END IF;
 IF (SELECT count(*) FROM public.curso_matriz cm JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id WHERE cc.status='draft' AND cm.grupo_opcao_turma='lingua_estrangeira')<>1 THEN RAISE EXCEPTION 'cohort metadata lost'; END IF;
END $$;
SQL
echo 'PASS: concurrent publish, idempotent retry, exact customization preservation, concurrent draft cloning'
