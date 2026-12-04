-- Run ONLY against a disposable empty PostgreSQL 17 database.
\set ON_ERROR_STOP on
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
GRANT USAGE ON SCHEMA auth TO authenticated,anon;
CREATE TABLE public.profiles(user_id uuid PRIMARY KEY,nome text,email text,role text,deleted_at timestamptz);
GRANT SELECT ON public.profiles TO authenticated;
INSERT INTO public.profiles VALUES
 ('00000000-0000-0000-0000-000000000001','Admin','admin@test.invalid','super_admin',NULL),
 ('00000000-0000-0000-0000-000000000002','Membro','member@test.invalid','admin',NULL),
 ('00000000-0000-0000-0000-000000000003','Revogado','revoked@test.invalid','super_admin',now());
CREATE TABLE public.crm_leads(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),afiliado_codigo text NOT NULL,nome_escola text NOT NULL,etapa text DEFAULT 'prospeccao',proxima_acao text,proxima_acao_data timestamptz);
ALTER TABLE public.crm_leads ENABLE ROW LEVEL SECURITY;
GRANT SELECT,INSERT,UPDATE ON public.crm_leads TO authenticated,anon;
CREATE POLICY crm_leads_select_policy ON public.crm_leads FOR SELECT USING(true);
INSERT INTO public.crm_leads(afiliado_codigo,nome_escola) VALUES('LEGACY','Histórico');
CREATE TABLE public.influencer_portal_sessions(id uuid);
INSERT INTO public.influencer_portal_sessions VALUES(gen_random_uuid());
CREATE TABLE public.audit_logs(user_id uuid,acao text,entity text,entity_id text,details jsonb);
\ir ../../migrations/20280111000000_internal_crm_team.sql

SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
DO $$BEGIN
 IF EXISTS(SELECT 1 FROM public.crm_leads) THEN RAISE EXCEPTION 'ordinary user accessed leads'; END IF;
 BEGIN PERFORM public.crm_internal_add_member('member@test.invalid','comercial'); RAISE EXCEPTION 'unauthorised membership'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END$$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',false);
DO $$BEGIN IF EXISTS(SELECT 1 FROM public.crm_leads) THEN RAISE EXCEPTION 'revoked administrator accessed leads'; END IF; END$$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
SELECT public.crm_internal_add_member('member@test.invalid','comercial');
INSERT INTO public.crm_leads(nome_escola,internal_owner_id) VALUES('Nova escola','00000000-0000-0000-0000-000000000002');
DO $$BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.crm_leads WHERE afiliado_codigo IS NULL AND nome_escola='Nova escola') THEN RAISE EXCEPTION 'internal lead missing'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.crm_leads WHERE afiliado_codigo='LEGACY') THEN RAISE EXCEPTION 'legacy history lost'; END IF;
END$$;
UPDATE public.crm_internal_members SET ativo=false;
DO $$BEGIN
 BEGIN INSERT INTO public.crm_leads(nome_escola,internal_owner_id) VALUES('Invalida','00000000-0000-0000-0000-000000000002'); RAISE EXCEPTION 'inactive assignment accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
END$$;
RESET ROLE;
DO $$BEGIN
 IF EXISTS(SELECT 1 FROM public.influencer_portal_sessions) THEN RAISE EXCEPTION 'legacy session remains'; END IF;
 IF (public.create_influencer_portal_session('LEGACY',NULL,'x')->>'ok')::boolean THEN RAISE EXCEPTION 'legacy login enabled'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.audit_logs WHERE user_id='00000000-0000-0000-0000-000000000001' AND entity='crm_leads') THEN RAISE EXCEPTION 'missing audit actor'; END IF;
END$$;
SELECT 'internal CRM regression checks passed' AS result;
