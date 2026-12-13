#!/usr/bin/env bash
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
psql -X -v ON_ERROR_STOP=1 -f supabase/ops/tests/pedagogical_classes_fixture.sql
python3 - <<'PY_SQL' | psql -X -v ON_ERROR_STOP=1
from pathlib import Path
import re
for f,names in [
 ('supabase/migration_candidates/curricular_generation_complete_identity.sql',['public.gerar_turmas_from_curriculo']),
 ('supabase/migration_candidates/curricular_cohort_resolution_v1.sql',['internal.curricular_cohort_matrix_ids_v1','public.tg_fill_turma_disciplinas']),
 ('supabase/migration_candidates/curriculum_director_writer_authority_v1.sql',['public.curriculo_self_service_allowed_v1','public.curriculo_create_avaliacoes_for_turmas']),
 ('supabase/migration_candidates/curricular_cohort_turma_write_authorization_v1.sql',['internal.guard_turma_editor_identity_v1'])]:
 s=Path(f).read_text()
 for n in names:
  m=re.search(r'CREATE (?:OR REPLACE )?FUNCTION '+re.escape(n)+r'\([\s\S]*?\bAS\s+(\$\w*\$)[\s\S]*?\1\s*;',s,re.I)
  assert m,n
  print(m.group(0))
print("""
CREATE TRIGGER fill_turma_disciplinas_on_turma_insert AFTER INSERT ON public.turmas FOR EACH ROW EXECUTE FUNCTION public.tg_fill_turma_disciplinas();
CREATE TRIGGER trg_zy_guard_turma_editor_identity_v1 BEFORE UPDATE ON public.turmas FOR EACH ROW EXECUTE FUNCTION internal.guard_turma_editor_identity_v1();
GRANT EXECUTE ON FUNCTION public.gerar_turmas_from_curriculo(uuid,uuid,integer,jsonb,text) TO authenticated;
CREATE ROLE klasse_curriculum_writer NOLOGIN NOINHERIT NOBYPASSRLS;
GRANT klasse_curriculum_writer TO CURRENT_USER;
GRANT USAGE ON SCHEMA public,internal,klasse_private,cc_security,auth TO klasse_curriculum_writer;
GRANT SELECT ON public.turmas,public.turma_disciplinas,public.curso_matriz,public.curso_curriculos,public.anos_letivos,public.periodos_letivos,public.avaliacoes,public.escola_users TO klasse_curriculum_writer;
GRANT INSERT ON public.avaliacoes TO klasse_curriculum_writer;
GRANT EXECUTE ON FUNCTION public.klasse_institutional_membership_authority(uuid),public.curriculo_self_service_allowed_v1(uuid),cc_security.allowed_turma(uuid,uuid,integer) TO klasse_curriculum_writer;
GRANT CREATE ON SCHEMA public TO klasse_curriculum_writer;
ALTER FUNCTION public.curriculo_create_avaliacoes_for_turmas(uuid,uuid,uuid,uuid) SECURITY DEFINER;
ALTER FUNCTION public.curriculo_create_avaliacoes_for_turmas(uuid,uuid,uuid,uuid) SET search_path=pg_catalog;
REVOKE ALL ON FUNCTION public.curriculo_create_avaliacoes_for_turmas(uuid,uuid,uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.curriculo_create_avaliacoes_for_turmas(uuid,uuid,uuid,uuid) TO authenticated,service_role;
ALTER FUNCTION public.curriculo_create_avaliacoes_for_turmas(uuid,uuid,uuid,uuid) OWNER TO klasse_curriculum_writer;
REVOKE CREATE ON SCHEMA public FROM klasse_curriculum_writer;
-- Mirror the restricted writer's existing tenant/session reads (not raw
-- authenticated writes). Without this grant the reduced fixture hides offers.
CREATE POLICY fixture_curriculum_writer_read ON public.turmas FOR SELECT TO klasse_curriculum_writer USING(escola_id=public.current_tenant_escola_id() AND public.klasse_auth_session_live() AND cc_security.allowed_turma(escola_id,id,ano_letivo));
CREATE POLICY fixture_curriculum_writer_offering_read ON public.turma_disciplinas FOR SELECT TO klasse_curriculum_writer USING(escola_id=public.current_tenant_escola_id() AND public.klasse_auth_session_live());

""")
PY_SQL
psql -X -v ON_ERROR_STOP=1 -f supabase/ops/candidates/pedagogical_class_authority.sql
psql -X -v ON_ERROR_STOP=1 -f supabase/ops/tests/pedagogical_classes_assertions.sql
