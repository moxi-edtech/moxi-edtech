-- Run on the designated isolated homologation database only.
-- Assumes 20261207093613_academic_year_authority_575.sql is installed.
-- For rollback-only rehearsal, run the migration and regression in a single transaction.
BEGIN;
DO $checks$ BEGIN
  IF (SELECT count(*) FROM public.escolas WHERE (id,nome) IN (('4089c237-b2f8-4317-b2d5-8a9db07284af','KLASSE Homologação Alfa'),('bc4c3a28-d60d-43e7-b8f7-24604fe3dfce','KLASSE Homologação Beta')))<>2 THEN RAISE EXCEPTION 'TEST_WRONG_ENVIRONMENT'; END IF;
  IF has_table_privilege('authenticated','public.anos_letivos','INSERT,UPDATE,DELETE,TRUNCATE') OR has_any_column_privilege('authenticated','public.anos_letivos','INSERT,UPDATE') OR has_table_privilege('anon','public.anos_letivos','INSERT,UPDATE,DELETE,TRUNCATE') THEN RAISE EXCEPTION 'TEST_DIRECT_GRANTS'; END IF;
  IF has_function_privilege('authenticated','public.cutover_ano_letivo_v1(uuid,uuid,uuid)','EXECUTE') OR has_function_privilege('authenticated','public.cutover_ano_letivo_v2(uuid,uuid,uuid,text)','EXECUTE') THEN RAISE EXCEPTION 'TEST_LEGACY_GRANTS'; END IF;
