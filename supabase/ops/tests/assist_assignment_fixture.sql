\set ON_ERROR_STOP on
DO $$ BEGIN IF current_database()<>'assist_assignment_fixture' OR current_user<>'postgres'
 OR EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p'))
 THEN RAISE EXCEPTION 'Not an empty disposable assignment fixture'; END IF; END $$;
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role;
CREATE SCHEMA auth;
CREATE SCHEMA klasse_private;
CREATE SCHEMA klasse_identity;
CREATE SCHEMA klasse_presence_private;
CREATE SCHEMA cc_security;
GRANT USAGE ON SCHEMA auth,klasse_private TO authenticated;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('assist.school',true),'')::uuid $$;
CREATE FUNCTION public.klasse_auth_session_live() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT auth.uid() IS NOT NULL AND current_setting('assist.live',true)='true' $$;
CREATE FUNCTION public.klasse_password_rotation_status() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('required',false,'session_stale',false) $$;
CREATE FUNCTION public.klasse_institutional_membership_authority(uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT '{}'::jsonb $$;
CREATE TYPE public.user_role AS ENUM ('professor','secretaria','secretaria_financeiro','admin_secretaria','admin_financeiro','admin','admin_escola','staff_admin','diretor','diretor_pedagogico','financeiro','aluno');
CREATE TYPE public.evento_tipo AS ENUM ('sistema.funcionalidade');
CREATE TYPE public.notificacao_prioridade AS ENUM ('info','aviso','urgente');
CREATE TABLE auth.users(id uuid PRIMARY KEY,deleted_at timestamptz,banned_until timestamptz);
CREATE TABLE public.escolas(id uuid PRIMARY KEY,tenant_type text,status text);
CREATE TABLE public.escola_users(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,user_id uuid,tenant_type text,papel text);
CREATE TABLE public.profiles(user_id uuid PRIMARY KEY,role public.user_role,escola_id uuid,deleted_at timestamptz);
CREATE TABLE klasse_identity.membership_state(membership_id uuid PRIMARY KEY,state text,legacy_blocked boolean);
CREATE TABLE klasse_presence_private.school_staff_suspensions(school_id uuid,user_id uuid);
CREATE TABLE public.anos_letivos(id uuid PRIMARY KEY,escola_id uuid,ano integer,ativo boolean);
CREATE TABLE public.professores(id uuid PRIMARY KEY,profile_id uuid,escola_id uuid);
CREATE TABLE public.turma_disciplinas(escola_id uuid,professor_id uuid,turma_id uuid);
CREATE TABLE public.turmas(id uuid PRIMARY KEY,escola_id uuid,session_id uuid,ano_letivo integer);
CREATE FUNCTION cc_security.allowed_turma(uuid,uuid,integer) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public.user_has_role_in_school(uuid,text[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=$1 AND eu.user_id=auth.uid() AND eu.papel=ANY($2))
$$;
CREATE FUNCTION klasse_identity.legacy_allowed(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT NOT EXISTS(SELECT 1 FROM public.escola_users eu JOIN klasse_identity.membership_state st ON st.membership_id=eu.id
 WHERE eu.escola_id=$1 AND eu.user_id=auth.uid() AND (st.state<>'active' OR st.legacy_blocked))
$$;
CREATE FUNCTION klasse_private.pedagogical_domain_restricted(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=$1 AND eu.user_id=auth.uid() AND eu.papel='diretor_pedagogico')
$$;
-- Stub only the diagnostic source (real hosted core tested separately).
CREATE TABLE public.assist_fixture_findings(escola_id uuid,ano_letivo integer,code text);
CREATE FUNCTION public.get_school_operational_readiness(uuid,integer) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('ok',true,'ano_letivo',$2,'blockers',coalesce(jsonb_agg(jsonb_build_object('code',f.code)),'[]'::jsonb))
 FROM public.assist_fixture_findings f WHERE f.escola_id=$1 AND f.ano_letivo=$2
$$;
CREATE FUNCTION klasse_private.school_tuition_readiness_rows(uuid,integer) RETURNS integer LANGUAGE sql STABLE AS $$ SELECT 0 $$;
CREATE TABLE public.eventos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid NOT NULL,tipo public.evento_tipo NOT NULL,payload jsonb NOT NULL,
 actor_id uuid,actor_role text,entidade_tipo text,created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.notificacoes(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid NOT NULL,evento_id uuid REFERENCES public.eventos(id),
 destinatario_id uuid NOT NULL,titulo text NOT NULL,corpo text,prioridade public.notificacao_prioridade NOT NULL DEFAULT 'info',action_label text,action_url text,
 gatilho text,tipo text,modal_id text,agrupamento_chave text,lida boolean NOT NULL DEFAULT false,lida_em timestamptz,arquivada boolean NOT NULL DEFAULT false,
 arquivada_em timestamptz,created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(evento_id,destinatario_id));
ALTER TABLE public.eventos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notificacoes ENABLE ROW LEVEL SECURITY;
GRANT SELECT,INSERT,UPDATE,TRUNCATE ON public.eventos,public.notificacoes TO authenticated,anon;
CREATE POLICY legacy_event_insert ON public.eventos FOR INSERT TO authenticated WITH CHECK(escola_id=public.current_tenant_escola_id());
CREATE POLICY event_read ON public.eventos FOR SELECT TO authenticated USING(escola_id=public.current_tenant_escola_id());
CREATE POLICY own_notification_read ON public.notificacoes FOR SELECT TO authenticated USING(destinatario_id=auth.uid());
CREATE POLICY own_notification_update ON public.notificacoes FOR UPDATE TO authenticated USING(destinatario_id=auth.uid()) WITH CHECK(destinatario_id=auth.uid());
\ir assist_assignment_recipient_source.sql
\ir ../../migrations/20280208000100_assist_assignment_event.sql
\ir ../../migrations/20280208000200_assist_assignment_atomic.sql
INSERT INTO public.escolas VALUES
('20000000-0000-4000-8000-000000000001','k12','ativa'),('20000000-0000-4000-8000-000000000002','k12','ativa');
INSERT INTO public.anos_letivos VALUES
('30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',2026,true),
('30000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000002',2026,true);
INSERT INTO auth.users(id) SELECT ('10000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid FROM generate_series(1,7) i;
INSERT INTO public.escola_users(escola_id,user_id,tenant_type,papel)
SELECT CASE WHEN i=5 THEN '20000000-0000-4000-8000-000000000002' ELSE '20000000-0000-4000-8000-000000000001' END::uuid,
 ('10000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,'k12',
 CASE i WHEN 1 THEN 'admin_escola' WHEN 6 THEN 'professor' WHEN 7 THEN 'aluno' ELSE 'admin_financeiro' END
FROM generate_series(1,7)i;
INSERT INTO public.profiles(user_id,role,escola_id) SELECT user_id,papel::public.user_role,escola_id FROM public.escola_users;
INSERT INTO klasse_identity.membership_state SELECT id,'suspended',true FROM public.escola_users WHERE user_id='10000000-0000-4000-8000-000000000003';
INSERT INTO klasse_presence_private.school_staff_suspensions VALUES('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000004');
INSERT INTO public.assist_fixture_findings VALUES('20000000-0000-4000-8000-000000000001',2026,'FINANCE_PRICING_MISSING'),
('20000000-0000-4000-8000-000000000001',2026,'FINANCE_IBAN_MISSING');
