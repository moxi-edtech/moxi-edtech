#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf -- "$tmp"' EXIT
python3 - "$root" "$tmp" <<'PY'
from pathlib import Path
import sys
root,tmp=map(Path,sys.argv[1:])
sys.path.insert(0,str(root/'supabase/ops/tests'))
from pedagogical_artifact_boundary_fixture import sql as boundary_sql
(tmp/'boundary.sql').write_text(boundary_sql(root))
polo=(root/'supabase/migrations/20271022142000_cc003_canonical_polo_rls.sql').read_text()
setup="""CREATE OR REPLACE FUNCTION public.check_super_admin_role() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT EXISTS(SELECT 1 FROM public.profiles WHERE user_id=auth.uid() AND role IN ('super_admin','global_admin')) $$;
-- The full-writers fixture owns the two shared tables; its test transaction rolled back.
-- Require that baseline instead of recreating tables or masking drift with IF NOT EXISTS.
DO $archive_polo_fixture$ BEGIN
 IF to_regclass('public.escola_polos') IS NULL OR to_regclass('public.escola_user_polos') IS NULL THEN
  RAISE EXCEPTION 'ARCHIVE_SHARED_POLO_FIXTURE_MISSING';
 END IF;
 IF EXISTS(SELECT 1 FROM public.escola_polos) OR EXISTS(SELECT 1 FROM public.escola_user_polos) THEN
  RAISE EXCEPTION 'ARCHIVE_SHARED_POLO_FIXTURE_NOT_EMPTY';
 END IF;
END $archive_polo_fixture$;
CREATE TABLE public.escola_turma_polos(escola_id uuid,turma_id uuid,ano_letivo integer,polo_id uuid);
CREATE TABLE cc_security.enforced_schools(escola_id uuid,enabled boolean);
INSERT INTO cc_security.enforced_schools VALUES('00000000-0000-4000-8000-000000000001',true);
INSERT INTO public.escola_polos(id,escola_id,ativo) VALUES('f8670000-0000-4000-8000-000000000080','00000000-0000-4000-8000-000000000001',true);
INSERT INTO public.escola_user_polos(escola_id,user_id,polo_id) VALUES('00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000009','f8670000-0000-4000-8000-000000000080');
INSERT INTO public.escola_turma_polos SELECT escola_id,id,ano_letivo,'f8670000-0000-4000-8000-000000000080'::uuid FROM public.turmas WHERE escola_id='00000000-0000-4000-8000-000000000001';
"""
(tmp/'polo.sql').write_text(setup+polo[polo.index('CREATE OR REPLACE FUNCTION cc_security.is_school_admin'):polo.index('REVOKE ALL ON FUNCTION cc_security.is_school_admin')])
fence=(root/'supabase/ops/candidates/pedagogical_domain_fence.sql').read_text()
(tmp/'principal.sql').write_text(fence[fence.index('CREATE FUNCTION klasse_private.is_pedagogical_principal()'):fence.index('-- Explicitly reviewed school-keyed financial tables')])
runner=(root/'supabase/ops/tests/run_pedagogical_full_writers.sh').read_text().replace('root="$(cd "$(dirname "$0")/../../.." && pwd)"',f'root="{root}"')
for path in [tmp/'principal.sql',
 root/'supabase/ops/tests/pedagogical_document_fixture.sql',root/'supabase/ops/candidates/pedagogical_document_contract.sql',
 root/'supabase/ops/tests/pedagogical_agenda_fixture.sql',root/'supabase/ops/candidates/pedagogical_agenda_contract.sql',
 tmp/'boundary.sql',root/'supabase/ops/candidates/pedagogical_document_agenda_read_policies.sql',
 root/'supabase/ops/tests/pedagogical_artifact_policy_assertions.sql',
 root/'supabase/ops/candidates/pedagogical_academic_capability_contract.sql',
 root/'supabase/ops/tests/pedagogical_archive_fixture.sql',tmp/'polo.sql',
 root/'supabase/ops/candidates/pedagogical_archive_storage_scope.sql',
 root/'supabase/ops/candidates/pedagogical_archive_readers.sql',
 root/'supabase/ops/tests/pedagogical_archive_assertions.sql']:
 runner+='\n"${sql[@]}" -f "'+str(path)+'"\n'
runner+='\nif "${sql[@]}" -f "'+str(root/'supabase/ops/candidates/pedagogical_archive_storage_scope.sql')+'" >"$tmp/archive-replay.log" 2>&1; then exit 1; fi\ngrep -q PEDAGOGICAL_ARCHIVE_STORAGE_BASELINE_CHANGED "$tmp/archive-replay.log"\n'
(tmp/'run.sh').write_text(runner.replace('--no-locale >/dev/null','--no-locale --encoding=UTF8 >/dev/null'))
PY
bash "$tmp/run.sh"
