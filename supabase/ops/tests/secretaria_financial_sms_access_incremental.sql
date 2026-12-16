\set ON_ERROR_STOP on
-- Disposable PostgreSQL 17 fixture. Never run against a hosted project.
-- Installed finance_request and session helper are reproduced verbatim from
-- the audited pre-change catalogue (MD5 d58a5424416fe21cc2cac328358af905).
-- The surrounding relations and queue/contact adapters are synthetic only.
BEGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE anon NOLOGIN;
CREATE SCHEMA auth;
CREATE SCHEMA klasse_connect_private;
CREATE TABLE auth.users(id uuid PRIMARY KEY, deleted_at timestamptz, banned_until timestamptz);
CREATE TABLE auth.sessions(id uuid PRIMARY KEY, user_id uuid REFERENCES auth.users, not_after timestamptz);
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE
AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT (auth.jwt()->>'sub')::uuid $$;
CREATE TABLE public.profiles(user_id uuid PRIMARY KEY, deleted_at timestamptz);
CREATE TABLE public.escola_users(escola_id uuid, user_id uuid, tenant_type text, papel text, role text);
CREATE TABLE klasse_connect_private.school_modem(escola_id uuid PRIMARY KEY, finance_sms_enabled boolean, remaining int);
CREATE TABLE klasse_connect_private.sms_outbox(
 id uuid PRIMARY KEY, escola_id uuid NOT NULL, state text DEFAULT 'queued', created_at timestamptz DEFAULT clock_timestamp(),
 origin_kind text, origin_matricula uuid, origin_aluno uuid, origin_day date, approved_by uuid, consent_at timestamptz
);
CREATE TABLE klasse_connect_private.fixture_contacts(escola_id uuid, matricula uuid, aluno_id uuid, phone text);
CREATE FUNCTION klasse_connect_private.finance_contact(p_school uuid,p_matricula uuid)
RETURNS TABLE(aluno_id uuid, phone text) LANGUAGE sql AS $$
 SELECT c.aluno_id,c.phone FROM klasse_connect_private.fixture_contacts c WHERE c.escola_id=p_school AND c.matricula=p_matricula
$$;
CREATE FUNCTION klasse_connect_private.sms_school_remaining(p_school uuid,p_day date) RETURNS int LANGUAGE sql
AS $$ SELECT remaining FROM klasse_connect_private.school_modem WHERE escola_id=p_school $$;
-- Local in-memory adapter; no network or real SMS delivery.
CREATE FUNCTION public.klasse_sms_enqueue(p_school uuid,p_key uuid,p_phone text,p_text text,p_exp timestamptz)
RETURNS uuid LANGUAGE sql AS $$
 INSERT INTO klasse_connect_private.sms_outbox(id,escola_id) VALUES(p_key,p_school) RETURNING id
$$;
CREATE OR REPLACE FUNCTION public.klasse_auth_session_live()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 SELECT EXISTS (
   SELECT 1 FROM auth.sessions s
   JOIN auth.users u ON u.id=s.user_id
   WHERE s.id=CASE WHEN auth.jwt()->>'session_id' ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
       THEN (auth.jwt()->>'session_id')::uuid ELSE NULL END
     AND s.user_id=auth.uid()
     AND u.deleted_at IS NULL
     AND (u.banned_until IS NULL OR u.banned_until<=now())
     AND (s.not_after IS NULL OR s.not_after>now())
 )
$function$;

