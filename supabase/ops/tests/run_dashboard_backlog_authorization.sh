#!/usr/bin/env bash
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
PG_BIN="${PG_BIN:-/usr/local/opt/postgresql@17/bin}"
"$PG_BIN/postgres" --version | grep -q ' 17\.'
ROOT="$(mktemp -d)"
trap '"$PG_BIN/pg_ctl" -D "$ROOT/db" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$ROOT"' EXIT
"$PG_BIN/initdb" -D "$ROOT/db" -A trust --no-locale > /dev/null
"$PG_BIN/pg_ctl" -D "$ROOT/db" -o "-k $ROOT -h '' -p 55479" -l "$ROOT/pg.log" start >/dev/null
export PGHOST="$ROOT" PGPORT=55479 PGDATABASE=postgres
PSQL=("$PG_BIN/psql" -X -v ON_ERROR_STOP=1)
"${PSQL[@]}" -f supabase/ops/tests/dashboard_backlog_authorization_fixture.sql >/dev/null
# Preflight values are deliberately substituted ONLY for this isolated fixture.
# Hosted catalogue hashes are separately verified; candidates stay unchanged.
for entry in 'notification_recipient_scope.sql|get_users_by_role(uuid,public.user_role[])|11b022cfee6fd176628e00827eee204a' 'professor_grade_atomic_idempotency.sql|lancar_notas_batch(uuid,uuid,uuid,uuid,integer,text,jsonb,boolean)|86e5a85534eab4f854f9181efe1ef84d'; do
 IFS='|' read -r file signature original <<< "$entry"
 fixture_hash="$("${PSQL[@]}" -Atc "select md5(btrim(prosrc)) from pg_proc where oid=to_regprocedure('public.$signature')")"
 test "${#fixture_hash}" = 32
 sed "s/$original/$fixture_hash/g" "supabase/ops/candidates/$file" | "${PSQL[@]}" >/dev/null
done
"${PSQL[@]}" -f supabase/ops/tests/dashboard_backlog_authorization_assertions.sql
