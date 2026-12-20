#!/usr/bin/env bash
# Opt-in PostgreSQL 17 benchmark. Requires the incremental workflow fixture after
# joint_assignment_director_authority_v1, with neither Warp experiment applied.
# Run from the repository root, against a dedicated local disposable cluster.
set -euo pipefail
if [[ "${PGHOST:-}" != 127.0.0.1 || "${PGDATABASE:-}" != setup_resolution_fixture ]]; then
  echo 'Requires a dedicated local setup_resolution_fixture on 127.0.0.1' >&2
  exit 1
fi
b="$(mktemp -d)"
echo "Synthetic benchmark results: $b"
psql0=(psql -X -v ON_ERROR_STOP=1)
seed=setup_resolution_warp_concurrency_fixture
db=setup_resolution_warp_profile_fixture
if [[ "$("${psql0[@]}" -Atc "SELECT current_setting('server_version_num')::int BETWEEN 170000 AND 179999 AND current_database()='setup_resolution_fixture'")" != t ]]; then
  echo 'Wrong PostgreSQL version or fixture name' >&2
  exit 1
fi
if [[ "$("${psql0[@]}" -Atc "SELECT count(*) FROM pg_database WHERE datname IN ('$db','$seed')")" != 0 ]]; then
  echo 'Benchmark clone already exists; refusing to touch it' >&2
  exit 1
fi
createdb -T "$PGDATABASE" "$seed"
trap 'PGDATABASE=setup_resolution_fixture dropdb --if-exists "$db"; PGDATABASE=setup_resolution_fixture dropdb --if-exists "$seed"' EXIT
PGDATABASE="$seed" "${psql0[@]}" -v joint_seed_only=true -v joint_authority_installed=true -f supabase/ops/tests/pedagogical_joint_coordinated_plan_assert.sql > "$b/seed.log" 2>&1
PGDATABASE="$seed" "${psql0[@]}" -f supabase/ops/tests/pedagogical_joint_rpc_archive_load.sql > "$b/archive.log" 2>&1
actors=(diretor_pedagogico diretor)
school=a7000000-0000-4000-8000-000000000001
target=a7000000-0000-4000-8000-000000000097
offer=a7000000-0000-4000-8000-000000000014
prof=a7000000-0000-4000-8000-000000000100
rpc="public.pedagogical_joint_coordinated_v1('$school','$target','$offer','$prof')"
for cfg in ${WARP_RPC_CONFIGS:-baseline projection indexes combined}; do
  case "$cfg" in baseline|projection|indexes|combined) ;; *) exit 1 ;; esac
  PGDATABASE=setup_resolution_fixture dropdb --if-exists "$db"; createdb -T "$seed" "$db"; export PGDATABASE="$db"
  if [[ $cfg == projection || $cfg == combined ]]; then "${psql0[@]}" -f supabase/ops/candidates/pedagogical_joint_editor_projection_v1.sql > "$b/install-$cfg.log" 2>&1; fi
  if [[ $cfg == indexes || $cfg == combined ]]; then "${psql0[@]}" -f supabase/ops/candidates/warp_quadro_horarios_indexes_v1.sql >> "$b/install-$cfg.log" 2>&1; fi
  for role in "${actors[@]}"; do
    if [[ "$role" == diretor ]]; then actor=07830000-0000-4000-8000-000000000201; sess=07830000-0000-4000-8000-000000000202
    else actor=a7000000-0000-4000-8000-000000000020; sess=a7000000-0000-4000-8000-000000000098; fi
    auth="SET LOCAL ROLE authenticated;
SET LOCAL \"fixture.actor\" TO '$actor';
SET LOCAL \"fixture.live\" TO 'true';
SET LOCAL \"fixture.tenant\" TO '$school';
SET LOCAL \"fixture.role\" TO '$role';
SET LOCAL \"request.jwt.claim.role\" TO 'authenticated';
SET LOCAL \"request.jwt.claim.sub\" TO '$actor';
SET LOCAL \"request.jwt.claims\" TO '{\"role\":\"authenticated\",\"sub\":\"$actor\",\"session_id\":\"$sess\"}';"
    {
      echo 'BEGIN;'
      echo "SET LOCAL track_functions='all';"
      cat supabase/ops/tests/pedagogical_joint_coordinated_rpc_profile.sql
      echo "$auth"
      echo "SELECT pg_temp.warp_rpc_profile('$school','$target','$offer','$prof',$rpc);"
      echo 'ROLLBACK;'
    } | "${psql0[@]}" > "$b/$cfg-$role.log" 2>&1
    if [[ "$role" == diretor_pedagogico ]]; then
      {
        echo 'BEGIN; SET LOCAL statement_timeout = '\''8s'\'';'
        echo "$auth"
        echo "SELECT $rpc;"
        echo 'ROLLBACK;'
      } > "$b/read.sql"
      for c in 1 2 5; do
        PGOPTIONS='-c jit=off' pgbench -n -c "$c" -j "$c" -t 14 -l --log-prefix="$b/pgbench-$cfg-$c" -f "$b/read.sql" > "$b/load-$cfg-$c.log" 2>&1
        grep -Fx "number of transactions actually processed: $((14*c))/$((14*c))" "$b/load-$cfg-$c.log"
        grep -Fx 'number of failed transactions: 0 (0.000%)' "$b/load-$cfg-$c.log"
      done
    fi
  done
  "${psql0[@]}" -c "SELECT indexrelname,idx_scan FROM pg_stat_user_indexes WHERE relname='quadro_horarios' ORDER BY indexrelname" > "$b/index-$cfg.log"
done
echo 'DONE'
