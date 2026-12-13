-- Disposable PG17 fixture. Existing authority resolver and restricted reader RLS are exercised; sessions simulated.
CREATE ROLE klasse_curriculum_writer NOLOGIN NOBYPASSRLS;
GRANT klasse_curriculum_writer TO CURRENT_USER;
CREATE FUNCTION public.klasse_institutional_membership_authority(p_school uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $a$ SELECT klasse_private.institutional_membership_authority(p_school) $a$;
REVOKE ALL ON FUNCTION public.klasse_institutional_membership_authority(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.klasse_institutional_membership_authority(uuid) TO klasse_curriculum_writer,authenticated;
GRANT USAGE ON SCHEMA auth TO klasse_curriculum_writer;
ALTER TABLE public.cursos ADD COLUMN nome text, ADD COLUMN descricao text, ADD COLUMN nivel text,ADD COLUMN codigo text,ADD COLUMN course_code text,ADD COLUMN curriculum_key text,ADD COLUMN tipo text,ADD COLUMN private_marker text DEFAULT 'PRIVATE';
ALTER TABLE public.classes ADD COLUMN nome text,ADD COLUMN numero integer,ADD COLUMN descricao text,ADD COLUMN ordem integer,ADD COLUMN nivel text,ADD COLUMN turno text,ADD COLUMN carga_horaria_semanal integer,ADD COLUMN min_disciplinas_core integer,ADD COLUMN private_marker text DEFAULT 'PRIVATE';
UPDATE public.cursos SET nome='Curso '||right(id::text,1);
UPDATE public.classes SET nome='10ª',numero=10,ordem=10;
INSERT INTO public.classes(id,escola_id,curso_id,ano_letivo_id,nome) VALUES
 ('40000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','11ª'),
 ('40000000-0000-4000-8000-000000000004','00000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000002','12ª');
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['classes','cursos','anos_letivos'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('GRANT SELECT ON public.%I TO klasse_curriculum_writer',t);
  EXECUTE format('CREATE POLICY curriculum_writer_read ON public.%I FOR SELECT TO klasse_curriculum_writer USING(true)',t);
  EXECUTE format('CREATE POLICY curriculum_writer_scope ON public.%I AS RESTRICTIVE FOR ALL TO klasse_curriculum_writer USING(escola_id=public.current_tenant_escola_id() AND public.klasse_auth_session_live()) WITH CHECK(escola_id=public.current_tenant_escola_id() AND public.klasse_auth_session_live())',t);
 END LOOP;
END $$;
