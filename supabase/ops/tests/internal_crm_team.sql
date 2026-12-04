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
 ('00000000-0000-0000-0000-000000000003','Revogado','revoked@test.invalid','super_admin',now()),
 ('00000000-0000-0000-0000-000000000004','Outro','other@test.invalid','admin',NULL),
 ('00000000-0000-0000-0000-000000000005','Apoio','support@test.invalid','admin',NULL),
 ('00000000-0000-0000-0000-000000000006','Implementação','impl@test.invalid','admin',NULL);
CREATE TABLE auth.users(id uuid PRIMARY KEY,email text,email_confirmed_at timestamptz,banned_until timestamptz);
INSERT INTO auth.users SELECT user_id,email,now(),NULL FROM public.profiles;
UPDATE public.profiles SET email='fake-profile@test.invalid' WHERE user_id='00000000-0000-0000-0000-000000000004';
CREATE TABLE public.crm_leads(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),afiliado_codigo text NOT NULL,nome_escola text NOT NULL,etapa text DEFAULT 'prospeccao',proxima_acao text,proxima_acao_data timestamptz,nome_contacto text,telefone text,motivo_perda text,onboarding_request_id uuid,updated_at timestamptz DEFAULT clock_timestamp());
ALTER TABLE public.crm_leads ENABLE ROW LEVEL SECURITY;
GRANT SELECT,INSERT,UPDATE ON public.crm_leads TO authenticated,anon;
CREATE POLICY crm_leads_select_policy ON public.crm_leads FOR SELECT USING(true);
INSERT INTO public.crm_leads(afiliado_codigo,nome_escola) VALUES('LEGACY','Histórico');
CREATE TABLE public.influencer_portal_sessions(id uuid);
INSERT INTO public.influencer_portal_sessions VALUES(gen_random_uuid());
CREATE TABLE public.audit_logs(user_id uuid,acao text,entity text,entity_id text,details jsonb);
\ir ../../migrations/20280111000000_internal_crm_team.sql
\ir ../../migrations/20280112000000_crm_internal_staff_access.sql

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
DO $$BEGIN
 BEGIN PERFORM public.crm_internal_add_member('fake-profile@test.invalid','comercial'); RAISE EXCEPTION 'profile email accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END$$;
SELECT public.crm_internal_add_member('other@test.invalid','comercial');
SELECT public.crm_internal_add_member('support@test.invalid','suporte');
SELECT public.crm_internal_add_member('impl@test.invalid','implementacao');
INSERT INTO public.crm_leads(nome_escola,internal_owner_id) VALUES
 ('Outra escola','00000000-0000-0000-0000-000000000004'),
 ('Implementação','00000000-0000-0000-0000-000000000006');
SELECT set_config('crm.test.foreign_lead',(SELECT id::text FROM public.crm_leads WHERE nome_escola='Outra escola'),false);
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
DO $$
DECLARE v jsonb; v_id uuid;
BEGIN
 IF public.crm_internal_access() IS DISTINCT FROM 'comercial' THEN RAISE EXCEPTION 'no commercial access'; END IF;
 IF EXISTS(SELECT 1 FROM public.crm_leads) THEN RAISE EXCEPTION 'raw lead table accessible'; END IF;
 v := public.crm_internal_staff_list(0);
 IF (v->>'total')::int <> 1 OR v->'leads'->0->>'nome_escola' <> 'Nova escola' OR jsonb_array_length(v->'members')<>1 THEN RAISE EXCEPTION 'cross-owner list leak'; END IF;
 v_id := public.crm_internal_staff_save(jsonb_build_object('action','create','nome_escola','Minha escola','internal_owner_id',auth.uid()));
 IF v_id IS NULL THEN RAISE EXCEPTION 'creation failed'; END IF;
 v := public.crm_internal_staff_list(0);
 PERFORM public.crm_internal_staff_save(jsonb_build_object('action','edit','id',v->'leads'->0->>'id','updated_at',v->'leads'->0->>'updated_at','etapa','contacto','internal_owner_id',auth.uid()));
 BEGIN
  PERFORM public.crm_internal_staff_save(jsonb_build_object('action','create','nome_escola','Proibida','internal_owner_id','00000000-0000-0000-0000-000000000004'));
  RAISE EXCEPTION 'foreign assignment allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.crm_internal_add_member('other@test.invalid','comercial'); RAISE EXCEPTION 'staff can manage members';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.crm_internal_staff_save(jsonb_build_object('action','edit','id',current_setting('crm.test.foreign_lead'),'etapa','contacto','internal_owner_id',auth.uid()));
  RAISE EXCEPTION 'foreign edit allowed';
 EXCEPTION WHEN serialization_failure THEN NULL; END;
 IF (SELECT count(*) FROM public.crm_internal_members) <> 0 THEN RAISE EXCEPTION 'team table visible'; END IF;
END$$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000005',false);
DO $$BEGIN
 IF (public.crm_internal_staff_list(0)->>'total')::int<>0 THEN RAISE EXCEPTION 'support saw lead data'; END IF;
 BEGIN PERFORM public.crm_internal_staff_save(jsonb_build_object('action','create','nome_escola','Proibida','internal_owner_id',auth.uid())); RAISE EXCEPTION 'support created a lead'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END$$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000006',false);
DO $$BEGIN
 IF (public.crm_internal_staff_list(0)->>'total')::int<>1 THEN RAISE EXCEPTION 'implementation cannot read own'; END IF;
 BEGIN PERFORM public.crm_internal_staff_save(jsonb_build_object('action','create','nome_escola','Proibida','internal_owner_id',auth.uid())); RAISE EXCEPTION 'implementation created lead'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END$$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
