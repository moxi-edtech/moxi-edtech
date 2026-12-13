\set ON_ERROR_STOP on
BEGIN;
INSERT INTO public.escolas(id) VALUES(public.test_id(8700)),(public.test_id(8800));
INSERT INTO klasse_identity.domain_transition(school_id,domain,mode) VALUES
 (public.test_id(8700),'finance','shadow'),(public.test_id(8700),'enrollment','shadow'),
 (public.test_id(8800),'finance','shadow');
SELECT public.test_assert(NOT klasse_identity.sod_required(public.test_id(8700),'finance'),'default disabled');
SELECT public.test_assert(NOT klasse_identity.sod_required(public.test_id(8700),'documents'),'missing domain disabled');
SELECT public.test_assert(NOT klasse_identity.sod_required(NULL,'finance'),'null school disabled');
UPDATE klasse_identity.domain_transition SET sod_required=true WHERE school_id=public.test_id(8700) AND domain='finance';
SELECT public.test_assert(klasse_identity.sod_required(public.test_id(8700),'finance'),'explicit finance activation');
SELECT public.test_assert(NOT klasse_identity.sod_required(public.test_id(8700),'enrollment'),'other domain unaffected');
SELECT public.test_assert(NOT klasse_identity.sod_required(public.test_id(8800),'finance'),'other tenant unaffected');
DO $$ BEGIN
 BEGIN
  UPDATE klasse_identity.domain_transition SET sod_required=false WHERE school_id=public.test_id(8700) AND domain='finance';
  RAISE EXCEPTION 'DOWNGRADE_ALLOWED';
 EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE '%SOD_ROLLOUT_DOWNGRADE_DENIED' THEN RAISE; END IF; END;
 BEGIN
  DELETE FROM klasse_identity.domain_transition WHERE school_id=public.test_id(8700) AND domain='finance';
  RAISE EXCEPTION 'DELETE_ALLOWED';
 EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE '%SOD_ROLLOUT_DOWNGRADE_DENIED' THEN RAISE; END IF; END;
 BEGIN
  UPDATE klasse_identity.domain_transition SET school_id=public.test_id(8800) WHERE school_id=public.test_id(8700) AND domain='finance';
  RAISE EXCEPTION 'TENANT_MOVE_ALLOWED';
 EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE '%SOD_ROLLOUT_DOWNGRADE_DENIED' THEN RAISE; END IF; END;
 BEGIN
  UPDATE klasse_identity.domain_transition SET mode='legacy' WHERE school_id=public.test_id(8700) AND domain='finance';
  RAISE EXCEPTION 'MODE_DOWNGRADE_ALLOWED';
 EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE '%SOD_ROLLOUT_DOWNGRADE_DENIED' THEN RAISE; END IF; END;
 BEGIN
  INSERT INTO klasse_identity.domain_transition(school_id,domain,mode,sod_required) VALUES(public.test_id(8700),'fiscal','shadow',true);
  RAISE EXCEPTION 'FISCAL_ENABLED_WITHOUT_TRANSPORT_FENCE';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  INSERT INTO klasse_identity.domain_transition(school_id,domain,mode,sod_required) VALUES(public.test_id(8800),'documents','legacy',true);
  RAISE EXCEPTION 'LEGACY_MODE_ACTIVATED';
 EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
SELECT public.test_assert(NOT has_any_column_privilege('authenticated','klasse_identity.domain_transition','UPDATE'),'no client config writer');
SELECT public.test_assert(NOT has_any_column_privilege('service_role','klasse_identity.domain_transition','UPDATE'),'no backend config writer');
SELECT public.test_assert(NOT has_any_column_privilege('klasse_identity_executor','klasse_identity.domain_transition','UPDATE'),'no delegated executor config writer');
SELECT public.test_assert(NOT has_function_privilege('anon','klasse_identity.sod_required(uuid,text)','EXECUTE'),'anon reader denied');
SET ROLE authenticated;
SELECT public.test_assert(klasse_identity.sod_required(public.test_id(8700),'finance'),'trigger reader callable');
DO $$ BEGIN
 BEGIN
  UPDATE klasse_identity.domain_transition SET sod_required=false WHERE school_id=public.test_id(8700);
  RAISE EXCEPTION 'API_CONFIG_MUTATED';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS institutional separation rollout: opt-in, tenant/domain isolation, sticky policy, ACL' AS result;