CREATE OR REPLACE FUNCTION klasse_connect_private.finance_request(p_school uuid, p_action text, p_matricula uuid, p_contact_version text, p_consent boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE u uuid:=auth.uid(); d date:=(clock_timestamp() AT TIME ZONE 'Africa/Luanda')::date;
 m klasse_connect_private.school_modem%ROWTYPE; c record; j klasse_connect_private.sms_outbox%ROWTYPE; v_id uuid; v_version text;
BEGIN
 IF u IS NULL OR p_school IS NULL OR NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=u AND p.deleted_at IS NULL)
 OR NOT EXISTS(SELECT 1 FROM public.escola_users e WHERE e.escola_id=p_school AND e.user_id=u AND e.tenant_type='k12'
   AND lower(trim(coalesce(e.papel::text,e.role::text))) IN ('admin','admin_escola','staff_admin','diretor','admin_financeiro','financeiro'))
 THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_action NOT IN ('preview','enqueue') OR p_action IS NULL OR p_matricula IS NULL
 THEN RAISE EXCEPTION 'INVALID_REQUEST' USING ERRCODE='22023'; END IF;
 SELECT * INTO m FROM klasse_connect_private.school_modem WHERE escola_id=p_school FOR UPDATE;
 IF NOT FOUND OR NOT m.finance_sms_enabled THEN RAISE EXCEPTION 'FINANCE_SMS_DISABLED' USING ERRCODE='42501'; END IF;
 SELECT * INTO c FROM klasse_connect_private.finance_contact(p_school,p_matricula);
 IF NOT FOUND OR c.phone IS NULL THEN RAISE EXCEPTION 'CONTACT_OR_DEBT_UNAVAILABLE' USING ERRCODE='22023'; END IF;
 v_version:=encode(sha256(convert_to(p_school::text||':'||p_matricula::text||':'||c.phone,'UTF8')),'hex');
 IF p_action='preview' THEN
   RETURN jsonb_build_object('recipient','••••'||right(c.phone,4),'contact_version',v_version);
 END IF;
 IF p_consent IS DISTINCT FROM true OR p_contact_version IS DISTINCT FROM v_version
 THEN RAISE EXCEPTION 'CONSENT_REQUIRED' USING ERRCODE='22023'; END IF;
 SELECT * INTO j FROM klasse_connect_private.sms_outbox o WHERE o.escola_id=p_school
   AND (o.origin_kind='finance_charge' OR (o.origin_kind='automation' AND to_jsonb(o)->>'automation_event'='tuition.overdue'))
   AND o.origin_aluno=c.aluno_id AND o.origin_day=d ORDER BY o.created_at,o.id LIMIT 1;
 IF FOUND THEN RETURN jsonb_build_object('id',j.id,'state',j.state,'existing',true); END IF;
 IF to_regprocedure('klasse_connect_private.sms_school_remaining(uuid,date)') IS NOT NULL THEN
  IF klasse_connect_private.sms_school_remaining(p_school,d)=0 THEN RAISE EXCEPTION 'FINANCE_SMS_LIMIT' USING ERRCODE='22023'; END IF;
 END IF;
 -- Generic notice: no amount, pupil name or account information in SMS.
 v_id:=public.klasse_sms_enqueue(p_school,gen_random_uuid(),c.phone,'KLASSE: consulte a situação financeira no portal da escola.',clock_timestamp()+interval '10 minutes');
 UPDATE klasse_connect_private.sms_outbox SET origin_kind='finance_charge',origin_matricula=p_matricula,
   origin_aluno=c.aluno_id,origin_day=d,approved_by=u,consent_at=clock_timestamp()
 WHERE escola_id=p_school AND id=v_id;
 RETURN jsonb_build_object('id',v_id,'state','queued','existing',false);
END $function$;