UPDATE public.crm_internal_members SET ativo=false;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
DO $$BEGIN
 IF public.crm_internal_access() IS NOT NULL THEN RAISE EXCEPTION 'revocation failed'; END IF;
 BEGIN PERFORM public.crm_internal_staff_list(0); RAISE EXCEPTION 'revoked list access'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.crm_internal_staff_save(jsonb_build_object('action','create','nome_escola','Proibida','internal_owner_id',auth.uid())); RAISE EXCEPTION 'revoked mutation'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END$$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
DO $$BEGIN
 BEGIN INSERT INTO public.crm_leads(nome_escola,internal_owner_id) VALUES('Invalida','00000000-0000-0000-0000-000000000002'); RAISE EXCEPTION 'inactive assignment accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
END$$;
RESET ROLE;
SET ROLE anon;
DO $$BEGIN
 BEGIN PERFORM public.crm_internal_access(); RAISE EXCEPTION 'anon access'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.crm_internal_staff_list(0); RAISE EXCEPTION 'anon listing'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END$$;
RESET ROLE;
DO $$BEGIN
 IF EXISTS(SELECT 1 FROM public.influencer_portal_sessions) THEN RAISE EXCEPTION 'legacy session remains'; END IF;
 IF (public.create_influencer_portal_session('LEGACY',NULL,'x')->>'ok')::boolean THEN RAISE EXCEPTION 'legacy login enabled'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.audit_logs WHERE user_id='00000000-0000-0000-0000-000000000001' AND entity='crm_leads') THEN RAISE EXCEPTION 'missing audit actor'; END IF;
END$$;
SELECT 'internal CRM regression checks passed' AS result;

-- Disposable fixture for incremental document permissions; stub the old registration RPC.
CREATE ROLE service_role;
CREATE SCHEMA storage;
GRANT USAGE ON SCHEMA storage TO anon,authenticated,service_role;
CREATE TABLE storage.buckets(id text PRIMARY KEY, public boolean, allowed_mime_types text[]);
INSERT INTO storage.buckets VALUES ('onboarding',true,ARRAY['text/csv']);
CREATE TABLE storage.objects(bucket_id text,name text);
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
GRANT SELECT,INSERT ON storage.objects TO anon,authenticated;
CREATE POLICY fixture_other_permissive ON storage.objects FOR ALL USING(true) WITH CHECK(true);
INSERT INTO storage.objects VALUES('onboarding','private.csv'),('other','other.csv');
CREATE TABLE public.onboarding_requests(id uuid PRIMARY KEY,tracking_token text UNIQUE,status text);
CREATE TABLE public.onboarding_steps(onboarding_id uuid,step_code text,owner_type text);
CREATE TABLE public.onboarding_uploads(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),onboarding_id uuid,step_code text,file_path text,created_by text);
GRANT ALL ON public.onboarding_requests,public.onboarding_steps,public.onboarding_uploads TO service_role;
INSERT INTO public.onboarding_requests VALUES('00000000-0000-0000-0000-000000000010','AAAA-BBBB-CCCC','pendente'),('00000000-0000-0000-0000-000000000011','DDDD-EEEE-FFFF','cancelado');
INSERT INTO public.onboarding_steps VALUES('00000000-0000-0000-0000-000000000010','planilhas','escola');
CREATE FUNCTION public.create_onboarding_upload_by_token(text,text,text,text,uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v_upload public.onboarding_uploads%ROWTYPE;
BEGIN INSERT INTO public.onboarding_uploads(onboarding_id,step_code,file_path,created_by) SELECT id,$2,$3,$4 FROM public.onboarding_requests WHERE tracking_token=$1 RETURNING * INTO v_upload;
RETURN jsonb_build_object('ok',true,'upload',to_jsonb(v_upload)); END$$;
GRANT EXECUTE ON FUNCTION public.create_onboarding_upload_by_token(text,text,text,text,uuid) TO anon,authenticated;
\ir ../../migrations/20280113000000_crm_onboarding_private_documents.sql
SET ROLE anon;
DO $$BEGIN
 IF EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='onboarding') THEN RAISE EXCEPTION 'anon storage leak'; END IF;
 IF NOT EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='other') THEN RAISE EXCEPTION 'other bucket regression'; END IF;
 IF has_function_privilege(current_user,'public.crm_register_school_upload(text,text,text,text,text)','EXECUTE') THEN RAISE EXCEPTION 'unexpected registration permission'; END IF;
END$$;
RESET ROLE;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
DO $$BEGIN IF EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='onboarding') THEN RAISE EXCEPTION 'ordinary user saw files'; END IF; END$$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
DO $$BEGIN IF NOT EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='onboarding') THEN RAISE EXCEPTION 'admin download blocked'; END IF; END$$;
RESET ROLE;
SET ROLE service_role;
DO $$DECLARE v_result jsonb; BEGIN
 v_result:=public.crm_register_school_upload('AAAA-BBBB-CCCC','planilhas','00000000-0000-0000-0000-000000000010/planilhas/bolseiros.csv','bolseiros','Lista bolsa.csv');
 IF NOT (v_result->>'ok')::boolean THEN RAISE EXCEPTION 'valid registration failed'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.onboarding_uploads WHERE intake_category='bolseiros' AND original_name='Lista bolsa.csv') THEN RAISE EXCEPTION 'category missing'; END IF;
END$$;
RESET ROLE;
SELECT 'CRM document intake regression checks passed' AS result;
