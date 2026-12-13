SELECT set_config('test.actor','10000000-0000-4000-8000-000000000001',false),set_config('test.sid','11000000-0000-4000-8000-000000000001',false),set_config('test.school','00000000-0000-4000-8000-000000000001',false);
SET ROLE authenticated;
DO $$ DECLARE s uuid:='00000000-0000-4000-8000-000000000001'; j jsonb; c uuid; BEGIN
 j:=public.klasse_pedagogical_structure_page_v1(s,'classes',NULL,NULL,1);
 IF jsonb_array_length(j->'data')<>1 OR j->'data'->0->>'id'<>'40000000-0000-4000-8000-000000000001' OR j::text LIKE '%PRIVATE%' OR j->>'next_cursor' IS NULL THEN RAISE EXCEPTION 'first page invalid %',j; END IF;
 c:=(j->>'next_cursor')::uuid;
 j:=public.klasse_pedagogical_structure_page_v1(s,'classes',NULL,c,1);
 IF jsonb_array_length(j->'data')<>1 OR j->'data'->0->>'id'<>'40000000-0000-4000-8000-000000000003' OR j->>'next_cursor' IS NOT NULL THEN RAISE EXCEPTION 'last page invalid %',j; END IF;
 j:=public.klasse_pedagogical_structure_page_v1(s,'courses',NULL,NULL,50);
 IF jsonb_array_length(j->'data')<>1 OR j::text LIKE '%PRIVATE%' OR j->'data'->0 ? 'professor_id' THEN RAISE EXCEPTION 'course projection invalid %',j; END IF;
 BEGIN PERFORM public.klasse_pedagogical_structure_page_v1('00000000-0000-4000-8000-000000000002','classes',NULL,NULL,50); RAISE EXCEPTION 'foreign school accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.klasse_pedagogical_structure_page_v1(s,'classes','30000000-0000-4000-8000-000000000002',NULL,50); RAISE EXCEPTION 'foreign course accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.klasse_pedagogical_structure_page_v1(s,'classes',NULL,NULL,51); RAISE EXCEPTION 'unbounded limit accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 IF has_table_privilege(current_user,'public.classes','INSERT,UPDATE,DELETE') THEN RAISE EXCEPTION 'direct write broadened'; END IF;
END $$;
RESET ROLE;
UPDATE klasse_presence_private.institutional_staff_rollout SET enabled=false;
SET ROLE authenticated;
DO $$ BEGIN
 BEGIN PERFORM public.klasse_pedagogical_structure_page_v1('00000000-0000-4000-8000-000000000001','classes',NULL,NULL,50); RAISE EXCEPTION 'disabled gate accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
UPDATE klasse_presence_private.institutional_staff_rollout SET enabled=true;
SELECT 'PASS: restricted catalogue RLS, exact authority, bounded cursor, school/year/course scope, minimal projection and disabled gate denial';
