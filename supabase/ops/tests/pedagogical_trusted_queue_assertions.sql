BEGIN;
INSERT INTO auth.users(id) VALUES('10000000-0000-4000-8000-000000000009');
INSERT INTO public.profiles(user_id,role) VALUES('10000000-0000-4000-8000-000000000009','diretor_pedagogico');
INSERT INTO public.escola_users VALUES('00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000009','k12','diretor_pedagogico');
INSERT INTO auth.sessions(id,user_id) VALUES('10000000-0000-4000-8000-000000000099','10000000-0000-4000-8000-000000000009');
INSERT INTO klasse_presence_private.institutional_staff_rollout(school_id,enabled) VALUES('00000000-0000-4000-8000-000000000001',true);
-- Exercise the pre-MED branch here; verified MED/window semantics have a separate
-- canonical suite. The closing writer and its RLS boundary are the actual bodies.
UPDATE public.anos_letivos SET ano=2025,data_inicio=DATE '2025-09-01',data_fim=DATE '2026-08-31';
UPDATE public.turmas SET ano_letivo=2025;
UPDATE public.matriculas SET ano_letivo=2025;
UPDATE public.periodos_letivos SET data_inicio=DATE '2025-09-01',data_fim=DATE '2025-12-01';
INSERT INTO auth.sessions(id,user_id) VALUES('10000000-0000-4000-8000-000000000098','10000000-0000-4000-8000-000000000003');
-- The existing fixture denies one polo. Verify the negative, then explicitly
-- switch the test-only polo double to a school-wide actor for the happy path.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000009',true),set_config('test.sid','10000000-0000-4000-8000-000000000099',true),set_config('test.school','00000000-0000-4000-8000-000000000001',true);
DO $$ BEGIN
 BEGIN PERFORM public.klasse_pedagogical_closure_reserve_v1('00000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','fechar_ano',NULL,'{}',NULL);
 RAISE EXCEPTION 'partial polo reserved school close'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
CREATE OR REPLACE FUNCTION cc_security.allowed_turma(uuid,uuid,integer) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
-- Synthetic RLS matches the school-wide actor for this positive scenario.
ALTER POLICY fixture_campus_scope ON public.turmas USING(true);
INSERT INTO public.turmas(id,escola_id,ano_letivo_id,session_id,ano_letivo,classe_id,curso_id,status_validacao)
SELECT '80000000-0000-4000-8000-000000000099',escola_id,ano_letivo_id,session_id,ano_letivo,classe_id,curso_id,'arquivado'
FROM public.turmas WHERE id='80000000-0000-4000-8000-000000000001';
UPDATE public.turmas SET status_validacao='arquivado' WHERE id='80000000-0000-4000-8000-000000000003';
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 IF klasse_private.pedagogical_closure_scope('00000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',NULL,NULL)
 THEN RAISE EXCEPTION 'archived class with enrollment skipped'; END IF;
END $$;
RESET ROLE;
UPDATE public.turmas SET status_validacao='ativo' WHERE id='80000000-0000-4000-8000-000000000003';
SET LOCAL ROLE authenticated;
DO $test$
DECLARE a uuid:='00000000-0000-4000-8000-000000000001'; y uuid:='20000000-0000-4000-8000-000000000001'; t uuid:='80000000-0000-4000-8000-000000000001'; p uuid; v jsonb; run uuid;
BEGIN
 SELECT id INTO p FROM public.periodos_letivos WHERE escola_id=a AND ano_letivo_id=y AND numero=1;
 IF NOT klasse_private.pedagogical_closure_scope(a,y,NULL,NULL) THEN RAISE EXCEPTION 'empty archived class blocks school close'; END IF;
 IF klasse_private.pedagogical_closure_scope(a,y,ARRAY['80000000-0000-4000-8000-000000000099']::uuid[],NULL)
 THEN RAISE EXCEPTION 'explicit archived class accepted'; END IF;
 BEGIN PERFORM public.klasse_pedagogical_closure_reserve_v1(a,y,'fechar_ano',NULL,ARRAY[t],NULL);
 RAISE EXCEPTION 'partial year reserved'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.klasse_pedagogical_closure_reserve_v1('00000000-0000-4000-8000-000000000002',y,'fechar_ano',NULL,'{}',NULL);
 RAISE EXCEPTION 'foreign tenant reserved'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 v:=public.klasse_pedagogical_closure_reserve_v1(a,y,'fechar_trimestre',p,'{}',NULL);
 run:=(v->>'run_id')::uuid;
 PERFORM set_config('test.trusted_run',run::text,true);
 IF (SELECT cardinality(turma_ids) FROM public.fechamento_academico_jobs WHERE run_id=run) IS DISTINCT FROM 3 THEN RAISE EXCEPTION 'school scope not frozen'; END IF;
 IF NOT (v->>'dispatch')::boolean OR NOT public.klasse_pedagogical_closure_verify_v1(a,run) THEN RAISE EXCEPTION 'reserve not verified'; END IF;
 IF (public.klasse_pedagogical_closure_reserve_v1(a,y,'fechar_trimestre',p,'{}','changed')->>'run_id')::uuid<>run THEN RAISE EXCEPTION 'duplicate reservation'; END IF;
 BEGIN PERFORM public.klasse_pedagogical_closure_reserve_v1(a,y,'fechar_ano',NULL,'{}',NULL);
 RAISE EXCEPTION 'concurrent annual reserved'; EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN PERFORM public.klasse_trusted_closure_queue_write_v1(a,run,auth.uid(),'state','{"estado":"DONE"}');
 RAISE EXCEPTION 'authenticated can invoke machine writer'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $test$;
