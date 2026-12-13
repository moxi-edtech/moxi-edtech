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
-- Explicit wrapper parameters select the new overload.
CREATE TEMP TABLE fixture_result(result jsonb);
INSERT INTO fixture_result SELECT public.lancar_notas_batch('00000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000001',1,'MAC','[{"aluno_id":"70000000-0000-4000-8000-000000000001","matricula_id":"70000000-0000-4000-8000-000000000002","valor":10,"expected":null}]',false,'20000000-0000-4000-8000-000000000001',repeat('a',64));
INSERT INTO fixture_result SELECT public.lancar_notas_batch('00000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000001',1,'MAC','[{"aluno_id":"70000000-0000-4000-8000-000000000001","matricula_id":"70000000-0000-4000-8000-000000000002","valor":10,"expected":null}]',false,'20000000-0000-4000-8000-000000000001',repeat('a',64));
DO $$ BEGIN
 IF (SELECT count(DISTINCT result) FROM fixture_result)<>1 THEN RAISE EXCEPTION 'retry result changed'; END IF;
 IF (SELECT count(*) FROM public.idempotency_keys)<>0 THEN RAISE EXCEPTION 'reserved result exposed'; END IF;
 BEGIN INSERT INTO public.idempotency_keys VALUES('00000000-0000-4000-8000-000000000001','professor_notas_atomic_v1',repeat('b',64),'{}'); RAISE EXCEPTION 'reserved write allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SET test.fail='yes';
DO $$ BEGIN
 BEGIN
 PERFORM public.lancar_notas_batch('00000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000001',1,'MAC','[{"aluno_id":"70000000-0000-4000-8000-000000000001","matricula_id":"70000000-0000-4000-8000-000000000002","valor":10,"expected":null}]',false,'20000000-0000-4000-8000-000000000001',repeat('b',64));
 RAISE EXCEPTION 'expected failure';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'FIXTURE_WRITER_FAILED' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM public.fixture_grade_writes)<>1 OR (SELECT count(*) FROM public.idempotency_keys)<>1 THEN RAISE EXCEPTION 'atomic rollback/retry failed'; END IF;
 IF has_table_privilege('authenticated','public.idempotency_keys','DELETE') THEN RAISE EXCEPTION 'DELETE widened'; END IF;
 IF has_function_privilege('anon','public.get_users_by_role(uuid,public.user_role[])','EXECUTE') THEN RAISE EXCEPTION 'anonymous EXECUTE widened'; END IF;
END $$;
SET ROLE authenticated;
SET test.fail='no';
SET test.actor='10000000-0000-4000-8000-000000000003';
DO $$ BEGIN
 BEGIN
 PERFORM public.lancar_notas_batch('00000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000001',1,'MAC','[{"aluno_id":"70000000-0000-4000-8000-000000000001","matricula_id":"70000000-0000-4000-8000-000000000002","valor":10,"expected":null}]',false,'20000000-0000-4000-8000-000000000001',repeat('a',64));
 RAISE EXCEPTION 'other teacher replay allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SELECT 'PASS recipient scope; grade orchestration rollback, replay, ACL and actor isolation' AS evidence;
