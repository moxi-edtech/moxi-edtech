#!/usr/bin/env bash
set -euo pipefail
# The existing queue migration, ACL and concurrency contracts must have passed
# already in this same disposable fixture database.
psql -X -v ON_ERROR_STOP=1 -f supabase/ops/tests/crm_commercial_email_events_fixture.sql
python3 - <<'PY' | psql -X -v ON_ERROR_STOP=1
from pathlib import Path
s=Path('supabase/ops/candidates/crm_lead_qualification_v1.sql').read_text()
a=s.index('CREATE OR REPLACE FUNCTION klasse_private.crm_lead_qualification')
b=s.index('-- Pedidos já recebidos.')
print(s[a:b])
print("REVOKE ALL ON FUNCTION public.klasse_landing_commercial_lead_v1(uuid,text,text,text,text,text,integer,integer,jsonb,text,jsonb) FROM PUBLIC,anon,authenticated;")
print("GRANT EXECUTE ON FUNCTION public.klasse_landing_commercial_lead_v1(uuid,text,text,text,text,text,integer,integer,jsonb,text,jsonb) TO service_role;")
PY
psql -X -v ON_ERROR_STOP=1 -f supabase/ops/tests/crm_commercial_email_events_contract.sql
