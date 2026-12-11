\set ON_ERROR_STOP on
-- Tests use SQL claim simulation, not signed JWTs or HTTP.
DO $$ DECLARE n integer;
BEGIN
 SELECT count(*) INTO n FROM pg_policies WHERE schemaname='public'
 AND tablename IN ('planos_aula','configuracoes_escola','configuracoes_pedagogicas','pautas_lote_jobs','pautas_lote_itens')
 AND policyname IN ('pedagogical_direct_insert_fence','pedagogical_direct_update_fence','pedagogical_direct_delete_fence')
 AND permissive='RESTRICTIVE' AND roles=ARRAY['authenticated']::name[];
 IF n<>15 THEN RAISE EXCEPTION 'expected 15 restrictive policies, got %',n; END IF;
 IF EXISTS(SELECT 1 FROM pg_policies WHERE policyname='pedagogical_direct_update_fence' AND (qual IS NULL OR with_check IS NULL)) THEN
  RAISE EXCEPTION 'UPDATE requires USING and WITH CHECK'; END IF;
END $$;
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('test.school','00000000-0000-4000-8000-000000000001',true);
DO $$ DECLARE rel text; actor text; n integer; key text; val uuid;
BEGIN
 FOREACH actor IN ARRAY ARRAY['10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000005','10000000-0000-4000-8000-000000000006'] LOOP
  PERFORM set_config('test.uid',actor,true);
  FOREACH rel IN ARRAY ARRAY['planos_aula','configuracoes_escola','configuracoes_pedagogicas','pautas_lote_itens','pautas_lote_jobs'] LOOP
   EXECUTE format('SELECT count(*) FROM public.%I',rel) INTO n;
   IF n<>1 THEN RAISE EXCEPTION 'academic SELECT changed: % %',actor,rel; END IF;
   key:=CASE WHEN rel='pautas_lote_itens' THEN 'job_id' ELSE 'escola_id' END;
   val:=CASE WHEN key='job_id' THEN '20000000-0000-4000-8000-000000000001'::uuid ELSE '00000000-0000-4000-8000-000000000001'::uuid END;
   BEGIN
    EXECUTE format('INSERT INTO public.%I(%I,payload) VALUES($1,$2)',rel,key) USING val,'forbidden';
    RAISE EXCEPTION 'DP INSERT succeeded: % %',actor,rel;
   EXCEPTION WHEN insufficient_privilege THEN NULL; END;
   EXECUTE format('UPDATE public.%I SET payload=''forbidden''',rel); GET DIAGNOSTICS n=ROW_COUNT;
   IF n<>0 THEN RAISE EXCEPTION 'DP UPDATE succeeded: % %',actor,rel; END IF;
   EXECUTE format('DELETE FROM public.%I',rel); GET DIAGNOSTICS n=ROW_COUNT;
   IF n<>0 THEN RAISE EXCEPTION 'DP DELETE succeeded: % %',actor,rel; END IF;
  END LOOP;
 END LOOP;
END $$;
-- Removing a DP membership must not restore access through a remaining DP profile.
RESET ROLE;
DELETE FROM public.escola_users WHERE user_id='10000000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
SELECT set_config('test.uid','10000000-0000-4000-8000-000000000001',true);
DO $$ DECLARE n integer;
BEGIN
 UPDATE public.planos_aula SET payload='forbidden'; GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>0 THEN RAISE EXCEPTION 'revoked DP membership bypass'; END IF;
END $$;
-- Existing tenant filters still hide the other school's rows and reject reassignment.
DO $$ DECLARE rel text; key text; val uuid;
BEGIN
 PERFORM set_config('test.uid','10000000-0000-4000-8000-000000000002',true);
 FOREACH rel IN ARRAY ARRAY['planos_aula','configuracoes_escola','configuracoes_pedagogicas','pautas_lote_itens','pautas_lote_jobs'] LOOP
  key:=CASE WHEN rel='pautas_lote_itens' THEN 'job_id' ELSE 'escola_id' END;
  val:=CASE WHEN key='job_id' THEN '20000000-0000-4000-8000-000000000002'::uuid ELSE '00000000-0000-4000-8000-000000000002'::uuid END;
  BEGIN
   EXECUTE format('UPDATE public.%I SET %I=$1',rel,key) USING val;
   RAISE EXCEPTION 'cross-tenant reassignment succeeded: %',rel;
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 END LOOP;
END $$;
ROLLBACK;
-- Verify the increment preserves whatever the prior policies allowed to legacy
-- profiles. These deliberately permissive fixtures are NOT product authorization.
BEGIN;
SET LOCAL ROLE authenticated;
DO $$ DECLARE actor text; rel text; n integer; key text; val uuid; inserted uuid;
BEGIN
 FOREACH actor IN ARRAY ARRAY['10000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000005'] LOOP
  PERFORM set_config('test.uid',actor,true);
  PERFORM set_config('test.school',CASE WHEN actor='10000000-0000-4000-8000-000000000005' THEN '00000000-0000-4000-8000-000000000002' ELSE '00000000-0000-4000-8000-000000000001' END,true);
  FOREACH rel IN ARRAY ARRAY['planos_aula','configuracoes_escola','configuracoes_pedagogicas','pautas_lote_itens','pautas_lote_jobs'] LOOP
   key:=CASE WHEN rel='pautas_lote_itens' THEN 'job_id' ELSE 'escola_id' END;
   val:=CASE WHEN key='job_id' THEN CASE WHEN actor='10000000-0000-4000-8000-000000000005' THEN '20000000-0000-4000-8000-000000000002'::uuid ELSE '20000000-0000-4000-8000-000000000001'::uuid END ELSE public.current_tenant_escola_id() END;
   EXECUTE format('INSERT INTO public.%I(%I,payload) VALUES($1,$2) RETURNING id',rel,key) INTO inserted USING val,'legacy';
   EXECUTE format('UPDATE public.%I SET payload=''updated'' WHERE id=$1',rel) USING inserted; GET DIAGNOSTICS n=ROW_COUNT;
   IF n<>1 THEN RAISE EXCEPTION 'legacy UPDATE regressed: % %',actor,rel; END IF;
   EXECUTE format('DELETE FROM public.%I WHERE id=$1',rel) USING inserted; GET DIAGNOSTICS n=ROW_COUNT;
   IF n<>1 THEN RAISE EXCEPTION 'legacy DELETE regressed: % %',actor,rel; END IF;
  END LOOP;
 END LOOP;
END $$;
ROLLBACK;
-- Existing worker DB role keeps its prior bypass behavior; not a worker E2E test.
BEGIN;
SET LOCAL ROLE service_role;
UPDATE public.pautas_lote_jobs SET payload='worker' WHERE id='20000000-0000-4000-8000-000000000001';
DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM public.pautas_lote_jobs WHERE payload='worker') THEN RAISE EXCEPTION 'worker role regression'; END IF; END $$;
ROLLBACK;
SELECT 'PASS: 15 fences; DP DML denied, reads preserved, stale alias, membership removal, tenant reassignment, legacy roles, multi-membership, worker DB role';