RESET ROLE;
-- A legitimate legacy admin must not mutate a trusted job or append false evidence.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000003',true),set_config('test.sid','10000000-0000-4000-8000-000000000098',true);
DO $legacy$
DECLARE run uuid:=current_setting('test.trusted_run')::uuid; a uuid:='00000000-0000-4000-8000-000000000001';
BEGIN
 BEGIN UPDATE public.fechamento_academico_jobs SET estado='DONE' WHERE run_id=run;
 IF FOUND THEN RAISE EXCEPTION 'legacy forged trusted completion'; END IF;
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN INSERT INTO public.fechamento_academico_job_steps(run_id,escola_id,executor_user_id,etapa,status) VALUES(run,a,auth.uid(),'CLOSING_PERIOD','DONE');
 RAISE EXCEPTION 'legacy forged trusted step'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN INSERT INTO public.fechamento_academico_jobs(escola_id,executor_user_id,fechamento_tipo,ano_letivo_id,parametros,idempotency_key)
 VALUES(a,auth.uid(),'fechar_ano','20000000-0000-4000-8000-000000000001','{"queue_authority":"pedagogical_worker_v1"}','fake');
 RAISE EXCEPTION 'legacy forged trusted reservation'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN INSERT INTO public.fechamento_academico_jobs(escola_id,executor_user_id,fechamento_tipo,ano_letivo_id,idempotency_key)
 VALUES(a,auth.uid(),'fechar_ano','20000000-0000-4000-8000-000000000001','legacy');
 RAISE EXCEPTION 'legacy concurrent close accepted'; EXCEPTION WHEN unique_violation THEN NULL; END;
END $legacy$;
RESET ROLE;
-- Claim using the existing worker CAS. Machine RPC cannot advance without
-- stage evidence; exercise the actual canonical period writer as the actor.
SET LOCAL ROLE service_role;
DO $claim$
DECLARE r uuid:=current_setting('test.trusted_run')::uuid; a uuid:='00000000-0000-4000-8000-000000000001'; u uuid:='10000000-0000-4000-8000-000000000009';
BEGIN
 IF public.klasse_trusted_closure_claim_v1(a,r,'10000000-0000-4000-8000-000000000003')
 OR NOT public.klasse_trusted_closure_claim_v1(a,r,u)
 OR public.klasse_trusted_closure_claim_v1(a,r,u) THEN RAISE EXCEPTION 'claim CAS or actor check failed'; END IF;
END $claim$;
DO $machine$
DECLARE run uuid:=current_setting('test.trusted_run')::uuid; a uuid:='00000000-0000-4000-8000-000000000001'; actor uuid:='10000000-0000-4000-8000-000000000009';
BEGIN
 PERFORM public.klasse_trusted_closure_queue_write_v1(a,run,actor,'state','{"estado":"CLOSING_PERIOD"}');
 BEGIN PERFORM public.klasse_trusted_closure_queue_write_v1(a,run,actor,'state','{"estado":"DONE"}');
 RAISE EXCEPTION 'completion without stage accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN PERFORM public.klasse_trusted_closure_queue_write_v1(a,run,actor,'step','{"etapa":"CLOSING_PERIOD","status":"DONE"}');
 RAISE EXCEPTION 'DONE without STARTED accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 PERFORM public.klasse_trusted_closure_queue_write_v1(a,run,actor,'step','{"etapa":"CLOSING_PERIOD","status":"STARTED"}');
 BEGIN
  PERFORM public.klasse_trusted_closure_queue_write_v1(a,run,actor,'step','{"etapa":"CLOSING_PERIOD","status":"DONE"}');
  PERFORM public.klasse_trusted_closure_queue_write_v1(a,run,actor,'state','{"estado":"DONE"}');
  RAISE EXCEPTION 'canonical evidence not required';
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM<>'TRUSTED_CLOSURE_CANONICAL_PERIOD_EVIDENCE_REQUIRED' THEN RAISE; END IF;
 END;
