-- Disposable PG17 fixture, synthetic principals only. No production credentials.
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA auth; CREATE SCHEMA klasse_presence_private;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid REFERENCES auth.users,created_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid',true),'')::uuid $$;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('session_id',nullif(current_setting('test.sid',true),'')) $$;
CREATE FUNCTION public.klasse_auth_session_live() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT EXISTS(SELECT 1 FROM auth.sessions WHERE id=nullif(current_setting('test.sid',true),'')::uuid AND user_id=auth.uid()) $$;
CREATE FUNCTION public.klasse_password_rotation_status() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('required',coalesce(nullif(current_setting('test.rotation',true),''),'false')::boolean,'session_stale',false) $$;
CREATE TABLE public.escolas(id uuid PRIMARY KEY,tenant_type text DEFAULT 'k12',status text DEFAULT 'ativa');
CREATE TABLE public.profiles(user_id uuid PRIMARY KEY REFERENCES auth.users,deleted_at timestamptz,role text DEFAULT 'professor');
CREATE TABLE public.escola_users(id uuid PRIMARY KEY,escola_id uuid REFERENCES public.escolas,user_id uuid REFERENCES auth.users,tenant_type text DEFAULT 'k12',UNIQUE(escola_id,user_id));
CREATE TABLE klasse_presence_private.school_staff_suspensions(school_id uuid,user_id uuid,PRIMARY KEY(school_id,user_id));
CREATE TABLE public.professores(id uuid PRIMARY KEY,escola_id uuid,profile_id uuid);
CREATE TABLE public.anos_letivos(id uuid PRIMARY KEY,escola_id uuid,ativo boolean,arquivado_em timestamptz);
CREATE TABLE public.turmas(id uuid PRIMARY KEY,escola_id uuid,diretor_turma_id uuid,ano_letivo_id uuid,curso_id uuid,classe_id uuid,session_id uuid,nome text DEFAULT '10.ª A');
CREATE TABLE public.curso_curriculos(id uuid PRIMARY KEY,escola_id uuid,status text,ano_letivo_id uuid);
CREATE TABLE public.curso_matriz(id uuid PRIMARY KEY,escola_id uuid,curso_curriculo_id uuid,ativo boolean,curso_id uuid,classe_id uuid,disciplina_id uuid);
CREATE TABLE public.turma_disciplinas(id uuid PRIMARY KEY,escola_id uuid,turma_id uuid,professor_id uuid,curso_matriz_id uuid);
GRANT USAGE ON SCHEMA public,auth TO authenticated;
INSERT INTO auth.users VALUES ('00000000-0000-4000-8000-000000000001'),('00000000-0000-4000-8000-000000000002');
INSERT INTO auth.sessions VALUES ('00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000001'),('00000000-0000-4000-8000-000000000020','00000000-0000-4000-8000-000000000002');
INSERT INTO public.profiles(user_id) SELECT id FROM auth.users;
INSERT INTO public.escolas(id) VALUES ('00000000-0000-4000-8000-000000000100'),('00000000-0000-4000-8000-000000000200');
INSERT INTO public.escola_users VALUES
 ('00000000-0000-4000-8000-000000000101','00000000-0000-4000-8000-000000000100','00000000-0000-4000-8000-000000000001','k12'),
 ('00000000-0000-4000-8000-000000000102','00000000-0000-4000-8000-000000000100','00000000-0000-4000-8000-000000000002','k12'),
 ('00000000-0000-4000-8000-000000000202','00000000-0000-4000-8000-000000000200','00000000-0000-4000-8000-000000000002','k12');
ALTER TABLE public.escola_users ADD COLUMN papel text NOT NULL DEFAULT 'professor';
ALTER TABLE public.profiles ADD COLUMN escola_id uuid, ADD COLUMN current_escola_id uuid;
CREATE FUNCTION public.safe_auth_uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT auth.uid() $$;
CREATE FUNCTION public.check_super_admin_role() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public.has_access_to_escola_fast(p_escola_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id AND eu.user_id=auth.uid())
 OR EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=auth.uid() AND (p.escola_id=p_escola_id OR p.current_escola_id=p_escola_id));
$$;
ALTER TABLE public.escolas ADD COLUMN nome text NOT NULL DEFAULT 'Escola de teste';
ALTER TABLE public.profiles ADD COLUMN nome text NOT NULL DEFAULT 'Funcionário de teste';

-- Existing audit contract, reduced fixture; no new production audit table.
CREATE TABLE IF NOT EXISTS public.audit_logs(entity text,entity_id text,portal text,action text,acao text,created_at timestamptz DEFAULT now(),before jsonb,after jsonb);

ALTER TABLE public.profiles ADD COLUMN email text, ADD COLUMN email_real text, ADD COLUMN telefone text;
ALTER TABLE auth.users ADD COLUMN deleted_at timestamptz, ADD COLUMN banned_until timestamptz;
ALTER TABLE auth.sessions ADD COLUMN not_after timestamptz;

GRANT SELECT ON public.profiles TO authenticated;
GRANT UPDATE(nome,telefone) ON public.profiles TO authenticated;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION public.fixture_global_profile_actor() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=auth.uid() AND p.role IN ('super_admin','global_admin') AND p.deleted_at IS NULL)
$$;
CREATE POLICY fixture_profile_read ON public.profiles FOR SELECT TO authenticated USING(user_id=auth.uid() OR public.fixture_global_profile_actor());
CREATE POLICY fixture_profile_update ON public.profiles FOR UPDATE TO authenticated USING(public.fixture_global_profile_actor()) WITH CHECK(public.fixture_global_profile_actor());

ALTER TABLE public.profiles ADD COLUMN email_auth text,ADD COLUMN numero_processo_login text;
ALTER TABLE auth.users ADD COLUMN email text UNIQUE;

ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS escola_id uuid, ADD COLUMN IF NOT EXISTS actor_id uuid, ADD COLUMN IF NOT EXISTS user_id uuid, ADD COLUMN IF NOT EXISTS actor_role text, ADD COLUMN IF NOT EXISTS tabela text, ADD COLUMN IF NOT EXISTS registro_id text, ADD COLUMN IF NOT EXISTS details jsonb, ADD COLUMN IF NOT EXISTS meta jsonb;
