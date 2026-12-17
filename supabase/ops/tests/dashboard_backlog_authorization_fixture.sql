-- Disposable PG17 role-level fixture. Deliberately NOT a JWT or real grade writer test.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth;
CREATE SCHEMA klasse_presence_private;
CREATE SCHEMA cc_security;
CREATE TYPE public.user_role AS ENUM('professor','diretor_pedagogico','secretaria','admin','financeiro','aluno');
CREATE TABLE public.escolas(id uuid PRIMARY KEY,tenant_type text,status text);
CREATE TABLE public.escola_users(escola_id uuid,user_id uuid,papel text,tenant_type text);
CREATE TABLE public.profiles(user_id uuid PRIMARY KEY,escola_id uuid,role public.user_role,deleted_at timestamptz);
CREATE TABLE klasse_presence_private.school_staff_suspensions(school_id uuid,user_id uuid);
CREATE TABLE public.professores(id uuid PRIMARY KEY,escola_id uuid,profile_id uuid);
CREATE TABLE public.anos_letivos(id uuid PRIMARY KEY,escola_id uuid,ano int,ativo boolean);
CREATE TABLE public.turmas(id uuid PRIMARY KEY,escola_id uuid,session_id uuid,ano_letivo_id uuid,ano_letivo int);
CREATE TABLE public.curso_matriz(id uuid PRIMARY KEY,escola_id uuid,disciplina_id uuid);
CREATE TABLE public.turma_disciplinas(id uuid PRIMARY KEY,escola_id uuid,turma_id uuid,professor_id uuid,curso_matriz_id uuid);
CREATE TABLE public.turma_disciplinas_professores(escola_id uuid,turma_id uuid,disciplina_id uuid,professor_id uuid);
CREATE TABLE public.idempotency_keys(escola_id uuid,scope text,key text,result jsonb,PRIMARY KEY(escola_id,scope,key));
ALTER TABLE public.idempotency_keys ENABLE ROW LEVEL SECURITY;
GRANT SELECT,INSERT,UPDATE ON public.idempotency_keys TO authenticated;
CREATE POLICY fixture_tenant ON public.idempotency_keys TO authenticated USING(true) WITH CHECK(true);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.actor',true),'')::uuid $$;
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.school',true),'')::uuid $$;
CREATE FUNCTION public.klasse_auth_session_live() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT current_setting('test.live',true)='yes' $$;
CREATE FUNCTION public.klasse_password_rotation_status() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT '{"required":false,"session_stale":false}'::jsonb $$;
CREATE FUNCTION public.klasse_institutional_membership_authority(p_school uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('user_id',auth.uid(),'membership_role','diretor_pedagogico','capabilities',jsonb_build_array('teachers.read')) $$;
CREATE FUNCTION cc_security.allowed_turma(uuid,uuid,int) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT $2='80000000-0000-4000-8000-000000000001'::uuid $$;
CREATE FUNCTION public.can_write_historical_grade(uuid,uuid,uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public.get_users_by_role(p_escola_id uuid,p_roles public.user_role[])
RETURNS TABLE(user_id uuid,role public.user_role) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
  SELECT p.user_id, p.role
  FROM public.profiles p
  WHERE p.escola_id = p_escola_id
    AND p.role = ANY(p_roles)
    AND p.deleted_at IS NULL;
$$;
CREATE TABLE public.fixture_grade_writes(id bigint GENERATED ALWAYS AS IDENTITY,actor uuid);
CREATE FUNCTION public.lancar_notas_batch(p_escola_id uuid,p_turma_id uuid,p_disciplina_id uuid,p_turma_disciplina_id uuid,p_trimestre int,p_tipo_avaliacao text,p_notas jsonb,p_is_isento boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
 INSERT INTO public.fixture_grade_writes(actor) VALUES(auth.uid());
 IF current_setting('test.fail',true)='yes' THEN RAISE EXCEPTION 'FIXTURE_WRITER_FAILED'; END IF;
 RETURN jsonb_build_object('ok',true,'versions',jsonb_build_object('fixture',1));
END $$;
INSERT INTO public.escolas VALUES('00000000-0000-4000-8000-000000000001','k12','ativa'),('00000000-0000-4000-8000-000000000002','k12','ativa');
INSERT INTO public.profiles(user_id,escola_id,role) VALUES
('10000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','diretor_pedagogico'),
('10000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001','professor'),
('10000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000001','professor'),
('10000000-0000-4000-8000-000000000004','00000000-0000-4000-8000-000000000001','financeiro'),
('10000000-0000-4000-8000-000000000005','00000000-0000-4000-8000-000000000002','professor'),
('10000000-0000-4000-8000-000000000006','00000000-0000-4000-8000-000000000001','aluno'),
('10000000-0000-4000-8000-000000000007','00000000-0000-4000-8000-000000000001','secretaria');
INSERT INTO public.escola_users SELECT escola_id,user_id,role::text,'k12' FROM public.profiles;
INSERT INTO public.professores VALUES
('30000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002'),
('30000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000003');
INSERT INTO public.anos_letivos VALUES('20000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001',2026,true);
INSERT INTO public.turmas VALUES
('80000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',2026),
('80000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',2026);
INSERT INTO public.curso_matriz VALUES('40000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000001');
INSERT INTO public.turma_disciplinas VALUES
('60000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001'),
('60000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000002','40000000-0000-4000-8000-000000000001');