END $machine$;
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000009',true),set_config('test.sid','10000000-0000-4000-8000-000000000099',true),set_config('test.window','locked',true);
DO $business$
DECLARE a uuid:='00000000-0000-4000-8000-000000000001'; y uuid:='20000000-0000-4000-8000-000000000001'; p uuid; t record;
BEGIN
 SELECT id INTO p FROM public.periodos_letivos WHERE escola_id=a AND ano_letivo_id=y AND numero=1;
 FOR t IN SELECT id FROM public.turmas WHERE escola_id=a AND session_id=y AND status_validacao='ativo' LOOP
 PERFORM public.fechar_periodo_academico(a,t.id,p);
 END LOOP;
END $business$;
RESET ROLE;
SET LOCAL ROLE service_role;
DO $machine$
DECLARE run uuid:=current_setting('test.trusted_run')::uuid; a uuid:='00000000-0000-4000-8000-000000000001'; actor uuid:='10000000-0000-4000-8000-000000000009';
BEGIN
 PERFORM public.klasse_trusted_closure_queue_write_v1(a,run,actor,'step','{"etapa":"CLOSING_PERIOD","status":"DONE"}');
 PERFORM public.klasse_trusted_closure_queue_write_v1(a,run,actor,'state','{"estado":"DONE"}');
 BEGIN PERFORM public.klasse_trusted_closure_queue_write_v1(a,run,actor,'state','{"estado":"FAILED"}');
 RAISE EXCEPTION 'terminal rewrite accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $machine$;
RESET ROLE;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.fechamento_academico_jobs WHERE run_id=current_setting('test.trusted_run')::uuid AND estado='DONE' AND finished_at IS NOT NULL)
 OR NOT EXISTS(SELECT 1 FROM public.audit_logs WHERE action='FECHAMENTO_PERIODO' AND actor_id='10000000-0000-4000-8000-000000000009')
 OR NOT EXISTS(SELECT 1 FROM public.audit_logs WHERE action='FECHAMENTO_ACADEMICO_FINISHED' AND entity_id=current_setting('test.trusted_run'))
 THEN RAISE EXCEPTION 'trusted completion or actor audit missing'; END IF;
END $$;
-- Annual reservation, transition validation and partial-failure replay denial.
SET LOCAL ROLE authenticated;
DO $annual$
DECLARE v jsonb; a uuid:='00000000-0000-4000-8000-000000000001'; y uuid:='20000000-0000-4000-8000-000000000001';
BEGIN
 v:=public.klasse_pedagogical_closure_reserve_v1(a,y,'fechar_ano',NULL,'{}',NULL);
 PERFORM set_config('test.annual_run',v->>'run_id',true);
END $annual$;
RESET ROLE;
SET LOCAL ROLE service_role;
DO $$ BEGIN
 IF NOT public.klasse_trusted_closure_claim_v1('00000000-0000-4000-8000-000000000001',current_setting('test.annual_run')::uuid,'10000000-0000-4000-8000-000000000009') THEN RAISE EXCEPTION 'annual claim failed'; END IF;
