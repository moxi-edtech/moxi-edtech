#!/usr/bin/env bash
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
psql -X -v ON_ERROR_STOP=1 -f supabase/ops/tests/pedagogical_assignment_fixture.sql
python3 - <<'PY_SQL' | psql -X -v ON_ERROR_STOP=1
from pathlib import Path
import re
p=Path('supabase/migrations/20271022142000_cc003_canonical_polo_rls.sql').read_text()
print(p[:p.index('CREATE OR REPLACE FUNCTION cc_security.allowed_aluno')])
for path,names in [('supabase/ops/candidates/pedagogical_grade_authority.sql',['klasse_private.institutional_membership_authority']),('supabase/ops/candidates/pedagogical_domain_fence.sql',['klasse_private.is_pedagogical_principal','klasse_private.pedagogical_domain_restricted'])]:
 p=Path(path).read_text()
 for name in names:
  m=re.search(r'CREATE (?:OR REPLACE )?FUNCTION '+re.escape(name)+r'\([\s\S]*?\bAS\s+(\$\w*\$)[\s\S]*?\1\s*;',p,re.I)
  assert m,name
  print(m.group(0))
print("CREATE FUNCTION public.klasse_institutional_membership_authority(p_school uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT klasse_private.institutional_membership_authority(p_school) $$;")
PY_SQL
psql -X -v ON_ERROR_STOP=1 -f supabase/ops/candidates/pedagogical_assignment_authority.sql
psql -X -v ON_ERROR_STOP=1 -f supabase/ops/tests/pedagogical_assignment_assertions.sql
python3 supabase/ops/tests/pedagogical_assignment_concurrency.py
