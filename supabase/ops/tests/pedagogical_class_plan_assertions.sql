SELECT set_config('test.actor','10000000-0000-4000-8000-000000000001',false),set_config('test.sid','11000000-0000-4000-8000-000000000001',false),set_config('test.school','00000000-0000-4000-8000-000000000001',false);
SET ROLE authenticated;
DO $$ DECLARE s uuid:='00000000-0000-4000-8000-000000000001'; BEGIN
 BEGIN PERFORM public.school_next_year_class_plan(s,2027); RAISE EXCEPTION 'partial polo read'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.school_next_year_class_plan(s,2027,0,'[]'); RAISE EXCEPTION 'partial polo write'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF has_table_privilege(current_user,'public.school_next_year_class_plans','SELECT,INSERT,UPDATE,DELETE') OR has_function_privilege(current_user,'klasse_private.pedagogical_class_plan_allowed(uuid,integer)','EXECUTE') THEN RAISE EXCEPTION 'private ACL widened'; END IF;
END $$;
RESET ROLE;
INSERT INTO public.escola_user_polos VALUES ('00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000002');
SET ROLE authenticated;
DO $$ DECLARE s uuid:='00000000-0000-4000-8000-000000000001'; rows jsonb:='[{"classe_id":"40000000-0000-4000-8000-000000000001","nome":"10 A","turno":"Manhã","sala":"","vagas":30}]'; r jsonb;
BEGIN
 r:=public.school_next_year_class_plan(s,2027); IF r->>'rev' IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'empty draft invalid'; END IF;
 BEGIN PERFORM public.school_next_year_class_plan('00000000-0000-4000-8000-000000000002',2027); RAISE EXCEPTION 'cross school read'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.school_next_year_class_plan(s,2028); RAISE EXCEPTION 'wrong year'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.school_next_year_class_plan(s,2027,0,jsonb_set(rows,'{0,classe_id}','"40000000-0000-4000-8000-000000000002"')); RAISE EXCEPTION 'foreign class'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.school_next_year_class_plan(s,2027,0,rows||rows); RAISE EXCEPTION 'duplicate class'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.school_next_year_class_plan(s,2027,0,jsonb_set(rows,'{0,vagas}','0')); RAISE EXCEPTION 'invalid capacity'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 PERFORM set_config('test.rotation','true',true);
 BEGIN PERFORM public.school_next_year_class_plan(s,2027); RAISE EXCEPTION 'rotation bypass'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('test.rotation','false',true);
 r:=public.school_next_year_class_plan(s,2027,0,rows); IF r->>'rev' IS DISTINCT FROM '1' THEN RAISE EXCEPTION 'draft save failed'; END IF;
 BEGIN PERFORM public.school_next_year_class_plan(s,2027,0,rows); RAISE EXCEPTION 'stale create'; EXCEPTION WHEN serialization_failure THEN NULL; END;
END $$;
RESET ROLE;
INSERT INTO public.turmas VALUES ('60000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000002',2027);
SET ROLE authenticated;
DO $$ BEGIN
 BEGIN PERFORM public.school_next_year_class_plan('00000000-0000-4000-8000-000000000001',2027); RAISE EXCEPTION 'unallocated destination accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
INSERT INTO public.escola_turma_polos VALUES ('00000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000002',2027,'50000000-0000-4000-8000-000000000002');
-- A legacy orphan with a matching numeric year must not disappear from scope.
INSERT INTO public.turmas VALUES ('60000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000001',NULL,NULL,2027);
SET ROLE authenticated;
DO $$ BEGIN
 BEGIN PERFORM public.school_next_year_class_plan('00000000-0000-4000-8000-000000000001',2027); RAISE EXCEPTION 'orphan destination accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
DELETE FROM public.turmas WHERE id='60000000-0000-4000-8000-000000000003';
UPDATE klasse_presence_private.institutional_staff_rollout SET enabled=false;
SET ROLE authenticated;
DO $$ BEGIN
 BEGIN PERFORM public.school_next_year_class_plan('00000000-0000-4000-8000-000000000001',2027); RAISE EXCEPTION 'disabled gate accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
UPDATE klasse_presence_private.institutional_staff_rollout SET enabled=true;
SELECT 'PASS: exact canonical writer, scope, tenant, class, invalid payload, rotation, stale revision, unallocated destination, disabled gate';
