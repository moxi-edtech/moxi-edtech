DO $$ BEGIN
 IF (SELECT rev FROM public.school_next_year_class_plans) IS DISTINCT FROM 2 OR (SELECT count(*) FROM public.audit_logs WHERE action='NEXT_YEAR_CLASS_PLAN_SAVED')<>2 THEN RAISE EXCEPTION 'CAS or atomic audit mismatch'; END IF;
END $$;
UPDATE public.school_next_year_class_plans SET applied_rev=rev,applied_at=now();
SELECT set_config('test.actor','10000000-0000-4000-8000-000000000001',false),set_config('test.sid','11000000-0000-4000-8000-000000000001',false),set_config('test.school','00000000-0000-4000-8000-000000000001',false);
SET ROLE authenticated;
DO $$ DECLARE s uuid:='00000000-0000-4000-8000-000000000001'; BEGIN
 IF public.school_next_year_class_plan(s,2027)->>'applied_rev' IS DISTINCT FROM '2' THEN RAISE EXCEPTION 'applied revision missing'; END IF;
 BEGIN PERFORM public.school_next_year_class_plan(s,2027,2,'[]'); RAISE EXCEPTION 'applied draft editable'; EXCEPTION WHEN serialization_failure THEN NULL; END;
END $$;
RESET ROLE;
DELETE FROM auth.sessions WHERE id='11000000-0000-4000-8000-000000000001';
SET ROLE authenticated;
DO $$ BEGIN
 BEGIN PERFORM public.school_next_year_class_plan('00000000-0000-4000-8000-000000000001',2027); RAISE EXCEPTION 'revoked session read'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('test.actor','10000000-0000-4000-8000-000000000002',false),set_config('test.sid','11000000-0000-4000-8000-000000000002',false);
DO $$ BEGIN
 IF public.school_next_year_class_plan('00000000-0000-4000-8000-000000000001',2027)->>'applied_rev' IS DISTINCT FROM '2' THEN RAISE EXCEPTION 'legacy director regression'; END IF;
END $$;
SELECT set_config('test.actor','10000000-0000-4000-8000-000000000003',false),set_config('test.sid','11000000-0000-4000-8000-000000000003',false);
DO $$ BEGIN
 BEGIN PERFORM public.school_next_year_class_plan('00000000-0000-4000-8000-000000000001',2027); RAISE EXCEPTION 'secretary access'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SELECT 'PASS: applied immutability, atomic audit, session revocation, legacy director, secretary denial';