END $checks$;
INSERT INTO auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data) VALUES ('70000000-0000-4000-8000-000000000578','authenticated','authenticated','fixture-authority-575@example.invalid','{}','{}');
INSERT INTO auth.sessions(id,user_id,created_at,updated_at,not_after,aal) VALUES ('70000000-0000-4000-8000-000000000580','70000000-0000-4000-8000-000000000578',now(),now(),now()+interval '1 hour','aal1');
INSERT INTO public.escola_users(escola_id,user_id,papel) VALUES ('4089c237-b2f8-4317-b2d5-8a9db07284af','70000000-0000-4000-8000-000000000578','admin'),('bc4c3a28-d60d-43e7-b8f7-24604fe3dfce','70000000-0000-4000-8000-000000000578','admin');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"70000000-0000-4000-8000-000000000578","session_id":"70000000-0000-4000-8000-000000000580","role":"authenticated","app_metadata":{"escola_id":"4089c237-b2f8-4317-b2d5-8a9db07284af"}}',true);
DO $checks$
DECLARE v_period jsonb; v_lock timestamptz:='2027-01-01T00:00:00Z'; v_period_id uuid;
BEGIN
BEGIN INSERT INTO public.anos_letivos(escola_id,ano,data_inicio,data_fim,ativo) VALUES ('4089c237-b2f8-4317-b2d5-8a9db07284af',2025,'2025-09-01','2026-07-31',false); RAISE EXCEPTION 'TEST_DIRECT_INSERT_ACCEPTED'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
BEGIN UPDATE public.anos_letivos SET ativo=false WHERE id='610d003e-3a7e-444e-a7b5-245fc8a8edad'; RAISE EXCEPTION 'TEST_DIRECT_UPDATE_ACCEPTED'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
BEGIN DELETE FROM public.anos_letivos WHERE id='610d003e-3a7e-444e-a7b5-245fc8a8edad'; RAISE EXCEPTION 'TEST_DIRECT_DELETE_ACCEPTED'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
BEGIN TRUNCATE public.anos_letivos; RAISE EXCEPTION 'TEST_DIRECT_TRUNCATE_ACCEPTED'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
BEGIN PERFORM public.setup_active_ano_letivo('4089c237-b2f8-4317-b2d5-8a9db07284af','{"ano":2025,"data_inicio":"2025-09-01","data_fim":"2026-07-31","ativo":false}'::jsonb); RAISE EXCEPTION 'TEST_PAST_ACCEPTED'; EXCEPTION WHEN check_violation THEN NULL; END;
BEGIN PERFORM public.setup_active_ano_letivo('4089c237-b2f8-4317-b2d5-8a9db07284af','{"id":"610d003e-3a7e-444e-a7b5-245fc8a8edad","ano":2026,"data_inicio":"2026-09-01","data_fim":"2027-08-31","ativo":true,"allow_rollback":true}'::jsonb); RAISE EXCEPTION 'TEST_ROLLBACK_ACCEPTED'; EXCEPTION WHEN check_violation THEN NULL; END;
BEGIN PERFORM public.setup_active_ano_letivo('bc4c3a28-d60d-43e7-b8f7-24604fe3dfce','{"id":"fb45935f-5caf-4526-8ec4-ea987f48bd0d","ano":2026,"data_inicio":"2026-09-01","data_fim":"2027-08-31","ativo":true}'::jsonb); RAISE EXCEPTION 'TEST_CROSS_TENANT_ACCEPTED'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
BEGIN PERFORM public.setup_active_ano_letivo('4089c237-b2f8-4317-b2d5-8a9db07284af','{"id":"610d003e-3a7e-444e-a7b5-245fc8a8edad","ano":2026,"data_inicio":"2026-01-01","data_fim":"2027-08-31","ativo":true}'::jsonb); RAISE EXCEPTION 'TEST_DATE_CHANGE_ACCEPTED'; EXCEPTION WHEN check_violation THEN NULL; END;
IF (public.setup_active_ano_letivo('4089c237-b2f8-4317-b2d5-8a9db07284af','{"id":"610d003e-3a7e-444e-a7b5-245fc8a8edad","ano":2026,"data_inicio":"2026-09-01","data_fim":"2027-08-31","ativo":true}'::jsonb)->>'id') IS DISTINCT FROM '610d003e-3a7e-444e-a7b5-245fc8a8edad' THEN RAISE EXCEPTION 'TEST_SETUP_IDEMPOTENCY'; END IF;
SELECT to_jsonb(p),p.id INTO STRICT v_period,v_period_id FROM public.periodos_letivos p WHERE escola_id='4089c237-b2f8-4317-b2d5-8a9db07284af' AND ano_letivo_id='610d003e-3a7e-444e-a7b5-245fc8a8edad' AND numero=1 AND tipo='TRIMESTRE' AND offering_id IS NULL;
BEGIN PERFORM public.upsert_bulk_periodos_letivos('4089c237-b2f8-4317-b2d5-8a9db07284af',jsonb_build_array(v_period || '{"peso":99}'::jsonb)); RAISE EXCEPTION 'TEST_WEIGHT_CHANGE_ACCEPTED'; EXCEPTION WHEN check_violation THEN NULL; END;
BEGIN PERFORM public.upsert_bulk_periodos_letivos('4089c237-b2f8-4317-b2d5-8a9db07284af',jsonb_build_array(v_period || '{"numero":4}'::jsonb)); RAISE EXCEPTION 'TEST_NEW_PERIOD_ACCEPTED'; EXCEPTION WHEN check_violation THEN NULL; END;
PERFORM public.upsert_bulk_periodos_letivos('4089c237-b2f8-4317-b2d5-8a9db07284af',jsonb_build_array(v_period || jsonb_build_object('trava_notas_em',v_lock,'expected_updated_at',v_period->'updated_at','motivo','Teste de prazo académico')));
IF NOT EXISTS (SELECT 1 FROM public.periodos_letivos WHERE id=v_period_id AND trava_notas_em=v_lock AND peso IS NOT DISTINCT FROM (v_period->>'peso')::smallint) THEN RAISE EXCEPTION 'TEST_DEADLINE_FAILED'; END IF;
-- Restore the prior deadline via the same authority before lifecycle scenarios.
PERFORM public.upsert_bulk_periodos_letivos('4089c237-b2f8-4317-b2d5-8a9db07284af',jsonb_build_array(v_period || jsonb_build_object('expected_updated_at',(SELECT updated_at FROM public.periodos_letivos WHERE id=v_period_id),'motivo','Restaurar prazo anterior')));
END $checks$;
RESET ROLE;
UPDATE auth.sessions SET not_after=now()-interval '1 minute' WHERE id='70000000-0000-4000-8000-000000000580';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"70000000-0000-4000-8000-000000000578","session_id":"70000000-0000-4000-8000-000000000580","role":"authenticated","app_metadata":{"escola_id":"4089c237-b2f8-4317-b2d5-8a9db07284af"}}',true);
DO $session_guard$
BEGIN
 IF pg_catalog.to_regprocedure('public.klasse_auth_session_live()') IS NOT NULL THEN
  BEGIN PERFORM public.setup_active_ano_letivo('4089c237-b2f8-4317-b2d5-8a9db07284af','{}'); RAISE EXCEPTION 'TEST_EXPIRED_SESSION_ACCEPTED_0'; EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM <> 'ACADEMIC_SESSION_NOT_LIVE' THEN RAISE; END IF; END;
  BEGIN PERFORM public.aplicar_calendario_med_canonico_v1('4089c237-b2f8-4317-b2d5-8a9db07284af',2026,'[]','[]','[]'); RAISE EXCEPTION 'TEST_EXPIRED_SESSION_ACCEPTED_1'; EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM <> 'ACADEMIC_SESSION_NOT_LIVE' THEN RAISE; END IF; END;
  BEGIN PERFORM public.cutover_ano_letivo_v3('4089c237-b2f8-4317-b2d5-8a9db07284af','610d003e-3a7e-444e-a7b5-245fc8a8edad','610d003e-3a7e-444e-a7b5-245fc8a8edad'); RAISE EXCEPTION 'TEST_EXPIRED_SESSION_ACCEPTED_2'; EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM <> 'ACADEMIC_SESSION_NOT_LIVE' THEN RAISE; END IF; END;
  BEGIN PERFORM public.cutover_ano_letivo_retroativo('4089c237-b2f8-4317-b2d5-8a9db07284af','610d003e-3a7e-444e-a7b5-245fc8a8edad','610d003e-3a7e-444e-a7b5-245fc8a8edad'); RAISE EXCEPTION 'TEST_EXPIRED_SESSION_ACCEPTED_3'; EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM <> 'ACADEMIC_SESSION_NOT_LIVE' THEN RAISE; END IF; END;
  BEGIN PERFORM public.upsert_bulk_periodos_letivos('4089c237-b2f8-4317-b2d5-8a9db07284af','[]'); RAISE EXCEPTION 'TEST_EXPIRED_SESSION_ACCEPTED_4'; EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM <> 'ACADEMIC_SESSION_NOT_LIVE' THEN RAISE; END IF; END;
 END IF;
