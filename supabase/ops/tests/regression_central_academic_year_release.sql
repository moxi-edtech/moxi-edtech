-- Isolated homologation only. Apply candidate in the SAME rollback transaction.
BEGIN;
DO $$ BEGIN
 IF (SELECT count(*) FROM public.escolas WHERE (id,nome) IN
 (('4089c237-b2f8-4317-b2d5-8a9db07284af','KLASSE Homologação Alfa'),('bc4c3a28-d60d-43e7-b8f7-24604fe3dfce','KLASSE Homologação Beta')))<>2 THEN
  RAISE EXCEPTION 'TEST_WRONG_ENVIRONMENT';
 END IF;
END $$;
INSERT INTO auth.users(id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data) VALUES
('70000000-0000-4000-8000-000000000604','authenticated','authenticated','release-local@example.invalid',now(),'{}','{}'),
('70000000-0000-4000-8000-000000000605','authenticated','authenticated','release-central@example.invalid',now(),'{}','{}');
INSERT INTO auth.sessions(id,user_id,created_at,updated_at,not_after,aal) VALUES
('70000000-0000-4000-8000-000000000606','70000000-0000-4000-8000-000000000604',now(),now(),now()+interval '1 hour','aal1'),
('70000000-0000-4000-8000-000000000607','70000000-0000-4000-8000-000000000605',now(),now(),now()+interval '1 hour','aal1');
INSERT INTO public.profiles(user_id,nome,role) VALUES
('70000000-0000-4000-8000-000000000605','Synthetic central','super_admin') ON CONFLICT(user_id) DO UPDATE SET role='super_admin';
INSERT INTO public.escola_users(escola_id,user_id,papel) VALUES
('4089c237-b2f8-4317-b2d5-8a9db07284af','70000000-0000-4000-8000-000000000604','admin'),
('bc4c3a28-d60d-43e7-b8f7-24604fe3dfce','70000000-0000-4000-8000-000000000604','admin');
UPDATE public.anos_letivos SET ativo=false WHERE id='610d003e-3a7e-444e-a7b5-245fc8a8edad';
INSERT INTO public.anos_letivos(id,escola_id,ano,data_inicio,data_fim,ativo) VALUES
('70000000-0000-4000-8000-000000000608','4089c237-b2f8-4317-b2d5-8a9db07284af',2025,'2025-09-01','2026-07-31',true);

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"70000000-0000-4000-8000-000000000604","session_id":"70000000-0000-4000-8000-000000000606","role":"authenticated","app_metadata":{"escola_id":"4089c237-b2f8-4317-b2d5-8a9db07284af"}}',true);
DO $$ BEGIN
 IF public.academic_year_transition_is_released('4089c237-b2f8-4317-b2d5-8a9db07284af',2026,'70000000-0000-4000-8000-000000000608') THEN RAISE EXCEPTION 'TEST_UNRELEASED_READ'; END IF;
 BEGIN PERFORM public.release_academic_year_transition('4089c237-b2f8-4317-b2d5-8a9db07284af',2026,'Forbidden local release'); RAISE EXCEPTION 'TEST_LOCAL_SELF_APPROVAL'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.cutover_ano_letivo_v3('4089c237-b2f8-4317-b2d5-8a9db07284af','70000000-0000-4000-8000-000000000608','610d003e-3a7e-444e-a7b5-245fc8a8edad'); RAISE EXCEPTION 'TEST_UNRELEASED_STANDARD'; EXCEPTION WHEN check_violation THEN IF SQLERRM<>'ACADEMIC_YEAR_RELEASE_REQUIRED' THEN RAISE; END IF; END;
 BEGIN PERFORM public.cutover_ano_letivo_retroativo('4089c237-b2f8-4317-b2d5-8a9db07284af','70000000-0000-4000-8000-000000000608','610d003e-3a7e-444e-a7b5-245fc8a8edad'); RAISE EXCEPTION 'TEST_UNRELEASED_RETRO'; EXCEPTION WHEN check_violation THEN IF SQLERRM<>'ACADEMIC_YEAR_RELEASE_REQUIRED' THEN RAISE; END IF; END;
 IF NOT EXISTS(SELECT 1 FROM public.anos_letivos WHERE id='70000000-0000-4000-8000-000000000608' AND ativo) THEN RAISE EXCEPTION 'TEST_DENIED_TRANSITION_MUTATED'; END IF;
END $$;

