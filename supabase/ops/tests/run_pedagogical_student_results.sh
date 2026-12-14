#!/usr/bin/env bash
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
PG_BIN="${PG_BIN:-/usr/local/opt/postgresql@17/bin}"
"$PG_BIN/postgres" --version | grep -q ' 17\.'
ROOT="$(mktemp -d)"
trap '"$PG_BIN/pg_ctl" -D "$ROOT/db" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$ROOT"' EXIT
"$PG_BIN/initdb" -D "$ROOT/db" -A trust --no-locale >/dev/null
"$PG_BIN/pg_ctl" -D "$ROOT/db" -o "-k $ROOT -h '' -p 55481" -l "$ROOT/pg.log" start >/dev/null
export PGHOST="$ROOT" PGPORT=55481 PGDATABASE=postgres
PSQL=("$PG_BIN/psql" -X -v ON_ERROR_STOP=1)
"${PSQL[@]}" -f supabase/ops/tests/dashboard_backlog_authorization_fixture.sql >/dev/null
"${PSQL[@]}" -f supabase/ops/tests/pedagogical_student_results_fixture.sql >/dev/null
"${PSQL[@]}" -f supabase/ops/candidates/pedagogical_scoped_grade_reader.sql >/dev/null
# Hosted reader hash is exact. Substitute only the two simulated scope helpers.
H="$("${PSQL[@]}" -Atc "select md5(btrim(prosrc)) from pg_proc where oid='internal.klasse_history_read(uuid,uuid,uuid,uuid,uuid,text)'::regprocedure")"
G="$("${PSQL[@]}" -Atc "select md5(btrim(prosrc)) from pg_proc where oid='klasse_private.pedagogical_grade_view_allowed(uuid,uuid,uuid,uuid,integer)'::regprocedure")"
sed -e "s/bf91b18a42ddf9e5e4e5b1543e4a0330/$H/g" -e "s/ca788b917505bb657bd88d71fbfeb2a3/$G/g" supabase/ops/candidates/pedagogical_student_results_read.sql | "${PSQL[@]}" >/dev/null
"${PSQL[@]}" -f supabase/ops/tests/pedagogical_student_results_assertions.sql