REVOKE ALL ON SCHEMA klasse_connect_private FROM PUBLIC;
GRANT USAGE ON SCHEMA klasse_connect_private TO authenticated;
REVOKE ALL ON FUNCTION klasse_connect_private.finance_request(uuid,text,uuid,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION klasse_connect_private.finance_request(uuid,text,uuid,text,boolean) TO authenticated;

CREATE TEMP TABLE expected_catalogue AS SELECT
 oid,proacl,prosecdef,proconfig,proowner,pg_get_functiondef(oid) AS definition
 FROM pg_proc WHERE oid='klasse_connect_private.finance_request(uuid,text,uuid,text,boolean)'::regprocedure;
\ir ../../migrations/20280209000200_secretaria_financial_sms_access.sql
DO $catalogue$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM expected_catalogue e JOIN pg_proc p ON p.oid=e.oid
    WHERE p.proacl IS NOT DISTINCT FROM e.proacl AND p.prosecdef=e.prosecdef
      AND p.proconfig=e.proconfig AND p.proowner=e.proowner
      AND pg_get_functiondef(p.oid)=replace(replace(e.definition,
        'IN (''admin'',''admin_escola'',''staff_admin'',''diretor'',''admin_financeiro'',''financeiro'')',
        'IN (''admin'',''admin_escola'',''staff_admin'',''diretor'',''admin_financeiro'',''financeiro'',''secretaria'',''secretaria_financeiro'',''admin_secretaria'',''admin_secretario'')'),
        'IF u IS NULL OR p_school IS NULL OR NOT EXISTS',
        'IF u IS NULL OR p_school IS NULL OR NOT public.klasse_auth_session_live() OR NOT EXISTS')
  ) THEN RAISE EXCEPTION 'unexpected definition or privilege drift'; END IF;
  IF has_function_privilege('anon','klasse_connect_private.finance_request(uuid,text,uuid,text,boolean)','EXECUTE')
    OR NOT has_function_privilege('authenticated','klasse_connect_private.finance_request(uuid,text,uuid,text,boolean)','EXECUTE')
  THEN RAISE EXCEPTION 'unexpected grant'; END IF;
END
$catalogue$;
CREATE TEMP TABLE first_apply AS SELECT pg_get_functiondef('klasse_connect_private.finance_request(uuid,text,uuid,text,boolean)'::regprocedure) AS definition;
\ir ../../migrations/20280209000200_secretaria_financial_sms_access.sql
DO $idempotency$ BEGIN
 IF (SELECT definition FROM first_apply) <> pg_get_functiondef('klasse_connect_private.finance_request(uuid,text,uuid,text,boolean)'::regprocedure)
 THEN RAISE EXCEPTION 'repeat migration drifted'; END IF;
END $idempotency$;

CREATE TEMP TABLE fixture_actors AS
SELECT r AS papel, gen_random_uuid() AS actor, gen_random_uuid() AS sid
FROM unnest(ARRAY['secretaria','secretaria_financeiro','admin_secretaria','admin_secretario','financeiro','admin_financeiro','admin','admin_escola','staff_admin','diretor','professor','aluno','diretor_pedagogico']) r;
INSERT INTO auth.users(id) SELECT actor FROM fixture_actors;
INSERT INTO public.profiles(user_id) SELECT actor FROM fixture_actors;
INSERT INTO auth.sessions(id,user_id) SELECT sid,actor FROM fixture_actors;
INSERT INTO public.escola_users(escola_id,user_id,tenant_type,papel)
SELECT '10000000-0000-4000-8000-000000000001'::uuid,actor,'k12',papel FROM fixture_actors;
INSERT INTO klasse_connect_private.school_modem VALUES ('10000000-0000-4000-8000-000000000001',true,1);
INSERT INTO klasse_connect_private.fixture_contacts VALUES
 ('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','000000000'),
 ('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000002','000000001');
GRANT SELECT ON fixture_actors TO authenticated;

SET LOCAL ROLE authenticated;
DO $authorization$
DECLARE a record; school uuid:='10000000-0000-4000-8000-000000000001'; other uuid:='10000000-0000-4000-8000-000000000002'; mat uuid:='20000000-0000-4000-8000-000000000001'; result jsonb;
BEGIN
 FOR a IN SELECT * FROM fixture_actors LOOP
   PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',a.actor,'session_id',a.sid,'role','authenticated')::text,true);
   IF a.papel IN ('professor','aluno','diretor_pedagogico') THEN
     BEGIN
       PERFORM klasse_connect_private.finance_request(school,'preview',mat,NULL,false);
       RAISE EXCEPTION 'unrelated role passed: %',a.papel;
     EXCEPTION WHEN insufficient_privilege THEN
       IF SQLERRM<>'FORBIDDEN' THEN RAISE; END IF;
     END;
   ELSE
     result:=klasse_connect_private.finance_request(school,'preview',mat,NULL,false);
     IF result->>'recipient'<>'••••0000' OR length(result->>'contact_version')<>64 THEN RAISE EXCEPTION 'role % could not preview',a.papel; END IF;
   END IF;
   BEGIN
     PERFORM klasse_connect_private.finance_request(other,'preview',mat,NULL,false);
     RAISE EXCEPTION 'cross-school role passed: %',a.papel;
   EXCEPTION WHEN insufficient_privilege THEN
     IF SQLERRM<>'FORBIDDEN' THEN RAISE; END IF;
   END;
   PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',a.actor,'session_id',gen_random_uuid(),'role','authenticated')::text,true);
   BEGIN
     PERFORM klasse_connect_private.finance_request(school,'preview',mat,NULL,false);
     RAISE EXCEPTION 'revoked/nonexistent session passed: %',a.papel;
   EXCEPTION WHEN insufficient_privilege THEN
     IF SQLERRM<>'FORBIDDEN' THEN RAISE; END IF;
   END;
 END LOOP;
