-- Extend the existing isolated class-definition fixture; never apply hosted.
ALTER TABLE public.cursos ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE public.cursos ADD COLUMN status_aprovacao text, ADD COLUMN is_custom boolean, ADD COLUMN created_at timestamptz DEFAULT now(), ADD COLUMN updated_at timestamptz DEFAULT now();
ALTER TABLE public.cursos ADD UNIQUE(escola_id,codigo);
ALTER TABLE public.curriculum_presets ADD COLUMN name text, ADD COLUMN category text, ADD COLUMN course_code text;
INSERT INTO public.curriculum_presets(id,class_min,class_max,name,category,course_code) VALUES
 ('test_offering_ok',10,12,'Modelo A','ESG_PUNIV','TESTA'),
 ('test_offering_missing',10,12,'Modelo B','ESG_CICLO1','TESTB'),
 ('test_offering_duplicate',10,12,'Modelo C','ESG_PUNIV','TESTC'),
 ('test_offering_legacy',10,12,'Modelo D','ESG_PUNIV','TESTD'),
 ('test_offering_race',10,12,'Modelo E','ESG_PUNIV','TESTE');
CREATE TABLE public.curriculum_preset_subjects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),preset_id text,grade_level text,name text,weekly_hours integer,conta_para_media_med boolean,is_active boolean);
INSERT INTO public.curriculum_preset_subjects(preset_id,grade_level,name,weekly_hours,conta_para_media_med,is_active)
 SELECT id,'10ª Classe','Matemática',4,true,true FROM public.curriculum_presets WHERE id LIKE 'test_offering_%';
