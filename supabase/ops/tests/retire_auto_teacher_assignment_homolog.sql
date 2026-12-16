BEGIN;
-- Run after installing the retirement candidate on a synthetic environment.
DO $test$
BEGIN
  IF (SELECT prosecdef FROM pg_proc WHERE oid='public.auto_assign_school_teachers_by_specialty(uuid)'::regprocedure) THEN
    RAISE EXCEPTION 'Retired RPC remains SECURITY DEFINER';
  END IF;
  BEGIN
    PERFORM public.auto_assign_school_teachers_by_specialty(NULL::uuid);
    RAISE EXCEPTION 'Retired RPC executed as owner';
  EXCEPTION WHEN feature_not_supported THEN NULL;
  END;
  IF NOT has_function_privilege('authenticated','public.school_teacher_proposals_v1(uuid,uuid,uuid)','EXECUTE')
     OR NOT has_function_privilege('authenticated','public.remove_teacher_assignment_atomic(uuid,uuid,uuid,uuid,text,uuid[])','EXECUTE')
     OR NOT has_function_privilege('authenticated','public.assign_professor_turma_disciplina_atomic(uuid,uuid,uuid,uuid,jsonb,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'Manual teacher flow permissions changed';
  END IF;
END;
$test$;
SET LOCAL ROLE anon;
DO $test$
BEGIN
  IF has_function_privilege(current_user,'public.auto_assign_school_teachers_by_specialty(uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'Retired RPC still has EXECUTE';
  END IF;
  BEGIN
    PERFORM public.auto_assign_school_teachers_by_specialty(NULL::uuid);
    RAISE EXCEPTION 'Retired RPC unexpectedly callable';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$test$;
RESET ROLE;
SET LOCAL ROLE authenticated;
DO $test$
BEGIN
  IF has_function_privilege(current_user,'public.auto_assign_school_teachers_by_specialty(uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'Retired RPC still has EXECUTE';
  END IF;
  BEGIN
    PERFORM public.auto_assign_school_teachers_by_specialty(NULL::uuid);
    RAISE EXCEPTION 'Retired RPC unexpectedly callable';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$test$;
RESET ROLE;
SET LOCAL ROLE service_role;
DO $test$
BEGIN
  IF has_function_privilege(current_user,'public.auto_assign_school_teachers_by_specialty(uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'Retired RPC still has EXECUTE';
  END IF;
  BEGIN
    PERFORM public.auto_assign_school_teachers_by_specialty(NULL::uuid);
    RAISE EXCEPTION 'Retired RPC unexpectedly callable';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$test$;
RESET ROLE;
SELECT 'retired_auto_teacher_rpc_acl_pass' AS result;
ROLLBACK;
