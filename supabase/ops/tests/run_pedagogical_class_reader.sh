#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
pg="${PG17_BIN:-/usr/local/opt/postgresql@17/bin}"
tmp="$(mktemp -d /private/tmp/klasse-662-reader.XXXXXX)"
cleanup() {
 "$pg/pg_ctl" -D "$tmp/data" -m immediate stop >/dev/null 2>&1 || true
 case "$tmp" in /private/tmp/klasse-662-reader.*) rm -rf -- "$tmp" ;; esac
}
trap cleanup EXIT
"$pg/initdb" -D "$tmp/data" -A trust --no-locale >/dev/null
"$pg/pg_ctl" -D "$tmp/data" -l "$tmp/log" -o "-k $tmp -p 55440 -c listen_addresses=''" start >/dev/null
sql=("$pg/psql" -X -q -v ON_ERROR_STOP=1 -h "$tmp" -p 55440 -d postgres)
"${sql[@]}" -f "$root/supabase/ops/tests/pedagogical_class_reader_fixture.sql"
# Use the real canonical polo helpers already present in the repository.
node - "$root" <<'JS' | "${sql[@]}"
const fs=require('fs');const source=fs.readFileSync(process.argv[2]+'/supabase/migrations/20271022142000_cc003_canonical_polo_rls.sql','utf8');
for(const name of ['is_school_admin','is_enforced','allowed_turma']) {
 const expression=new RegExp('CREATE OR REPLACE FUNCTION cc_security\\.'+name+'\\([\\s\\S]*?AS \\$\\$[\\s\\S]*?\\$\\$;');
 const match=source.match(expression);if(!match)throw Error(name);process.stdout.write(match[0]+'\n');
}
JS
"${sql[@]}" -f "$root/supabase/ops/tests/pedagogical_class_reader_baseline.sql"
"${sql[@]}" -f "$root/supabase/ops/candidates/pedagogical_class_reader_contract.sql"
"${sql[@]}" -f "$root/supabase/ops/tests/pedagogical_class_reader_assertions.sql"
