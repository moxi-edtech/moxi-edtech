\set ON_ERROR_STOP on
-- Base descartável, depois de run_crm_commercial_workflow_contract.sh e crm_admin_lifecycle_contract.sql.
ALTER TABLE public.onboarding_requests ADD COLUMN IF NOT EXISTS crm_intake_only boolean NOT NULL DEFAULT false;
\ir ../candidates/crm_onboarding_manual_steps_v1.sql
\ir ../candidates/crm_onboarding_manual_steps_v1.sql
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
DO $$DECLARE lid uuid:='10000000-0000-0000-0000-000000000001'; rid uuid; r jsonb;
BEGIN
 SELECT onboarding_request_id INTO STRICT rid FROM public.crm_leads WHERE id=lid;
 BEGIN PERFORM public.crm_set_onboarding_step(rid,'validacao',true); RAISE EXCEPTION 'automatic step accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.crm_set_onboarding_step(rid,'live',true); RAISE EXCEPTION 'order skipped'; EXCEPTION WHEN check_violation THEN NULL; END;
 r:=public.crm_set_onboarding_step(rid,'config',true);
 IF r->>'status'<>'concluido' THEN RAISE EXCEPTION 'config not completed'; END IF;
 IF public.crm_set_onboarding_step(rid,'config',true)->>'idempotent' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'not idempotent'; END IF;
 PERFORM public.crm_set_onboarding_step(rid,'treinamento',true);
 BEGIN PERFORM public.crm_set_onboarding_step(rid,'config',false); RAISE EXCEPTION 'reopened below a completed step'; EXCEPTION WHEN check_violation THEN NULL; END;
 PERFORM public.crm_set_onboarding_step(rid,'treinamento',false);
 IF (SELECT count(*) FROM jsonb_array_elements(public.crm_commercial_history(lid)) h WHERE h->>'acao' IN ('CRM_ONBOARDING_STEP_COMPLETED','CRM_ONBOARDING_STEP_REOPENED'))<>3 THEN RAISE EXCEPTION 'audit missing or duplicated'; END IF;
END$$;
RESET ROLE;
DO $$DECLARE rid uuid; BEGIN
 SELECT onboarding_request_id INTO rid FROM public.crm_leads WHERE id='10000000-0000-0000-0000-000000000001';
 -- A sincronização posterior (novo documento) não pode reabrir a configuração.
 PERFORM public.seed_onboarding_steps_v2(rid,now(),'em_configuracao');
 IF (SELECT status FROM public.onboarding_steps WHERE onboarding_id=rid AND step_code='config')<>'concluido'
  OR (SELECT status FROM public.onboarding_steps WHERE onboarding_id=rid AND step_code='treinamento')<>'pendente' THEN RAISE EXCEPTION 'sync changed manual steps'; END IF;
 UPDATE public.onboarding_requests SET status='cancelado' WHERE id=rid;
END$$;
SET ROLE authenticated;
DO $$DECLARE rid uuid; BEGIN
 SELECT onboarding_request_id INTO rid FROM public.crm_leads WHERE id='10000000-0000-0000-0000-000000000001';
 BEGIN PERFORM public.crm_set_onboarding_step(rid,'treinamento',true); RAISE EXCEPTION 'closed request changed'; EXCEPTION WHEN serialization_failure THEN NULL; END;
END$$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
DO $$BEGIN
 BEGIN PERFORM public.crm_set_onboarding_step(gen_random_uuid(),'config',true); RAISE EXCEPTION 'staff accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END$$;
RESET ROLE;
DO $$BEGIN
 IF has_function_privilege('anon','public.crm_set_onboarding_step(uuid,text,boolean)','EXECUTE') THEN RAISE EXCEPTION 'anon access'; END IF;
END$$;
SELECT 'CRM manual onboarding steps contract passed' AS result;