CREATE TABLE public.school_subjects(escola_id uuid,preset_subject_id uuid,custom_name text,custom_weekly_hours integer,conta_para_media_med boolean,is_active boolean);
ALTER TABLE public.curso_curriculos ADD COLUMN id uuid DEFAULT gen_random_uuid() PRIMARY KEY, ADD COLUMN escola_id uuid,ADD COLUMN curso_id uuid,ADD COLUMN ano_letivo_id uuid,ADD COLUMN status text,ADD COLUMN version integer,ADD COLUMN created_by uuid;
CREATE TABLE public.disciplinas_catalogo(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,nome text,UNIQUE(escola_id,nome));
ALTER TABLE public.curso_matriz ADD COLUMN escola_id uuid,ADD COLUMN curso_id uuid,ADD COLUMN disciplina_id uuid,ADD COLUMN curso_curriculo_id uuid,ADD COLUMN preset_subject_id uuid,ADD COLUMN carga_horaria integer,ADD COLUMN carga_horaria_semanal integer,ADD COLUMN obrigatoria boolean,ADD COLUMN classificacao text,ADD COLUMN ordem integer,ADD COLUMN ativo boolean,ADD COLUMN periodos_ativos integer[],ADD COLUMN entra_no_horario boolean,ADD COLUMN avaliacao_mode text,ADD COLUMN status_completude text,ADD COLUMN conta_para_media_med boolean,ADD COLUMN grupo_opcao_turma text;
ALTER TABLE public.curso_matriz ADD UNIQUE(escola_id,curso_id,classe_id,disciplina_id,curso_curriculo_id);
CREATE TABLE public.curriculum_preset_calendar_contract(preset_id text PRIMARY KEY,education_subsystem text,education_level text);
INSERT INTO public.curriculum_preset_calendar_contract SELECT id,CASE WHEN id='test_offering_missing' THEN 'missing' ELSE 'geral' END,'secundario' FROM public.curriculum_presets WHERE id LIKE 'test_offering_%';
CREATE TABLE public.calendarios_oficiais_anos(ano_base integer PRIMARY KEY,data_inicio date,data_fim date,versao_documento text,estado text);
INSERT INTO public.calendarios_oficiais_anos VALUES(2026,'2026-09-01','2027-07-31','v1','PUBLICADO');
CREATE TABLE public.calendario_templates(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),ano_base integer,subsistema text,calendario_canonico_ano integer,data_inicio date,data_fim date,versao_documento text,is_oficial boolean,estado text);
INSERT INTO public.calendario_templates(ano_base,subsistema,calendario_canonico_ano,data_inicio,data_fim,versao_documento,is_oficial,estado) VALUES(2026,'geral',2026,'2026-09-01','2027-07-31','v1',true,'PUBLICADO');
CREATE TABLE public.school_education_offerings(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,education_subsystem text,education_level text,course_id uuid,curriculum_preset_id text,grades text[],calendar_profile_id uuid,classification_source text,classification_reason text,status text,updated_at timestamptz DEFAULT now());
CREATE FUNCTION public.safe_auth_uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT auth.uid() $$;
CREATE FUNCTION public.user_has_role_in_school(p_school uuid,p_roles text[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT EXISTS(SELECT 1 FROM public.escola_users WHERE escola_id=p_school AND user_id=auth.uid() AND papel=ANY(p_roles)) $$;
GRANT USAGE ON SCHEMA cc_security TO klasse_curriculum_writer;
GRANT SELECT ON public.escola_users,cc_security.enforced_schools TO klasse_curriculum_writer;
-- Reproduce the inspected homologation baseline: the canonical general gate
-- is SECURITY INVOKER and reads the actor's membership as authenticated.
-- These grants/policies exist hosted already; this is disposable fixture only.
GRANT SELECT ON public.escola_users TO authenticated;
GRANT USAGE ON SCHEMA cc_security TO authenticated;
ALTER TABLE public.escola_users ENABLE ROW LEVEL SECURITY;
CREATE POLICY escola_users_select_v3 ON public.escola_users FOR SELECT
 USING(user_id=(SELECT auth.uid()) OR (escola_id=public.current_tenant_escola_id()
 AND public.user_has_role_in_school(escola_id,ARRAY['admin','admin_escola','secretaria','staff_admin'])) OR public.check_super_admin_role());
CREATE POLICY curriculum_writer_read ON public.escola_users FOR SELECT TO klasse_curriculum_writer USING(true);
CREATE POLICY curriculum_writer_scope ON public.escola_users AS RESTRICTIVE FOR ALL TO klasse_curriculum_writer
 USING(escola_id=(SELECT public.current_tenant_escola_id()) AND user_id=(SELECT public.safe_auth_uid()) AND (SELECT public.klasse_auth_session_live()));
CREATE POLICY klasse_live_session_guard ON public.escola_users AS RESTRICTIVE FOR ALL TO authenticated,klasse_curriculum_writer
 USING((SELECT public.klasse_auth_session_live()));
GRANT SELECT ON public.curriculum_preset_subjects,public.school_subjects TO klasse_curriculum_writer;
GRANT UPDATE(id) ON public.cursos TO klasse_curriculum_writer;
CREATE POLICY curriculum_writer_lock ON public.cursos FOR UPDATE TO klasse_curriculum_writer USING(public.curriculo_self_service_allowed_v1(escola_id)) WITH CHECK(false);
CREATE POLICY curriculum_director_no_structure_insert ON public.cursos AS RESTRICTIVE FOR INSERT TO authenticated,klasse_curriculum_writer WITH CHECK(NOT public.curriculo_actor_is_director_v1(escola_id));
CREATE POLICY curriculum_director_no_structure_update ON public.cursos AS RESTRICTIVE FOR UPDATE TO authenticated,klasse_curriculum_writer USING(true) WITH CHECK(NOT public.curriculo_actor_is_director_v1(escola_id));
GRANT INSERT,SELECT ON public.cursos TO authenticated;
CREATE POLICY fixture_legacy_course ON public.cursos FOR ALL TO authenticated USING(escola_id=public.current_tenant_escola_id());
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['curso_curriculos','curso_matriz','disciplinas_catalogo','school_subjects'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('GRANT SELECT ON public.%I TO klasse_curriculum_writer',t);
  EXECUTE format('CREATE POLICY curriculum_writer_read ON public.%I FOR SELECT TO klasse_curriculum_writer USING(true)',t);
  EXECUTE format('CREATE POLICY curriculum_writer_scope ON public.%I AS RESTRICTIVE FOR ALL TO klasse_curriculum_writer USING(escola_id=public.current_tenant_escola_id() AND public.klasse_auth_session_live()) WITH CHECK(escola_id=public.current_tenant_escola_id() AND public.klasse_auth_session_live())',t);
 END LOOP;
 FOREACH t IN ARRAY ARRAY['curriculum_preset_calendar_contract','calendario_templates','calendarios_oficiais_anos','school_education_offerings'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
 END LOOP;
END $$;
GRANT INSERT ON public.curso_curriculos,public.curso_matriz,public.disciplinas_catalogo TO klasse_curriculum_writer;
GRANT UPDATE(status) ON public.curso_curriculos TO klasse_curriculum_writer;
CREATE POLICY curriculum_writer_version_insert ON public.curso_curriculos FOR INSERT TO klasse_curriculum_writer WITH CHECK(public.curriculo_self_service_allowed_v1(escola_id) AND status='draft' AND created_by=public.safe_auth_uid() AND EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=ano_letivo_id AND y.escola_id=curso_curriculos.escola_id AND y.ativo));
CREATE POLICY curriculum_writer_matrix_insert ON public.curso_matriz FOR INSERT TO klasse_curriculum_writer WITH CHECK(public.curriculo_self_service_allowed_v1(escola_id) AND EXISTS(SELECT 1 FROM public.curso_curriculos c WHERE c.id=curso_curriculo_id AND c.escola_id=curso_matriz.escola_id AND c.status='draft'));
CREATE POLICY curriculum_writer_catalogue_insert ON public.disciplinas_catalogo FOR INSERT TO klasse_curriculum_writer WITH CHECK(public.curriculo_self_service_allowed_v1(escola_id));
CREATE TRIGGER trg_guard_course_calendar_profile BEFORE INSERT OR UPDATE ON public.school_education_offerings FOR EACH ROW EXECUTE FUNCTION public.guard_course_calendar_profile();
CREATE TRIGGER trg_validate_education_offering_calendar_profile BEFORE INSERT OR UPDATE ON public.school_education_offerings FOR EACH ROW EXECUTE FUNCTION public.validate_education_offering_calendar_profile();
CREATE TRIGGER trg_validate_k12_offering_curriculum_preset BEFORE INSERT OR UPDATE ON public.school_education_offerings FOR EACH ROW EXECUTE FUNCTION public.validate_k12_offering_curriculum_preset();
-- Keep legacy calls callable, but no direct grants to private functions.
REVOKE EXECUTE ON FUNCTION public.lock_curriculo_install(uuid,text,uuid) FROM PUBLIC, anon, authenticated, service_role, klasse_curriculum_writer;
-- The existing self-service gate explicitly excludes enforced polos.
UPDATE cc_security.enforced_schools SET enabled=false;
