-- Disposable authenticated-contract test. Load all four candidates in one
-- isolated transaction, with a real test session/actor created by the fixture.
-- This test does NOT create sessions or grant capabilities.
DO $test$
BEGIN
 IF has_function_privilege('anon','public.horario_slots_save_revision_v1(uuid,jsonb,jsonb,boolean,boolean)','EXECUTE') THEN
  RAISE EXCEPTION 'anon grant'; END IF;
 IF has_function_privilege('service_role','public.horario_slots_save_revision_v1(uuid,jsonb,jsonb,boolean,boolean)','EXECUTE') THEN
  RAISE EXCEPTION 'service role grant'; END IF;
 BEGIN
  PERFORM public.horario_slots_save_revision_v1(gen_random_uuid(),'[]',NULL,false,false);
  RAISE EXCEPTION 'unauthenticated allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $test$;