END $$;
DO $annual$
DECLARE run uuid:=current_setting('test.annual_run')::uuid; a uuid:='00000000-0000-4000-8000-000000000001'; actor uuid:='10000000-0000-4000-8000-000000000009';
BEGIN
 PERFORM public.klasse_trusted_closure_queue_write_v1(a,run,actor,'state','{"estado":"CLOSING_PERIOD"}');
 PERFORM public.klasse_trusted_closure_queue_write_v1(a,run,actor,'step','{"etapa":"CLOSING_PERIOD","status":"STARTED"}');
 PERFORM public.klasse_trusted_closure_queue_write_v1(a,run,actor,'step','{"etapa":"CLOSING_PERIOD","status":"DONE"}');
 BEGIN PERFORM public.klasse_trusted_closure_queue_write_v1(a,run,actor,'state','{"estado":"DONE"}');
 RAISE EXCEPTION 'annual skipped legal stages'; EXCEPTION WHEN check_violation THEN NULL; END;
 PERFORM public.klasse_trusted_closure_queue_write_v1(a,run,actor,'state','{"estado":"FINALIZING_ENROLLMENTS"}');
 PERFORM public.klasse_trusted_closure_queue_write_v1(a,run,actor,'step','{"etapa":"FINALIZING_ENROLLMENTS","status":"STARTED"}');
 PERFORM public.klasse_trusted_closure_queue_write_v1(a,run,actor,'state','{"estado":"FAILED"}');
END $annual$;
RESET ROLE;
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 BEGIN PERFORM public.klasse_pedagogical_closure_retry_v1('00000000-0000-4000-8000-000000000001',current_setting('test.annual_run')::uuid);
 RAISE EXCEPTION 'unsafe partial replay accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
-- Approved f667 read policies: real RLS with synthetic sessions and scopes.
DO $$ BEGIN
 IF (SELECT count(*) FROM public.fechamento_academico_jobs WHERE run_id=current_setting('test.trusted_run')::uuid AND estado='DONE')<>1
 OR (SELECT count(*) FROM public.fechamento_academico_job_steps WHERE run_id=current_setting('test.trusted_run')::uuid)<>2
 THEN RAISE EXCEPTION 'authorized job/step read missing'; END IF;
END $$;
RESET ROLE;
UPDATE public.anos_letivos SET ativo=false WHERE id='20000000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 IF jsonb_array_length(public.klasse_pedagogical_closure_overview_v1('00000000-0000-4000-8000-000000000001',now()-interval '1 day','success')->'items')<>1
 THEN RAISE EXCEPTION 'scoped overview lost historical closure'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.fechamento_academico_jobs WHERE run_id=current_setting('test.trusted_run')::uuid AND estado='DONE')
 THEN RAISE EXCEPTION 'historical completed job not visible'; END IF;
END $$;
RESET ROLE;
CREATE OR REPLACE FUNCTION cc_security.allowed_turma(uuid,uuid,integer) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT $2<>'80000000-0000-4000-8000-000000000003'::uuid $$;
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.fechamento_academico_jobs WHERE run_id=current_setting('test.trusted_run')::uuid)
 OR EXISTS(SELECT 1 FROM public.fechamento_academico_job_steps WHERE run_id=current_setting('test.trusted_run')::uuid)
 THEN RAISE EXCEPTION 'out-of-polo job or step exposed'; END IF;
 IF jsonb_array_length(public.klasse_pedagogical_closure_overview_v1('00000000-0000-4000-8000-000000000001',now()-interval '1 day','all')->'items')<>0
 THEN RAISE EXCEPTION 'overview exposed out-of-polo jobs'; END IF;
END $$;
RESET ROLE;
CREATE OR REPLACE FUNCTION cc_security.allowed_turma(uuid,uuid,integer) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
SET LOCAL ROLE authenticated;
SELECT set_config('test.sid','10000000-0000-4000-8000-000000000000',true);
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.fechamento_academico_jobs WHERE run_id=current_setting('test.trusted_run')::uuid)
 OR EXISTS(SELECT 1 FROM public.fechamento_academico_job_steps WHERE run_id=current_setting('test.trusted_run')::uuid)
 THEN RAISE EXCEPTION 'revoked session can read queue'; END IF;
 BEGIN
 PERFORM public.klasse_pedagogical_closure_overview_v1('00000000-0000-4000-8000-000000000001',now()-interval '1 day','all');
 RAISE EXCEPTION 'revoked actor can read overview'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('test.sid','10000000-0000-4000-8000-000000000099',true),set_config('test.school','00000000-0000-4000-8000-000000000002',true);
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.fechamento_academico_jobs WHERE run_id=current_setting('test.trusted_run')::uuid)
 OR EXISTS(SELECT 1 FROM public.fechamento_academico_job_steps WHERE run_id=current_setting('test.trusted_run')::uuid)
 THEN RAISE EXCEPTION 'foreign tenant queue read'; END IF;
END $$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS: f667 scoped job/step reads, historical visibility, polo and session denial';
SELECT 'PASS: trusted reservation, actor scope, machine-only writer, concurrent exclusion, trimester canonical execution/audit, annual state ordering and partial replay denial';
