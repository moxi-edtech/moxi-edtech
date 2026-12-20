#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
base="$(mktemp)"
trap 'rm -f "$base"' EXIT
# Use only the initial access/authorization fixture, not the later intake contracts.
sed '/SELECT .internal CRM regression checks passed. AS result;/q' internal_crm_team.sql | sed 's|\\ir ../../migrations/|\\i ../../migrations/|' > "$base"
psql -X -v ON_ERROR_STOP=1 -f "$base"
psql -X -v ON_ERROR_STOP=1 -f crm_commercial_workflow_fixture.sql
psql -X -v ON_ERROR_STOP=1 -f crm_commercial_workflow_contract.sql
