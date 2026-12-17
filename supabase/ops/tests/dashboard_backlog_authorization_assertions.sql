\set ON_ERROR_STOP on
SET ROLE authenticated;
SET test.school='00000000-0000-4000-8000-000000000001';
SET test.actor='10000000-0000-4000-8000-000000000001';
SET test.live='yes';
DO $$
BEGIN
 IF (SELECT array_agg(user_id) FROM public.get_users_by_role('00000000-0000-4000-8000-000000000001',ARRAY['professor']::public.user_role[]))
 IS DISTINCT FROM ARRAY['10000000-0000-4000-8000-000000000002'::uuid] THEN RAISE EXCEPTION 'DP scope failed'; END IF;
 BEGIN PERFORM public.get_users_by_role('00000000-0000-4000-8000-000000000002',ARRAY['professor']::public.user_role[]); RAISE EXCEPTION 'foreign school allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.get_users_by_role('00000000-0000-4000-8000-000000000001',ARRAY['financeiro']::public.user_role[]); RAISE EXCEPTION 'finance recipient allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SET test.actor='10000000-0000-4000-8000-000000000006';
DO $$ BEGIN
 BEGIN PERFORM public.get_users_by_role('00000000-0000-4000-8000-000000000001',ARRAY['professor']::public.user_role[]); RAISE EXCEPTION 'student recipient lookup allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SET test.actor='10000000-0000-4000-8000-000000000002';
DO $$ BEGIN
 IF (SELECT count(*) FROM public.get_users_by_role('00000000-0000-4000-8000-000000000001',ARRAY['secretaria']::public.user_role[]))<>1 THEN RAISE EXCEPTION 'teacher notification broken'; END IF;
 BEGIN PERFORM public.get_users_by_role('00000000-0000-4000-8000-000000000001',ARRAY['professor']::public.user_role[]); RAISE EXCEPTION 'teacher enumeration allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SET test.live='no';
DO $$ BEGIN
 BEGIN PERFORM public.get_users_by_role('00000000-0000-4000-8000-000000000001',ARRAY['secretaria']::public.user_role[]); RAISE EXCEPTION 'revoked session allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SET test.live='yes';
RESET ROLE;
DO $$ BEGIN
 IF has_table_privilege('authenticated','public.idempotency_keys','DELETE') THEN RAISE EXCEPTION 'DELETE widened'; END IF;
 IF has_function_privilege('anon','public.get_users_by_role(uuid,public.user_role[])','EXECUTE') THEN RAISE EXCEPTION 'anonymous EXECUTE widened'; END IF;
END $$;
-- Atomic grade requests are tested against the canonical migration by portal-professor-write-guards.
SELECT 'PASS recipient scope, live session, ACL' AS evidence;