SELECT set_config('request.jwt.claims','{"sub":"70000000-0000-4000-8000-000000000605","session_id":"70000000-0000-4000-8000-000000000607","role":"authenticated"}',true);
DO $$ DECLARE r jsonb; BEGIN
 BEGIN PERFORM public.release_academic_year_transition('4089c237-b2f8-4317-b2d5-8a9db07284af',2027,'Wrong target year'); RAISE EXCEPTION 'TEST_SKIPPED_YEAR'; EXCEPTION WHEN check_violation THEN NULL; END;
 r:=public.release_academic_year_transition('4089c237-b2f8-4317-b2d5-8a9db07284af',2026,'Authorize synthetic transition');
 IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'TEST_CENTRAL_RELEASE_FAILED'; END IF;
 r:=public.release_academic_year_transition('4089c237-b2f8-4317-b2d5-8a9db07284af',2026,'Authorize synthetic transition');
 IF r->>'already_released' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'TEST_RELEASE_RETRY'; END IF;
END $$;
SELECT set_config('request.jwt.claims','{"sub":"70000000-0000-4000-8000-000000000604","session_id":"70000000-0000-4000-8000-000000000606","role":"authenticated","app_metadata":{"escola_id":"4089c237-b2f8-4317-b2d5-8a9db07284af"}}',true);
DO $$ BEGIN
 IF NOT public.academic_year_transition_is_released('4089c237-b2f8-4317-b2d5-8a9db07284af',2026,'70000000-0000-4000-8000-000000000608') THEN RAISE EXCEPTION 'TEST_RELEASE_NOT_VISIBLE'; END IF;
 IF public.academic_year_transition_is_released('bc4c3a28-d60d-43e7-b8f7-24604fe3dfce',2026,'70000000-0000-4000-8000-000000000608') OR public.academic_year_transition_is_released('4089c237-b2f8-4317-b2d5-8a9db07284af',2026,NULL) THEN RAISE EXCEPTION 'TEST_RELEASE_WRONG_SCOPE'; END IF;
 IF (public.cutover_ano_letivo_v3('4089c237-b2f8-4317-b2d5-8a9db07284af','70000000-0000-4000-8000-000000000608','610d003e-3a7e-444e-a7b5-245fc8a8edad')->>'ok') IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'TEST_APPROVED_STANDARD_FAILED'; END IF;
 BEGIN PERFORM public.cutover_ano_letivo_v3('4089c237-b2f8-4317-b2d5-8a9db07284af','70000000-0000-4000-8000-000000000608','610d003e-3a7e-444e-a7b5-245fc8a8edad'); RAISE EXCEPTION 'TEST_STALE_REPLAY'; EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claims','{}',true);
UPDATE public.anos_letivos SET ativo=false WHERE id='610d003e-3a7e-444e-a7b5-245fc8a8edad';
UPDATE public.anos_letivos SET ativo=true WHERE id='70000000-0000-4000-8000-000000000608';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"70000000-0000-4000-8000-000000000604","session_id":"70000000-0000-4000-8000-000000000606","role":"authenticated","app_metadata":{"escola_id":"4089c237-b2f8-4317-b2d5-8a9db07284af"}}',true);
DO $$ BEGIN
 IF (public.cutover_ano_letivo_retroativo('4089c237-b2f8-4317-b2d5-8a9db07284af','70000000-0000-4000-8000-000000000608','610d003e-3a7e-444e-a7b5-245fc8a8edad')->>'ok') IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'TEST_APPROVED_RETRO_FAILED'; END IF;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claims','{}',true);
UPDATE public.escolas SET onboarding_finalizado=false WHERE id='bc4c3a28-d60d-43e7-b8f7-24604fe3dfce';
UPDATE public.anos_letivos SET ativo=false WHERE id='fb45935f-5caf-4526-8ec4-ea987f48bd0d';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"70000000-0000-4000-8000-000000000604","session_id":"70000000-0000-4000-8000-000000000606","role":"authenticated","app_metadata":{"escola_id":"bc4c3a28-d60d-43e7-b8f7-24604fe3dfce"}}',true);
DO $$ BEGIN
 BEGIN PERFORM public.setup_active_ano_letivo('bc4c3a28-d60d-43e7-b8f7-24604fe3dfce','{"id":"fb45935f-5caf-4526-8ec4-ea987f48bd0d","ano":2026,"data_inicio":"2026-09-01","data_fim":"2027-08-31","ativo":true}'); RAISE EXCEPTION 'TEST_UNRELEASED_INITIAL'; EXCEPTION WHEN check_violation THEN IF SQLERRM<>'ACADEMIC_YEAR_RELEASE_REQUIRED' THEN RAISE; END IF; END;
