\set ON_ERROR_STOP on
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE anon NOLOGIN;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.jwt.claim.escola_id',true),'')::uuid$$;
CREATE FUNCTION public.klasse_auth_session_live() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT current_setting('request.jwt.claim.live',true)='yes'$$;
CREATE FUNCTION public.user_has_role_in_school(uuid,text[]) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT $1='10000000-0000-0000-0000-000000000001'::uuid AND auth.uid()='20000000-0000-0000-0000-000000000001'::uuid$$;
CREATE FUNCTION public.get_school_operational_readiness(uuid,integer) RETURNS jsonb LANGUAGE sql STABLE AS $$SELECT jsonb_build_object('ok',true,'badges',jsonb_build_object('curriculo_published_ok',true,'turmas_ok',true,'precos_ok',current_setting('fixture.ready',true)='yes'))$$;
CREATE TABLE public.escolas(id uuid PRIMARY KEY,config_portal_admissao jsonb);
CREATE TABLE public.anos_letivos(id uuid PRIMARY KEY,escola_id uuid,ano integer,ativo boolean,data_fim date);
CREATE TABLE public.rematricula_janelas(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,ano_letivo integer,data_inicio timestamptz,data_fim timestamptz,ativa boolean,created_by uuid,updated_by uuid,updated_at timestamptz DEFAULT now());
CREATE UNIQUE INDEX ON public.rematricula_janelas(escola_id,ano_letivo) WHERE ativa;
CREATE TABLE public.audit_logs(escola_id uuid,actor_id uuid,action text,entity text,entity_id text,portal text,details jsonb);
GRANT USAGE ON SCHEMA auth TO authenticated;
GRANT SELECT,UPDATE ON public.escolas TO authenticated;
GRANT SELECT ON public.anos_letivos TO authenticated;
GRANT SELECT,INSERT,UPDATE ON public.rematricula_janelas TO authenticated;
GRANT INSERT ON public.audit_logs TO authenticated;
ALTER TABLE public.escolas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rematricula_janelas ENABLE ROW LEVEL SECURITY;
CREATE POLICY fixture_school ON public.escolas TO authenticated USING(id=public.current_tenant_escola_id()) WITH CHECK(id=public.current_tenant_escola_id());
CREATE POLICY fixture_window ON public.rematricula_janelas TO authenticated USING(escola_id=public.current_tenant_escola_id()) WITH CHECK(escola_id=public.current_tenant_escola_id());
INSERT INTO public.escolas VALUES('10000000-0000-0000-0000-000000000001','{"other_setting":"preserved"}'),('10000000-0000-0000-0000-000000000002','{}');
INSERT INTO public.anos_letivos VALUES(gen_random_uuid(),'10000000-0000-0000-0000-000000000001',2026,true,current_date+60),(gen_random_uuid(),'10000000-0000-0000-0000-000000000001',2027,false,current_date+400);
\ir ../candidates/operational_settings_intake.sql
SELECT set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000001',false);
SELECT set_config('request.jwt.claim.escola_id','10000000-0000-0000-0000-000000000001',false);
SELECT set_config('request.jwt.claim.live','yes',false);
SELECT set_config('fixture.ready','no',false);
SET ROLE authenticated;
DO $$
DECLARE s uuid:='10000000-0000-0000-0000-000000000001';
BEGIN
 BEGIN
  PERFORM public.klasse_abrir_ingresso_proximo_ano_v1(s,2027,now()+interval '1 day',now()+interval '10 days');
  RAISE EXCEPTION 'FAIL: readiness ignored';
 EXCEPTION WHEN check_violation THEN NULL; END;
 IF EXISTS(SELECT FROM public.rematricula_janelas) THEN RAISE EXCEPTION 'FAIL: premature window'; END IF;
END $$;
RESET ROLE;
ALTER TABLE public.audit_logs ADD CONSTRAINT fixture_audit_failure CHECK(action<>'ABRIR_INSCRICOES_E_REMATRICULAS');
SELECT set_config('fixture.ready','yes',false);
SET ROLE authenticated;
DO $$
DECLARE s uuid:='10000000-0000-0000-0000-000000000001';
BEGIN
 BEGIN
  PERFORM public.klasse_abrir_ingresso_proximo_ano_v1(s,2027,now()+interval '1 day',now()+interval '10 days');
  RAISE EXCEPTION 'FAIL: audit failure swallowed';
 EXCEPTION WHEN check_violation THEN NULL; END;
 IF EXISTS(SELECT FROM public.rematricula_janelas) OR (SELECT config_portal_admissao FROM public.escolas WHERE id=s)<> '{"other_setting":"preserved"}'::jsonb THEN RAISE EXCEPTION 'FAIL: partial commit'; END IF;
END $$;
RESET ROLE;
ALTER TABLE public.audit_logs DROP CONSTRAINT fixture_audit_failure;
SET ROLE authenticated;
DO $$
DECLARE s uuid:='10000000-0000-0000-0000-000000000001'; r jsonb;
BEGIN
 r:=public.klasse_abrir_ingresso_proximo_ano_v1(s,2027,now()+interval '1 day',now()+interval '10 days');
 IF r->>'janela_agendada'<>'true' OR r->>'rematriculas_abertas'<>'false' OR (SELECT count(*) FROM public.rematricula_janelas)<>1
 OR (SELECT config_portal_admissao->>'ano_letivo_formais_aberto' FROM public.escolas WHERE id=s)<>'2027'
 OR (SELECT config_portal_admissao->>'other_setting' FROM public.escolas WHERE id=s)<>'preserved'
 THEN RAISE EXCEPTION 'FAIL: atomic result %',r; END IF;
 BEGIN
  PERFORM public.klasse_abrir_ingresso_proximo_ano_v1('10000000-0000-0000-0000-000000000002',2027,now(),now()+interval '1 day');
  RAISE EXCEPTION 'FAIL: cross-tenant';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