END $authorization$;
DO $sms$
DECLARE a record; school uuid:='10000000-0000-4000-8000-000000000001'; mat uuid:='20000000-0000-4000-8000-000000000001'; pr jsonb; queued jsonb; repeated jsonb;
BEGIN
 SELECT * INTO a FROM fixture_actors WHERE papel='secretaria';
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',a.actor,'session_id',a.sid,'role','authenticated')::text,true);
 pr:=klasse_connect_private.finance_request(school,'preview',mat,NULL,false);
 BEGIN
   PERFORM klasse_connect_private.finance_request(school,'enqueue',mat,pr->>'contact_version',false);
   RAISE EXCEPTION 'no consent guard';
 EXCEPTION WHEN invalid_parameter_value THEN
   IF SQLERRM<>'CONSENT_REQUIRED' THEN RAISE; END IF;
 END;
 BEGIN
   PERFORM klasse_connect_private.finance_request(school,'enqueue',mat,repeat('0',64),true);
   RAISE EXCEPTION 'no stale contact guard';
 EXCEPTION WHEN invalid_parameter_value THEN
   IF SQLERRM<>'CONSENT_REQUIRED' THEN RAISE; END IF;
 END;
 queued:=klasse_connect_private.finance_request(school,'enqueue',mat,pr->>'contact_version',true);
 repeated:=klasse_connect_private.finance_request(school,'enqueue',mat,pr->>'contact_version',true);
 IF queued->>'state'<>'queued' OR queued->>'existing'<>'false' OR repeated->>'existing'<>'true' OR queued->>'id'<>repeated->>'id'
 THEN RAISE EXCEPTION 'enqueue/dedup drift'; END IF;
END $sms$;
RESET ROLE;
DO $outbox$ BEGIN
 IF (SELECT count(*) FROM klasse_connect_private.sms_outbox) <> 1
  OR NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox o JOIN fixture_actors a ON a.actor=o.approved_by
    WHERE a.papel='secretaria' AND o.consent_at IS NOT NULL AND o.origin_kind='finance_charge')
 THEN RAISE EXCEPTION 'outbox audit/dedup drift'; END IF;
END $outbox$;
UPDATE klasse_connect_private.school_modem SET remaining=0;
SET LOCAL ROLE authenticated;
DO $quota$
DECLARE a record; school uuid:='10000000-0000-4000-8000-000000000001'; mat uuid:='20000000-0000-4000-8000-000000000002'; pr jsonb;
BEGIN
 SELECT * INTO a FROM fixture_actors WHERE papel='secretaria';
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',a.actor,'session_id',a.sid,'role','authenticated')::text,true);
 pr:=klasse_connect_private.finance_request(school,'preview',mat,NULL,false);
 BEGIN
   PERFORM klasse_connect_private.finance_request(school,'enqueue',mat,pr->>'contact_version',true);
   RAISE EXCEPTION 'quota bypass';
 EXCEPTION WHEN invalid_parameter_value THEN
   IF SQLERRM<>'FINANCE_SMS_LIMIT' THEN RAISE; END IF;
 END;
END $quota$;
RESET ROLE;
ROLLBACK;
SELECT 'SECRETARIA_FINANCIAL_SMS_INCREMENTAL_PASSED' AS result;