END $session_guard$;
RESET ROLE;
UPDATE auth.sessions SET not_after=now()+interval '1 hour' WHERE id='70000000-0000-4000-8000-000000000580';
UPDATE public.anos_letivos SET ativo=false WHERE id='610d003e-3a7e-444e-a7b5-245fc8a8edad';
INSERT INTO public.anos_letivos(id,escola_id,ano,data_inicio,data_fim,ativo) VALUES ('70000000-0000-4000-8000-000000000579','4089c237-b2f8-4317-b2d5-8a9db07284af',2025,'2025-09-01','2026-07-31',true);
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"70000000-0000-4000-8000-000000000578","session_id":"70000000-0000-4000-8000-000000000580","role":"authenticated","app_metadata":{"escola_id":"4089c237-b2f8-4317-b2d5-8a9db07284af"}}',true);
DO $checks$ BEGIN
BEGIN PERFORM public.setup_active_ano_letivo('4089c237-b2f8-4317-b2d5-8a9db07284af','{"id":"610d003e-3a7e-444e-a7b5-245fc8a8edad","ano":2026,"data_inicio":"2026-09-01","data_fim":"2027-08-31","ativo":true}'::jsonb); RAISE EXCEPTION 'TEST_SETUP_BYPASS_CUTOVER'; EXCEPTION WHEN check_violation THEN NULL; END;
IF (public.cutover_ano_letivo_v3('4089c237-b2f8-4317-b2d5-8a9db07284af','70000000-0000-4000-8000-000000000579','610d003e-3a7e-444e-a7b5-245fc8a8edad')->>'ok')::boolean IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'TEST_CUTOVER_FAILED'; END IF;
IF NOT EXISTS(SELECT 1 FROM public.anos_letivos WHERE id='610d003e-3a7e-444e-a7b5-245fc8a8edad' AND ativo) OR EXISTS(SELECT 1 FROM public.anos_letivos WHERE id='70000000-0000-4000-8000-000000000579' AND ativo) THEN RAISE EXCEPTION 'TEST_CUTOVER_POINTER'; END IF;
BEGIN PERFORM public.cutover_ano_letivo_v3('4089c237-b2f8-4317-b2d5-8a9db07284af','70000000-0000-4000-8000-000000000579','610d003e-3a7e-444e-a7b5-245fc8a8edad'); RAISE EXCEPTION 'TEST_STALE_CUTOVER_ACCEPTED'; EXCEPTION WHEN check_violation THEN NULL; END;
END $checks$;
RESET ROLE;
-- Reuse the same prepared target in the assisted transition path.
UPDATE public.anos_letivos SET ativo=false WHERE id='610d003e-3a7e-444e-a7b5-245fc8a8edad';
UPDATE public.anos_letivos SET ativo=true WHERE id='70000000-0000-4000-8000-000000000579';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"70000000-0000-4000-8000-000000000578","session_id":"70000000-0000-4000-8000-000000000580","role":"authenticated","app_metadata":{"escola_id":"4089c237-b2f8-4317-b2d5-8a9db07284af"}}',true);
DO $checks$ BEGIN
IF (public.cutover_ano_letivo_retroativo('4089c237-b2f8-4317-b2d5-8a9db07284af','70000000-0000-4000-8000-000000000579','610d003e-3a7e-444e-a7b5-245fc8a8edad')->>'ok')::boolean IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'TEST_RETRO_CUTOVER_FAILED'; END IF;
IF NOT EXISTS (SELECT 1 FROM public.anos_letivos WHERE id='70000000-0000-4000-8000-000000000579' AND NOT ativo AND arquivado_com_pendencias AND arquivado_em IS NOT NULL) OR NOT EXISTS(SELECT 1 FROM public.anos_letivos WHERE id='610d003e-3a7e-444e-a7b5-245fc8a8edad' AND ativo) THEN RAISE EXCEPTION 'TEST_RETRO_POINTER'; END IF;
END $checks$;
RESET ROLE;
DO $checks$ BEGIN IF NOT EXISTS(SELECT 1 FROM public.anos_letivos WHERE id='fb45935f-5caf-4526-8ec4-ea987f48bd0d' AND ativo) THEN RAISE EXCEPTION 'TEST_BETA_CHANGED'; END IF; END $checks$;
UPDATE public.escolas SET onboarding_finalizado=false WHERE id='bc4c3a28-d60d-43e7-b8f7-24604fe3dfce';
UPDATE public.anos_letivos SET ativo=false WHERE id='fb45935f-5caf-4526-8ec4-ea987f48bd0d';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"70000000-0000-4000-8000-000000000578","session_id":"70000000-0000-4000-8000-000000000580","role":"authenticated","app_metadata":{"escola_id":"bc4c3a28-d60d-43e7-b8f7-24604fe3dfce"}}',true);
DO $checks$
DECLARE v_terms jsonb; v_result jsonb;
BEGIN
 SELECT jsonb_agg(jsonb_build_object('numero',numero,'tipo',tipo,'data_inicio',data_inicio,'data_fim',data_fim,'peso',peso,'source_template_id',source_template_id,'source_item_id',source_item_id,'source_version',source_version) ORDER BY numero) INTO v_terms FROM public.periodos_letivos WHERE escola_id='bc4c3a28-d60d-43e7-b8f7-24604fe3dfce' AND ano_letivo_id='fb45935f-5caf-4526-8ec4-ea987f48bd0d';
 v_result := public.aplicar_calendario_med_canonico_v1('bc4c3a28-d60d-43e7-b8f7-24604fe3dfce',2026,v_terms,'[]','[]');
 IF v_result->>'target_id' IS DISTINCT FROM 'fb45935f-5caf-4526-8ec4-ea987f48bd0d' OR v_result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'TEST_MED_PREPARE_REUSE_FAILED'; END IF;
 v_result := public.setup_active_ano_letivo('bc4c3a28-d60d-43e7-b8f7-24604fe3dfce','{"id":"fb45935f-5caf-4526-8ec4-ea987f48bd0d","ano":2026,"data_inicio":"2026-09-01","data_fim":"2027-08-31","ativo":true}'::jsonb);
 IF v_result->>'ativo' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'TEST_FIRST_ACTIVATION_FAILED'; END IF;
END $checks$;
RESET ROLE;
ROLLBACK;
SELECT 'year authority, period deadlines, both cutovers, MED reuse, first activation, rollback' test, NOT EXISTS(SELECT 1 FROM auth.users WHERE id='70000000-0000-4000-8000-000000000578') AND NOT EXISTS(SELECT 1 FROM public.anos_letivos WHERE id='70000000-0000-4000-8000-000000000579') AS passed;
