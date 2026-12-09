\set ON_ERROR_STOP on
CREATE SCHEMA cc_security;
GRANT USAGE ON SCHEMA cc_security TO authenticated;
CREATE FUNCTION cc_security.is_enforced(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(current_setting('fixture.polo_enforced',true),'')='true' $$;
CREATE FUNCTION internal.raa_offering_assessment_type_v1(uuid,uuid) RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'trimestral'::text $$;
GRANT USAGE ON SCHEMA internal TO authenticated;
ALTER TABLE public.turmas ADD COLUMN IF NOT EXISTS session_id uuid, ADD COLUMN IF NOT EXISTS opcoes_curriculares_turma jsonb DEFAULT '{}';
ALTER TABLE public.classes ADD COLUMN carga_horaria_semanal integer, ADD COLUMN min_disciplinas_core integer;
ALTER TABLE public.disciplinas_catalogo ADD COLUMN IF NOT EXISTS sigla text, ADD COLUMN IF NOT EXISTS area text;
CREATE TABLE public.modelos_avaliacao(id uuid,escola_id uuid,tipo text,is_default boolean,curso_id uuid,updated_at timestamptz,componentes jsonb);
GRANT SELECT ON public.modelos_avaliacao TO authenticated;
CREATE FUNCTION public.sum_component_pesos(jsonb) RETURNS numeric LANGUAGE sql IMMUTABLE AS $$ SELECT 100::numeric $$;
-- Ordinary subjects only: the cohort resolver and RAA model resolver are fixture
-- doubles. All five publication/draft/sync/assessment writer bodies are real.
CREATE FUNCTION internal.curricular_cohort_matrix_ids_v1(p_school uuid,p_turma uuid,p_override uuid) RETURNS uuid[] LANGUAGE sql STABLE AS $$
 SELECT coalesce(array_agg(cm.id),'{}'::uuid[]) FROM public.turmas t
 JOIN public.curso_matriz cm ON cm.escola_id=t.escola_id AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.ativo
 JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=t.escola_id AND cc.ano_letivo_id=t.ano_letivo_id AND cc.status='published'
 WHERE t.id=p_turma AND t.escola_id=p_school
$$;
UPDATE public.turmas SET session_id=ano_letivo_id;
ALTER TABLE public.turma_disciplinas ADD COLUMN IF NOT EXISTS curso_matriz_id uuid, ADD COLUMN IF NOT EXISTS professor_id uuid,
 ADD COLUMN IF NOT EXISTS periodos_ativos integer[], ADD COLUMN IF NOT EXISTS avaliacao_modelo_snapshot jsonb,
 ADD COLUMN carga_horaria_semanal integer, ADD COLUMN classificacao text, ADD COLUMN entra_no_horario boolean,
 ADD COLUMN avaliacao_mode text, ADD COLUMN avaliacao_disciplina_id uuid, ADD COLUMN modelo_avaliacao_id uuid,
 ADD COLUMN conta_para_media_med boolean;
CREATE UNIQUE INDEX director_td_identity ON public.turma_disciplinas(escola_id,turma_id,curso_matriz_id);
CREATE TABLE IF NOT EXISTS public.periodos_letivos(id uuid,escola_id uuid,ano_letivo_id uuid,tipo text,numero integer);
CREATE TABLE IF NOT EXISTS public.avaliacoes(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,turma_disciplina_id uuid,periodo_letivo_id uuid,ano_letivo integer,trimestre integer,nome text,tipo text,peso numeric,nota_max numeric,UNIQUE(escola_id,turma_disciplina_id,ano_letivo,trimestre,tipo));
CREATE TABLE IF NOT EXISTS public.notas(id uuid PRIMARY KEY,escola_id uuid,avaliacao_id uuid REFERENCES public.avaliacoes(id),valor numeric);
CREATE TABLE public.aulas(id uuid PRIMARY KEY,escola_id uuid,turma_disciplina_id uuid NOT NULL,data date,status text);
CREATE TABLE IF NOT EXISTS public.frequencias(id uuid PRIMARY KEY,escola_id uuid,matricula_id uuid,data date,aula_id uuid REFERENCES public.aulas(id) ON DELETE CASCADE,status text,observacao text,UNIQUE(escola_id,matricula_id,data,aula_id));
GRANT SELECT,INSERT,UPDATE,DELETE ON public.cursos,public.turmas,public.classes,public.disciplinas_catalogo,public.turma_disciplinas,public.avaliacoes,public.notas,public.frequencias TO authenticated;
GRANT SELECT ON public.periodos_letivos TO authenticated;
-- Reproduce the exact nine policy predicates inspected on the hosted schema.
DO $fixture$
DECLARE t text; suffix text; p text:= 'escola_id = current_tenant_escola_id() AND user_has_role_in_school(escola_id, ARRAY[''admin_escola'',''admin'',''admin_financeiro'',''admin_secretaria'',''diretor'',''super_admin'',''global_admin''])';
BEGIN
 FOREACH t IN ARRAY ARRAY['curso_curriculos','curso_matriz','turma_disciplinas'] LOOP
  suffix:=CASE WHEN t='curso_curriculos' THEN '_admin' ELSE '' END;
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK(%s)',t||'_insert'||suffix,t,p);
  EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING(%s) WITH CHECK(%s)',t||'_update'||suffix,t,p,p);
  EXECUTE format('CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING(%s)',t||'_delete'||suffix,t,p);
 END LOOP;
 -- Evidence/structure policies intentionally permissive in this fixture:
 -- the new restrictive policies must block direct director changes.
 FOREACH t IN ARRAY ARRAY['cursos','classes','turmas','disciplinas_catalogo','avaliacoes','notas','frequencias'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY director_test_base ON public.%I TO authenticated USING(escola_id=public.current_tenant_escola_id()) WITH CHECK(escola_id=public.current_tenant_escola_id())',t);
 END LOOP;
END $fixture$;
INSERT INTO public.periodos_letivos VALUES(batch_id(710),batch_id(1),batch_id(31),'TRIMESTRE',1);
INSERT INTO public.turma_disciplinas(id,escola_id,turma_id,curso_matriz_id,professor_id,carga_horaria_semanal,classificacao,entra_no_horario,periodos_ativos,avaliacao_mode,avaliacao_disciplina_id,conta_para_media_med)
SELECT batch_id(703),t.escola_id,t.id,batch_id(361),batch_id(780),3,'core',true,ARRAY[1,2,3],'inherit_school',batch_id(320),true
FROM public.turmas t WHERE t.classe_id=batch_id(311);
INSERT INTO public.avaliacoes(id,escola_id,turma_disciplina_id,periodo_letivo_id,ano_letivo,trimestre,nome,tipo,peso,nota_max)
VALUES(batch_id(704),batch_id(1),batch_id(703),batch_id(710),2026,1,'MAC','MAC',1,20);
INSERT INTO public.notas VALUES(batch_id(701),batch_id(1),batch_id(704),15);
INSERT INTO public.aulas VALUES(batch_id(705),batch_id(1),batch_id(703),DATE '2026-10-12','finalizada');
INSERT INTO public.frequencias VALUES(batch_id(702),batch_id(1),batch_id(706),DATE '2026-10-12',batch_id(705),'presente','registo anterior');
-- Match effective catalogue policy: the real school scope is tenant-only,
-- and the new restrictive director policy supplies the curriculum authority.
ALTER POLICY tenant_catalog ON public.disciplinas_catalogo WITH CHECK(escola_id=public.current_tenant_escola_id());

GRANT SELECT,INSERT,UPDATE,DELETE ON public.curso_matriz,public.curso_curriculos TO authenticated;

CREATE POLICY director_fixture_td_select ON public.turma_disciplinas FOR SELECT TO authenticated USING(escola_id=public.current_tenant_escola_id());

-- Fixture identity helper matches the hosted privilege boundary. JWT/session
-- validation is still a double here; the signed HTTP suite is separate.
ALTER FUNCTION public.safe_auth_uid() SECURITY DEFINER;
ALTER FUNCTION public.safe_auth_uid() SET search_path='';
CREATE FUNCTION public.klasse_auth_session_live() RETURNS boolean
LANGUAGE sql STABLE AS $$ SELECT public.safe_auth_uid() IS NOT NULL $$;
CREATE OR REPLACE FUNCTION public.klasse_institutional_membership_authority(p_school uuid)
RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('user_id',eu.user_id,'school_id',eu.escola_id,'membership_role',eu.papel,
   'capabilities',CASE WHEN current_setting('fixture.deny_institutional',true)='true' THEN '[]'::jsonb ELSE '["curriculum.manage"]'::jsonb END)
 FROM public.escola_users eu WHERE eu.user_id=public.safe_auth_uid() AND eu.escola_id=p_school
 AND eu.papel IN ('diretor','diretor_pedagogico')
$$;
ALTER TABLE public.anos_letivos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.periodos_letivos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.modelos_avaliacao ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.curriculum_preset_subjects ENABLE ROW LEVEL SECURITY;
CREATE POLICY fixture_year_read ON public.anos_letivos FOR SELECT TO authenticated USING(escola_id=public.current_tenant_escola_id());
CREATE POLICY fixture_period_read ON public.periodos_letivos FOR SELECT TO authenticated USING(escola_id=public.current_tenant_escola_id());
CREATE POLICY fixture_model_read ON public.modelos_avaliacao FOR SELECT TO authenticated USING(escola_id=public.current_tenant_escola_id());
CREATE POLICY fixture_preset_read ON public.curriculum_preset_subjects FOR SELECT TO authenticated USING(true);

-- Effective schema columns and read policy for school-local model overrides.
ALTER TABLE public.anos_letivos ADD COLUMN arquivado_em timestamptz;
ALTER TABLE public.curriculum_preset_subjects ADD COLUMN is_avaliavel boolean DEFAULT true, ADD COLUMN avaliacao_mode text DEFAULT 'inherit_school';
ALTER TABLE public.school_subjects ENABLE ROW LEVEL SECURITY;
CREATE POLICY fixture_school_subject_read ON public.school_subjects FOR SELECT TO authenticated USING(escola_id=public.current_tenant_escola_id());
GRANT SELECT ON public.school_subjects TO authenticated;

ALTER TABLE public.curriculum_presets ENABLE ROW LEVEL SECURITY;
CREATE POLICY fixture_preset_catalogue_read ON public.curriculum_presets FOR SELECT TO authenticated USING(true);
GRANT SELECT ON public.curriculum_presets TO authenticated;
