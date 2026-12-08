
-- Run after the incremental migration within a disposable transaction on homologation.
DO $test$
DECLARE u uuid; s uuid:=gen_random_uuid(); t text:=upper(left(replace(gen_random_uuid()::text,'-',''),20));
BEGIN
 SELECT eu.user_id INTO STRICT u FROM public.escola_users eu JOIN public.escolas e ON e.id=eu.escola_id JOIN auth.users au ON au.id=eu.user_id WHERE e.id='4089c237-b2f8-4317-b2d5-8a9db07284af' AND e.nome='KLASSE Homologação Alfa' AND eu.papel='admin_financeiro' AND au.deleted_at IS NULL;
 IF NOT EXISTS(SELECT 1 FROM public.escolas WHERE id='bc4c3a28-d60d-43e7-b8f7-24604fe3dfce' AND nome='KLASSE Homologação Beta') THEN RAISE EXCEPTION 'synthetic Beta missing'; END IF;
 INSERT INTO auth.sessions(id,user_id,created_at,updated_at,not_after) VALUES(s,u,now(),now(),now()+interval '10 minutes');
 INSERT INTO public.onboarding_requests(escola_id,escola_nome,tracking_token,status) VALUES('4089c237-b2f8-4317-b2d5-8a9db07284af','Fixture readiness Alfa',t,'activo');
 PERFORM set_config('test.readiness_session',s::text,true);
 PERFORM set_config('test.readiness_user',u::text,true);
 PERFORM set_config('test.readiness_token',t,true);
 PERFORM set_config('test.readiness_claims',jsonb_build_object('sub',u,'role','authenticated','session_id',s,'escola_id','4089c237-b2f8-4317-b2d5-8a9db07284af')::text,true);
 IF has_function_privilege('authenticated','klasse_private.school_operational_readiness_core(uuid,integer)','EXECUTE') OR has_function_privilege('anon','public.get_school_operational_readiness(uuid,integer)','EXECUTE') THEN RAISE EXCEPTION 'ACL regression'; END IF;
END;$test$;
SELECT set_config('request.jwt.claim.sub',current_setting('test.readiness_user'),true),set_config('request.jwt.claims',current_setting('test.readiness_claims'),true);
SET LOCAL ROLE authenticated;
DO $test$
DECLARE result jsonb; checklist jsonb;
BEGIN
 result:=public.get_school_operational_readiness('4089c237-b2f8-4317-b2d5-8a9db07284af',NULL);
 checklist:=public.get_real_school_implantation_checklist('4089c237-b2f8-4317-b2d5-8a9db07284af');
 IF result->>'ok' IS DISTINCT FROM 'true' OR NOT (result->'metrics' ? 'matriculas_inicio_financeiro_pendente') OR jsonb_array_length(checklist)<>9 THEN RAISE EXCEPTION 'own tenant failed'; END IF;
 IF (SELECT x->'completed' FROM jsonb_array_elements(checklist)x WHERE x->>'code'='financeiro_configurado') IS DISTINCT FROM result->'summary'->'financeiro_ok' THEN RAISE EXCEPTION 'finance checklist differs'; END IF;
 BEGIN PERFORM public.get_school_operational_readiness('bc4c3a28-d60d-43e7-b8f7-24604fe3dfce',NULL); RAISE EXCEPTION 'cross tenant not denied'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.get_real_school_implantation_checklist('bc4c3a28-d60d-43e7-b8f7-24604fe3dfce'); RAISE EXCEPTION 'cross tenant checklist not denied'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM klasse_private.school_operational_readiness_core('4089c237-b2f8-4317-b2d5-8a9db07284af',NULL); RAISE EXCEPTION 'core not denied'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;$test$;
RESET ROLE;
-- Maintenance provisioning is explicitly allowed by the existing global role trigger
-- when no user JWT is present. No trigger or privilege is disabled.
SELECT set_config('request.jwt.claim.sub','',true),set_config('request.jwt.claims','{}',true);
UPDATE public.profiles SET role='super_admin' WHERE user_id=current_setting('test.readiness_user')::uuid;
SELECT set_config('request.jwt.claim.sub',current_setting('test.readiness_user'),true),set_config('request.jwt.claims',current_setting('test.readiness_claims'),true);
SET LOCAL ROLE authenticated;
DO $test$
BEGIN
 IF public.get_school_operational_readiness('bc4c3a28-d60d-43e7-b8f7-24604fe3dfce',NULL)->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'SA denied'; END IF;
 IF jsonb_array_length(public.get_real_school_implantation_checklist('bc4c3a28-d60d-43e7-b8f7-24604fe3dfce'))<>9 THEN RAISE EXCEPTION 'SA checklist denied'; END IF;
END;$test$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub','',true),set_config('request.jwt.claims','{"role":"anon"}',true);
SET LOCAL ROLE anon;
DO $test$
DECLARE result jsonb;
BEGIN
 result:=public.get_onboarding_public_handoff(current_setting('test.readiness_token'));
 IF result->>'ok' IS DISTINCT FROM 'true' OR result->'operational_readiness'->>'escola_id' IS DISTINCT FROM '4089c237-b2f8-4317-b2d5-8a9db07284af' THEN RAISE EXCEPTION 'valid handoff failed: %',result; END IF;
 IF public.get_onboarding_public_handoff('NONEXISTENT-FIXTURE')->>'ok' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'invalid handoff accepted'; END IF;
 IF public.get_influencer_member_portal_by_session(gen_random_uuid(),'NONEXISTENT-FIXTURE')->>'ok' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'disabled partner accepted'; END IF;
END;$test$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub','',true),set_config('request.jwt.claims','{}',true);
DELETE FROM auth.sessions WHERE id=current_setting('test.readiness_session')::uuid;
SELECT set_config('request.jwt.claim.sub',current_setting('test.readiness_user'),true),set_config('request.jwt.claims',current_setting('test.readiness_claims'),true);
SET LOCAL ROLE authenticated;
DO $test$ BEGIN
 BEGIN PERFORM public.get_school_operational_readiness('4089c237-b2f8-4317-b2d5-8a9db07284af',NULL); RAISE EXCEPTION 'revoked session not denied'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;$test$;
RESET ROLE;
ROLLBACK;
SELECT 'readiness_crm_sa_handoff_isolation_passed' result;
