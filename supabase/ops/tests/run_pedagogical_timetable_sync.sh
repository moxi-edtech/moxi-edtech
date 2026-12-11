#!/usr/bin/env bash
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
psql -X -v ON_ERROR_STOP=1 -f supabase/ops/candidates/pedagogical_timetable_sync_authority.sql
psql -X -v ON_ERROR_STOP=1 -f supabase/ops/tests/pedagogical_timetable_sync_assertions.sql
python3 supabase/ops/tests/pedagogical_timetable_sync_concurrency.py
