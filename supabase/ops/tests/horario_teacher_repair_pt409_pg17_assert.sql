\set ON_ERROR_STOP on
DO $$ DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM pg_proc p, regexp_matches(p.prosrc,$r$RAISE EXCEPTION 'TEACHER_REPAIR_(?:SCOPE|CHANGED)' USING ERRCODE='PT409'$r$,'g') m
    WHERE p.oid='public.school_teacher_repair_v1(uuid,uuid,text,text,uuid,uuid,jsonb)'::regprocedure;
  IF n<>8 OR (SELECT prosrc FROM pg_proc WHERE oid='public.school_teacher_repair_v1(uuid,uuid,text,text,uuid,uuid,jsonb)'::regprocedure) LIKE '%40001%' THEN RAISE EXCEPTION 'teacher repair patch incomplete'; END IF;
  IF has_function_privilege('anon','public.school_teacher_repair_v1(uuid,uuid,text,text,uuid,uuid,jsonb)','EXECUTE') OR has_function_privilege('service_role','public.school_teacher_repair_v1(uuid,uuid,text,text,uuid,uuid,jsonb)','EXECUTE') OR NOT has_function_privilege('authenticated','public.school_teacher_repair_v1(uuid,uuid,text,text,uuid,uuid,jsonb)','EXECUTE') THEN RAISE EXCEPTION 'teacher repair ACL changed'; END IF;
END $$;
-- Wrong actor is still forbidden, and deterministic missing year is PT409.
BEGIN;
SELECT set_config('request.jwt.claim.sub','',true),set_config('fixture.escola',public.fixture_id(1)::text,true);
DO $$ BEGIN
  BEGIN
    PERFORM public.school_teacher_repair_v1(public.fixture_id(1),public.fixture_id(999),'list');
    RAISE EXCEPTION 'unauthenticated operation succeeded';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM <> 'TEACHER_REPAIR_FORBIDDEN' THEN RAISE; END IF;
  END;
END $$;
SELECT set_config('request.jwt.claim.sub',public.fixture_id(100)::text,true);
DO $$ BEGIN
  BEGIN
    PERFORM public.school_teacher_repair_v1(public.fixture_id(1),public.fixture_id(999),'list');
    RAISE EXCEPTION 'missing year accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN
    IF SQLERRM <> 'TEACHER_REPAIR_SCOPE' THEN RAISE; END IF;
  END;
END $$;
ROLLBACK;
SELECT 'teacher repair PT409 and ACL OK' AS result;
