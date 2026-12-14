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
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000009',true),set_config('test.sid','10000000-0000-4000-8000-000000000099',true),set_config('test.school','00000000-0000-4000-8000-000000000001',true);
-- The authenticated role must not manufacture completion metadata without running a writer.
DO $test$
DECLARE a uuid:='00000000-0000-4000-8000-000000000001'; y uuid:='20000000-0000-4000-8000-000000000001';
 t uuid:='80000000-0000-4000-8000-000000000001'; run uuid:='e6620000-0000-4000-8000-000000000099';
 forged_state boolean:=false; forged_step boolean:=false;
BEGIN
 INSERT INTO public.fechamento_academico_jobs (run_id,escola_id,executor_user_id,fechamento_tipo,ano_letivo_id,turma_ids,idempotency_key)
 VALUES(run,a,auth.uid(),'fechar_ano',y,ARRAY[t],'fixture-only');
 UPDATE public.fechamento_academico_jobs SET estado='CLOSING_PERIOD' WHERE run_id=run;
 BEGIN
  UPDATE public.fechamento_academico_jobs SET estado='DONE',finished_at=now() WHERE run_id=run;
  forged_state:=FOUND;
 EXCEPTION WHEN check_violation OR insufficient_privilege THEN NULL; END;
 BEGIN
  INSERT INTO public.fechamento_academico_job_steps(run_id,escola_id,executor_user_id,etapa,status)
  VALUES(run,a,auth.uid(),'CLOSING_PERIOD','DONE');
  forged_step:=true;
 EXCEPTION WHEN check_violation OR insufficient_privilege THEN NULL; END;
 RAISE NOTICE 'UNVERIFIED_ANNUAL_COMPLETION_ACCEPTED=%; UNVERIFIED_STEP_COMPLETION_ACCEPTED=%',forged_state,forged_step;
 IF forged_state OR forged_step THEN RAISE EXCEPTION 'UNVERIFIED_QUEUE_COMPLETION_ACCEPTED'; END IF;
END $test$;
ROLLBACK;
SELECT 'PASS: queue rejects unverified completion';
