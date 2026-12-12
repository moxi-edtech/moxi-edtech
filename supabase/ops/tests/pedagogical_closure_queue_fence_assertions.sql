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
-- Seed persisted queue metadata as the disposable DB owner, not a simulated
-- trusted business writer. This deliberately exercises only containment.
INSERT INTO public.fechamento_academico_jobs(run_id,escola_id,executor_user_id,fechamento_tipo,ano_letivo_id,turma_ids,idempotency_key)
VALUES('e6620000-0000-4000-8000-000000000099','00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000009','fechar_ano','20000000-0000-4000-8000-000000000001',ARRAY['80000000-0000-4000-8000-000000000001']::uuid[],'fixture-only');
INSERT INTO auth.sessions(id,user_id) VALUES('10000000-0000-4000-8000-000000000098','10000000-0000-4000-8000-000000000003');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000009',true),set_config('test.sid','10000000-0000-4000-8000-000000000099',true),set_config('test.school','00000000-0000-4000-8000-000000000001',true);
DO $test$
DECLARE a uuid:='00000000-0000-4000-8000-000000000001'; y uuid:='20000000-0000-4000-8000-000000000001';
 t uuid:='80000000-0000-4000-8000-000000000001'; run uuid:='e6620000-0000-4000-8000-000000000099';
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.fechamento_academico_jobs WHERE run_id=run AND estado='PENDING_VALIDATION') THEN
  RAISE EXCEPTION 'fixture own job not visible';
 END IF;
 BEGIN
  INSERT INTO public.fechamento_academico_jobs (escola_id,executor_user_id,fechamento_tipo,ano_letivo_id,turma_ids,idempotency_key)
  VALUES(a,auth.uid(),'fechar_trimestre',y,ARRAY[t],'fake');
  RAISE EXCEPTION 'direct reservation accepted';
 EXCEPTION WHEN insufficient_privilege THEN
  IF SQLERRM<>'PEDAGOGICAL_CLOSURE_TRUSTED_QUEUE_WRITER_REQUIRED' THEN RAISE; END IF;
 END;
 BEGIN
  UPDATE public.fechamento_academico_jobs SET estado='CLOSING_PERIOD' WHERE run_id=run;
  RAISE EXCEPTION 'direct progression accepted';
 EXCEPTION WHEN insufficient_privilege THEN
  IF SQLERRM<>'PEDAGOGICAL_CLOSURE_TRUSTED_QUEUE_WRITER_REQUIRED' THEN RAISE; END IF;
 END;
 BEGIN
  UPDATE public.fechamento_academico_jobs SET estado='DONE',finished_at=now() WHERE run_id=run;
  RAISE EXCEPTION 'direct completion accepted';
 EXCEPTION WHEN insufficient_privilege THEN
  IF SQLERRM<>'PEDAGOGICAL_CLOSURE_TRUSTED_QUEUE_WRITER_REQUIRED' THEN RAISE; END IF;
 END;
 BEGIN
  INSERT INTO public.fechamento_academico_job_steps(run_id,escola_id,executor_user_id,etapa,status)
  VALUES(run,a,auth.uid(),'CLOSING_PERIOD','DONE');
  RAISE EXCEPTION 'forged step accepted';
 EXCEPTION WHEN insufficient_privilege THEN
  IF SQLERRM<>'PEDAGOGICAL_CLOSURE_TRUSTED_QUEUE_WRITER_REQUIRED' THEN RAISE; END IF;
 END;
 IF NOT EXISTS(SELECT 1 FROM public.fechamento_academico_jobs WHERE run_id=run AND estado='PENDING_VALIDATION')
 OR EXISTS(SELECT 1 FROM public.fechamento_academico_job_steps WHERE run_id=run)
 THEN RAISE EXCEPTION 'blocked mutation left residue'; END IF;
END $test$;
RESET ROLE;
-- Existing administrative role retains its pre-existing authorization.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000003',true),set_config('test.sid','10000000-0000-4000-8000-000000000098',true);
DO $legacy$
BEGIN
 UPDATE public.fechamento_academico_jobs SET estado='CLOSING_PERIOD' WHERE run_id='e6620000-0000-4000-8000-000000000099';
 IF NOT FOUND THEN RAISE EXCEPTION 'legacy job writer regressed'; END IF;
 INSERT INTO public.fechamento_academico_job_steps(run_id,escola_id,executor_user_id,etapa,status)
 VALUES('e6620000-0000-4000-8000-000000000099','00000000-0000-4000-8000-000000000001',auth.uid(),'CLOSING_PERIOD','STARTED');
END $legacy$;
ROLLBACK;
SELECT 'PASS: direct pedagogical reservation/progression/completion/step writes denied, legacy writer preserved';
