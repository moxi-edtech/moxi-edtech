-- Disposable reduced schema. Real readers, raw fences and activation are installed
-- by the runner. Session and polo doubles do not certify GoTrue or hosted policy coverage.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth;
CREATE SCHEMA klasse_private;
CREATE SCHEMA cc_security;
CREATE SCHEMA storage;
GRANT USAGE ON SCHEMA auth,klasse_private,cc_security,storage TO authenticated;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('test.actor',true),'')::uuid$$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$SELECT current_setting('role',true)$$;
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('test.school',true),'')::uuid$$;
CREATE FUNCTION public.klasse_auth_session_live() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT coalesce(current_setting('test.live',true),'true')='true'$$;
CREATE FUNCTION public.check_super_admin_role() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT false$$;
CREATE FUNCTION public.normalize_search_text(VARIADIC text[]) RETURNS text LANGUAGE sql IMMUTABLE AS $$SELECT lower(array_to_string($1,' '))$$;
CREATE FUNCTION cc_security.allowed_turma(uuid,uuid,integer) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT $1=public.current_tenant_escola_id() AND $2='20000000-0000-4000-8000-000000000001'::uuid$$;
CREATE FUNCTION cc_security.allowed_aluno(uuid,uuid) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT $1=public.current_tenant_escola_id()$$;
CREATE FUNCTION cc_security.is_enforced(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT true$$;
CREATE TABLE public.escolas(id uuid PRIMARY KEY,tenant_type text);
CREATE TABLE public.profiles(user_id uuid PRIMARY KEY,escola_id uuid,role text,deleted_at timestamptz,email text);
CREATE TABLE public.escola_users(id uuid DEFAULT gen_random_uuid(),escola_id uuid,user_id uuid,papel text,tenant_type text DEFAULT 'k12');
CREATE FUNCTION klasse_private.institutional_membership_authority(p_school uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT jsonb_build_object('user_id',u.user_id,'school_id',u.escola_id,'membership_role',u.papel,
 'capabilities',CASE WHEN coalesce(current_setting('test.cap',true),'true')='true' THEN '["students.read","teachers.read"]'::jsonb ELSE '[]'::jsonb END)
 FROM public.escola_users u WHERE u.user_id=auth.uid() AND u.escola_id=p_school AND public.klasse_auth_session_live()
$$;
CREATE TABLE public.anos_letivos(id uuid,escola_id uuid,ano integer,ativo boolean,arquivado_em timestamptz);
CREATE TABLE public.turmas(id uuid,escola_id uuid,session_id uuid,ano_letivo_id uuid,ano_letivo integer,nome text,turma_codigo text,classe_id uuid,turno text);
CREATE TABLE public.alunos(id uuid,escola_id uuid,nome text,nome_completo text,numero_processo text,status text,created_at timestamptz,deleted_at timestamptz,numero_bi text,responsavel_financeiro_nif text);
CREATE TABLE public.matriculas(id uuid,escola_id uuid,aluno_id uuid,turma_id uuid,session_id uuid,ano_letivo integer,status text,created_at timestamptz);
CREATE TABLE public.teachers(id uuid,escola_id uuid,profile_id uuid,nome_completo text,habilitacoes text,area_formacao text,turnos_disponiveis text[],carga_horaria_maxima integer,carga_lectiva_limite_minutos integer,carga_contratual_minutos integer,numero_bi text,telefone_principal text);
CREATE TABLE public.professores(id uuid,escola_id uuid,profile_id uuid);
CREATE TABLE public.turma_disciplinas(escola_id uuid,turma_id uuid,professor_id uuid);
CREATE TABLE public.pautas_lote_jobs(id uuid PRIMARY KEY,escola_id uuid,ano_letivo_id uuid);
CREATE TABLE public.pautas_lote_itens(id uuid,job_id uuid);
CREATE TABLE storage.buckets(id text,public boolean);
CREATE TABLE storage.objects(id uuid,bucket_id text,name text);
CREATE FUNCTION klasse_private.pedagogical_academic_job_read(uuid,uuid) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT false$$;
CREATE FUNCTION public.klasse_pedagogical_grade_read_v1(uuid,text,jsonb) RETURNS jsonb LANGUAGE sql STABLE AS $$SELECT '{}'::jsonb$$;
CREATE FUNCTION public.klasse_pedagogical_teacher_turns_v1(uuid,uuid,uuid[]) RETURNS jsonb LANGUAGE sql STABLE AS $$SELECT '{}'::jsonb$$;
DO $$DECLARE rel text;BEGIN
 FOREACH rel IN ARRAY ARRAY['public.profiles','public.alunos','public.matriculas','public.teachers','public.pautas_lote_jobs','public.pautas_lote_itens','storage.objects'] LOOP
  EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY',rel);
  EXECUTE format('CREATE POLICY fixture_legacy_read ON %s FOR SELECT TO authenticated USING(true)',rel);
 END LOOP;
END$$;
GRANT SELECT ON ALL TABLES IN SCHEMA public,storage TO authenticated;
INSERT INTO public.escolas VALUES('00000000-0000-4000-8000-000000000001','k12'),('00000000-0000-4000-8000-000000000002','k12');
INSERT INTO public.escola_users(escola_id,user_id,papel) VALUES
 ('00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','diretor_pedagogico'),
 ('00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002','admin_financeiro');
INSERT INTO public.profiles VALUES
 ('10000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','diretor_pedagogico',NULL,'dp@example.invalid'),
 ('10000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001','admin_financeiro',NULL,'admin@example.invalid');
INSERT INTO public.anos_letivos VALUES('30000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001',2026,true,NULL);
INSERT INTO public.turmas SELECT ('20000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'00000000-0000-4000-8000-000000000001',id,id,2026,'Turma','T',NULL,'manha' FROM public.anos_letivos CROSS JOIN generate_series(1,2)n;
INSERT INTO public.alunos SELECT ('40000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'00000000-0000-4000-8000-000000000001','Aluno '||n,'Aluno '||n,n::text,'ativo',now()-make_interval(days=>n),NULL,'BI privado','NIF privado' FROM generate_series(1,3)n;
INSERT INTO public.matriculas SELECT a.id,a.escola_id,a.id,('20000000-0000-4000-8000-'||lpad((CASE WHEN right(a.id::text,1)='3' THEN 2 ELSE 1 END)::text,12,'0'))::uuid,y.id,2026,'ativo',now() FROM public.alunos a CROSS JOIN public.anos_letivos y;
INSERT INTO public.teachers SELECT ('50000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'00000000-0000-4000-8000-000000000001',('60000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'Docente '||n,'Licenciatura','Matemática',ARRAY['manha'],20,900,2400,'BI privado','Contacto privado' FROM generate_series(1,3)n;
INSERT INTO public.profiles SELECT profile_id,escola_id,'professor',NULL,'private@example.invalid' FROM public.teachers;
INSERT INTO public.escola_users(escola_id,user_id,papel) SELECT escola_id,profile_id,'professor' FROM public.teachers;
INSERT INTO public.professores SELECT id,escola_id,profile_id FROM public.teachers;
INSERT INTO public.turma_disciplinas SELECT escola_id,('20000000-0000-4000-8000-'||lpad((CASE WHEN right(id::text,1)='1' THEN 2 ELSE 1 END)::text,12,'0'))::uuid,id FROM public.teachers;
