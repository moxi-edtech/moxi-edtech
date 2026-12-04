#!/usr/bin/env bash
# Disposable database only, after fixture, migration and contract.
set -euo pipefail
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
pids=()
for i in {1..12}; do
  (psql -X -v ON_ERROR_STOP=1 -v seq="$i" -qAt <<'SQL' >"$tmp/$i.log" 2>&1
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000011',false);
insert into support_reports(id,escola_id,reporter_id,operation,category,subject,note) values(gen_random_uuid(),'00000000-0000-4000-8000-000000000001',auth.uid(),case when :seq % 2=0 then 'manual' else 'page.load' end,case when :seq % 2=0 then 'alunos' end,case when :seq % 2=0 then 'Aluno duplicado' end,case when :seq % 2=0 then 'Dois registos' end);
SQL
  ) & pids+=("$!")
done
for pid in "${pids[@]}"; do wait "$pid" || true; done
test "$(psql -X -qAtc 'select count(*) from support_reports where reporter_id = $$00000000-0000-4000-8000-000000000011$$::uuid')" = 5
test "$(grep -l SUPPORT_RATE_LIMIT "$tmp"/*.log | wc -l | tr -d ' ')" = 8
echo "PASS: 12 parallel mixed-origin submissions, 4 accepted + 1 existing, 8 limited"
# Retry exact prior key even at limit.
psql -X -v ON_ERROR_STOP=1 -qAt <<'SQL'
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000011',false);
insert into support_reports(id,escola_id,reporter_id,operation) values('00000000-0000-4000-8000-000000000021','00000000-0000-4000-8000-000000000001',auth.uid(),'page.load') on conflict do nothing;
SQL
test "$(psql -X -qAtc 'select count(*) from support_reports where reporter_id = $$00000000-0000-4000-8000-000000000011$$::uuid')" = 5
echo "PASS: retry at limit is idempotent"
