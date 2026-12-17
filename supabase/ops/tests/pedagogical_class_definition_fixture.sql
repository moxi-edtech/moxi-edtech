-- Extend disposable fixture only; do not use in hosted projects.
ALTER TABLE public.classes ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE public.classes ADD UNIQUE(escola_id,curso_id,nome);
ALTER TABLE public.turmas ADD COLUMN classe_id uuid REFERENCES public.classes(id);
CREATE TABLE public.curriculum_presets(id text PRIMARY KEY,class_min integer,class_max integer);
INSERT INTO public.curriculum_presets VALUES ('fixture',10,13);
UPDATE public.cursos SET curriculum_key='fixture';
UPDATE public.classes SET nome='10ª Classe',turno='M' WHERE id='40000000-0000-4000-8000-000000000001';
UPDATE public.classes SET nome='11ª Classe',numero=11,ordem=11,turno='M' WHERE id='40000000-0000-4000-8000-000000000003';
UPDATE public.classes SET nome='12ª Classe',numero=12,ordem=12,turno='M' WHERE id='40000000-0000-4000-8000-000000000004';
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['curso_curriculos','curso_matriz','candidaturas','disciplina_equivalencia_decisoes','financeiro_tabelas','historico_transitado_anos','tabelas_mensalidade'] LOOP
  EXECUTE format('CREATE TABLE public.%I(classe_id uuid REFERENCES public.classes(id))',t);
 END LOOP;
END $$;
CREATE FUNCTION public.curriculo_actor_is_director_v1(p_school uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_school AND eu.user_id=auth.uid() AND eu.papel IN ('diretor','diretor_pedagogico')) $$;
CREATE POLICY curriculum_director_no_structure_insert ON public.classes AS RESTRICTIVE FOR INSERT TO authenticated,klasse_curriculum_writer WITH CHECK(NOT public.curriculo_actor_is_director_v1(escola_id));
CREATE POLICY curriculum_director_no_structure_update ON public.classes AS RESTRICTIVE FOR UPDATE TO authenticated,klasse_curriculum_writer USING(true) WITH CHECK(NOT public.curriculo_actor_is_director_v1(escola_id));
CREATE POLICY curriculum_director_no_structure_delete ON public.classes AS RESTRICTIVE FOR DELETE TO authenticated,klasse_curriculum_writer USING(NOT public.curriculo_actor_is_director_v1(escola_id));
CREATE POLICY classes_unificado_v3 ON public.classes FOR ALL TO authenticated USING(escola_id=public.current_tenant_escola_id());
CREATE POLICY klasse_live_session_guard ON public.classes AS RESTRICTIVE FOR ALL TO authenticated,klasse_curriculum_writer USING(public.klasse_auth_session_live()) WITH CHECK(public.klasse_auth_session_live());
GRANT SELECT,INSERT,UPDATE,DELETE ON public.classes TO authenticated;
GRANT SELECT ON public.curriculum_presets TO klasse_curriculum_writer;
GRANT USAGE ON SCHEMA klasse_private TO klasse_curriculum_writer;
-- Audit sink fixture, not a claim of testing the deployed audit RPC implementation.
CREATE FUNCTION public.create_audit_event(p_school uuid,p_action text,p_entity text,p_id text,p_before jsonb,p_after jsonb,p_portal text,p_details jsonb) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$ INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details) VALUES(p_school,auth.uid(),p_action,p_entity,p_id,p_portal,p_details) $$;
INSERT INTO auth.sessions VALUES ('11000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001');