END $$;
SELECT set_config('request.jwt.claims','{"sub":"70000000-0000-4000-8000-000000000605","session_id":"70000000-0000-4000-8000-000000000607","role":"authenticated"}',true);
SELECT public.release_academic_year_transition('bc4c3a28-d60d-43e7-b8f7-24604fe3dfce',2026,'Authorize synthetic initial year');
SELECT set_config('request.jwt.claims','{"sub":"70000000-0000-4000-8000-000000000604","session_id":"70000000-0000-4000-8000-000000000606","role":"authenticated","app_metadata":{"escola_id":"bc4c3a28-d60d-43e7-b8f7-24604fe3dfce"}}',true);
DO $$ BEGIN
 IF (public.setup_active_ano_letivo('bc4c3a28-d60d-43e7-b8f7-24604fe3dfce','{"id":"fb45935f-5caf-4526-8ec4-ea987f48bd0d","ano":2026,"data_inicio":"2026-09-01","data_fim":"2027-08-31","ativo":true}')->>'ativo') IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'TEST_APPROVED_INITIAL_FAILED'; END IF;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claims','{}',true);
-- A centrally provisioned school must still bootstrap its active year and
-- official periods without any additional local release.
INSERT INTO public.escolas(id,nome,slug,login_sigla,nif,status) VALUES ('70000000-0000-4000-8000-000000000609','Synthetic School','cal-release-school','SYNCR','998765433','ativa');
INSERT INTO public.onboarding_requests(id,escola_nome,escola_nif,ano_letivo,status,tracking_token,classes,turmas,financeiro,condicoes_publicadas) VALUES ('70000000-0000-4000-8000-000000000610','Synthetic School','998765433','2026','em_configuracao','cal-release-610','[]','{}','{"plano_interesse":"essencial","mensalidade_kz":80000,"trial_days":15,"taxa_ativacao":50000}','{"plano":"profissional","mensalidade_kz":40000,"dias_teste":0,"taxa_ativacao_kz":0}');
UPDATE public.onboarding_steps SET status='concluido',completed_at=now() WHERE onboarding_id='70000000-0000-4000-8000-000000000610';
INSERT INTO public.onboarding_steps(onboarding_id,step_code,title,status,owner_type) SELECT '70000000-0000-4000-8000-000000000610','fixture_calendar','Synthetic step','concluido','klasse' WHERE NOT EXISTS (SELECT 1 FROM public.onboarding_steps WHERE onboarding_id='70000000-0000-4000-8000-000000000610');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"70000000-0000-4000-8000-000000000605","session_id":"70000000-0000-4000-8000-000000000607","role":"authenticated"}',true);
UPDATE public.onboarding_requests SET estrutura_conferida_em=now() WHERE id='70000000-0000-4000-8000-000000000610';
DO $$ DECLARE a jsonb; b jsonb; BEGIN
 a:=public.provisionar_escola_from_onboarding('70000000-0000-4000-8000-000000000610','70000000-0000-4000-8000-000000000609','70000000-0000-4000-8000-000000000605');
 b:=public.provisionar_escola_from_onboarding('70000000-0000-4000-8000-000000000610','70000000-0000-4000-8000-000000000609','70000000-0000-4000-8000-000000000605');
 IF a->>'ok' IS DISTINCT FROM 'true' OR b->>'already_provisioned' IS DISTINCT FROM 'true' OR a->>'ano_letivo_id' IS DISTINCT FROM b->>'ano_letivo_id' THEN RAISE EXCEPTION 'PROVISION_RETRY_FAILED'; END IF;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claims','{}',true);
DO $$ BEGIN
 IF (SELECT count(*) FROM public.anos_letivos y JOIN public.calendarios_oficiais_anos c ON c.ano_base=y.ano WHERE y.escola_id='70000000-0000-4000-8000-000000000609' AND y.ativo AND y.data_inicio=c.data_inicio AND y.data_fim=c.data_fim)<>1 THEN RAISE EXCEPTION 'CANONICAL_YEAR_FAILED'; END IF;
 IF (SELECT count(*) FROM public.periodos_letivos WHERE escola_id='70000000-0000-4000-8000-000000000609' AND tipo='TRIMESTRE' AND source_template_id IS NOT NULL AND source_item_id IS NOT NULL)<>3 THEN RAISE EXCEPTION 'CANONICAL_PERIODS_FAILED'; END IF;
 IF (SELECT count(*) FROM public.assinaturas WHERE escola_id='70000000-0000-4000-8000-000000000609')<>1 THEN RAISE EXCEPTION 'SUBSCRIPTION_FAILED'; END IF;
END $$;
ROLLBACK;
SELECT 'central release, unauthorized and authorized cutovers, initial activation, central provision and retry' AS test,
NOT EXISTS(SELECT 1 FROM auth.users WHERE id='70000000-0000-4000-8000-000000000604') AND NOT EXISTS(SELECT 1 FROM public.escolas WHERE id='70000000-0000-4000-8000-000000000609') AS passed;
