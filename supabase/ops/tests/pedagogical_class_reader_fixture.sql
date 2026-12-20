CREATE ROLE authenticated NOLOGIN;
CREATE SCHEMA auth;
CREATE SCHEMA cc_security;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.actor',true),'')::uuid $$;
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.school',true),'')::uuid $$;
CREATE FUNCTION public.klasse_auth_session_live() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(current_setting('test.live',true),'true')='true' $$;
CREATE FUNCTION public.klasse_password_rotation_status() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('required',coalesce(current_setting('test.rotation',true),'false')='true','session_stale',false) $$;
CREATE FUNCTION public.check_super_admin_role() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE TABLE public.escola_users(escola_id uuid,user_id uuid,papel text);
CREATE TABLE public.escola_polos(escola_id uuid,id uuid,ativo boolean);
CREATE TABLE public.escola_turma_polos(escola_id uuid,turma_id uuid,ano_letivo integer,polo_id uuid);
CREATE TABLE public.escola_user_polos(escola_id uuid,user_id uuid,polo_id uuid);
CREATE TABLE cc_security.enforced_schools(escola_id uuid,enabled boolean);
CREATE TABLE public.turmas(id uuid,escola_id uuid,ano_letivo integer);
CREATE TABLE public.profiles(user_id uuid,nome text,email text);
CREATE TABLE public.professores(id uuid,escola_id uuid,profile_id uuid);
CREATE TABLE public.disciplinas_catalogo(id uuid,nome text);
CREATE TABLE public.curso_matriz(id uuid,escola_id uuid,disciplina_id uuid,carga_horaria_semanal integer);
CREATE TABLE public.turma_disciplinas(id uuid,escola_id uuid,turma_id uuid,curso_matriz_id uuid,professor_id uuid,periodos_ativos integer[],carga_horaria_semanal integer);
CREATE FUNCTION public.user_has_role_in_school(p_escola_id uuid,p_roles text[]) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id AND eu.user_id=auth.uid() AND eu.papel=ANY(p_roles)) $$;
-- Reduced authority double. The reader's own live/rotation/scope checks are real;
-- full identity lifecycle and signed JWT verification are outside this fixture.
CREATE FUNCTION public.klasse_institutional_membership_authority(p_school uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT CASE WHEN coalesce(current_setting('test.gate',true),'true')='true' THEN jsonb_build_object(
 'user_id',CASE WHEN coalesce(current_setting('test.forged',true),'false')='true' THEN 'forged' ELSE eu.user_id::text END,
 'school_id',eu.escola_id,'membership_role',eu.papel,
 'capabilities',CASE WHEN coalesce(current_setting('test.cap',true),'true')='true' THEN '["classes.read","teachers.read"]'::jsonb ELSE '[]'::jsonb END)
 ELSE NULL END FROM public.escola_users eu WHERE eu.escola_id=p_school AND eu.user_id=auth.uid()
$$;
GRANT USAGE ON SCHEMA auth,cc_security TO authenticated;
GRANT SELECT ON ALL TABLES IN SCHEMA public,cc_security TO authenticated;
INSERT INTO public.escola_users VALUES
 ('00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','diretor_pedagogico'),
 ('00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002','admin');
INSERT INTO public.turmas VALUES
 ('20000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001',2026),
 ('20000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001',2027);
INSERT INTO public.escola_polos VALUES ('00000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001',true);
INSERT INTO public.escola_turma_polos VALUES ('00000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',2026,'30000000-0000-4000-8000-000000000001');
INSERT INTO public.escola_user_polos VALUES ('00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001');
INSERT INTO cc_security.enforced_schools VALUES ('00000000-0000-4000-8000-000000000001',true);
INSERT INTO public.profiles VALUES ('10000000-0000-4000-8000-000000000003','Docente','private@example.invalid');
INSERT INTO public.professores VALUES ('40000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000003');
INSERT INTO public.disciplinas_catalogo VALUES ('50000000-0000-4000-8000-000000000001','Matemática');
INSERT INTO public.curso_matriz VALUES ('60000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000001',4);
INSERT INTO public.turma_disciplinas VALUES ('70000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001',ARRAY[1,2,3],0);
