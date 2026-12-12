BEGIN;
DO $$ BEGIN
 IF klasse_private.pedagogical_read_boundary_ready() IS DISTINCT FROM true THEN RAISE EXCEPTION 'approved boundary not ready'; END IF;
 IF (SELECT count(*) FROM pg_policy WHERE polname='pedagogical_private_raw_read_fence')<>6 THEN RAISE EXCEPTION 'raw fences changed'; END IF;
END $$;
INSERT INTO auth.users(id) VALUES('10000000-0000-4000-8000-000000000009');
INSERT INTO public.profiles(user_id,role,escola_id) VALUES('10000000-0000-4000-8000-000000000009','diretor_pedagogico','00000000-0000-4000-8000-000000000001');
INSERT INTO public.escola_users(escola_id,user_id,tenant_type,papel) VALUES('00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000009','k12','diretor_pedagogico');
INSERT INTO auth.sessions(id,user_id) VALUES('10000000-0000-4000-8000-000000000099','10000000-0000-4000-8000-000000000009');
INSERT INTO klasse_presence_private.institutional_staff_rollout(school_id,enabled) VALUES('00000000-0000-4000-8000-000000000001',true);
INSERT INTO public.pautas_lote_jobs(id,escola_id,created_by,tipo,documento_tipo,ano_letivo_id,status,total_turmas,idempotency_key,zip_path,manifest_path,zip_checksum_sha256)
VALUES('d1000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000009','certificado','certificado','20000000-0000-4000-8000-000000000001','SUCCESS',1,'pedagogical-doc-v1:fixture',
'00000000-0000-4000-8000-000000000001/d1000000-0000-4000-8000-000000000001/documentos_oficiais_certificado.zip',
'00000000-0000-4000-8000-000000000001/d1000000-0000-4000-8000-000000000001/manifest.json',repeat('a',64));
INSERT INTO public.pautas_lote_itens(job_id,turma_id,status,pdf_path,checksum_sha256)
VALUES('d1000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000001','SUCCESS',
'00000000-0000-4000-8000-000000000001/d1000000-0000-4000-8000-000000000001/80000000-0000-4000-8000-000000000001/certificado.pdf',repeat('b',64));
INSERT INTO storage.objects(bucket_id,name)
SELECT 'pautas_zip',zip_path FROM public.pautas_lote_jobs UNION ALL SELECT 'pautas_zip',manifest_path FROM public.pautas_lote_jobs
UNION ALL SELECT 'pautas_oficiais_fechadas',pdf_path FROM public.pautas_lote_itens
UNION ALL SELECT 'pautas_zip','00000000-0000-4000-8000-000000000001/unregistered.zip'
UNION ALL SELECT 'pautas_zip','00000000-0000-4000-8000-000000000002/foreign.zip';
INSERT INTO public.teachers(id,escola_id,profile_id,carga_contratual_minutos,numero_bi) VALUES('d2000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000003',2400,'PRIVATE');
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000009',true),set_config('test.sid','10000000-0000-4000-8000-000000000099',true),set_config('test.school','00000000-0000-4000-8000-000000000001',true);
SET LOCAL ROLE authenticated;
DO $operation$
BEGIN
 IF EXISTS(SELECT 1 FROM storage.objects) THEN RAISE EXCEPTION 'direct storage metadata read allowed'; END IF;
 PERFORM set_config('test.storage_operation','object.sign',true);
 IF EXISTS(SELECT 1 FROM storage.objects) THEN RAISE EXCEPTION 'signed URL authorization allowed'; END IF;
 PERFORM set_config('test.storage_operation','object.list',true);
 IF EXISTS(SELECT 1 FROM storage.objects) THEN RAISE EXCEPTION 'object listing allowed'; END IF;
 PERFORM set_config('test.storage_operation','object.get_authenticated_info',true);
 IF (SELECT count(*) FROM storage.objects)<>3 THEN RAISE EXCEPTION 'authorized object info denied'; END IF;
 PERFORM set_config('test.storage_operation','object.get_authenticated',true);
END $operation$;
DO $read$
DECLARE n integer;
BEGIN
 SELECT count(*) INTO n FROM storage.objects;
 IF n<>3 THEN RAISE EXCEPTION 'artifact projection: %',n; END IF;
 IF EXISTS(SELECT 1 FROM public.alunos) OR EXISTS(SELECT 1 FROM public.matriculas) OR EXISTS(SELECT 1 FROM public.teachers) OR EXISTS(SELECT 1 FROM public.pautas_lote_jobs) OR EXISTS(SELECT 1 FROM public.pautas_lote_itens) OR EXISTS(SELECT 1 FROM public.profiles WHERE user_id<>auth.uid()) THEN RAISE EXCEPTION 'personal boundary reopened'; END IF;
 BEGIN INSERT INTO storage.objects(bucket_id,name) VALUES('pautas_zip','00000000-0000-4000-8000-000000000001/forged.zip'); RAISE EXCEPTION 'artifact insert allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 UPDATE storage.objects SET name='00000000-0000-4000-8000-000000000001/changed.zip';
 GET DIAGNOSTICS n=ROW_COUNT; IF n<>0 THEN RAISE EXCEPTION 'artifact update allowed'; END IF;
 DELETE FROM storage.objects;
 GET DIAGNOSTICS n=ROW_COUNT; IF n<>0 THEN RAISE EXCEPTION 'artifact delete allowed'; END IF;
END $read$;
RESET ROLE;
CREATE OR REPLACE FUNCTION cc_security.allowed_turma(uuid,uuid,integer) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
SET LOCAL ROLE authenticated;
SELECT public.klasse_pedagogical_agenda_event_v1('00000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','Synthetic academic event',NULL,'2026-10-12T09:00:00Z',NULL,'todos');
DO $$ BEGIN IF (SELECT count(*) FROM public.events)<>1 THEN RAISE EXCEPTION 'scoped event invisible'; END IF; END $$;
RESET ROLE;
CREATE OR REPLACE FUNCTION cc_security.allowed_turma(uuid,uuid,integer) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
SET LOCAL ROLE authenticated;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM public.events) OR EXISTS(SELECT 1 FROM storage.objects) THEN RAISE EXCEPTION 'polo revocation bypass'; END IF; END $$;
RESET ROLE;
CREATE OR REPLACE FUNCTION cc_security.allowed_turma(uuid,uuid,integer) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
DELETE FROM auth.sessions WHERE user_id='10000000-0000-4000-8000-000000000009';
SET LOCAL ROLE authenticated;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM storage.objects) OR EXISTS(SELECT 1 FROM public.events) THEN RAISE EXCEPTION 'session revocation bypass'; END IF; END $$;
RESET ROLE;
-- Drift is detected and the test subtransaction restores the exact approved policy.
DO $$ BEGIN
 BEGIN
  ALTER POLICY pedagogical_artifact_read_fence ON storage.objects USING(true);
  IF klasse_private.pedagogical_read_boundary_ready() IS DISTINCT FROM false THEN RAISE EXCEPTION 'relaxed fence not detected'; END IF;
  RAISE no_data_found;
 EXCEPTION WHEN no_data_found THEN NULL;
 END;
 IF klasse_private.pedagogical_read_boundary_ready() IS DISTINCT FROM true THEN RAISE EXCEPTION 'fence not restored'; END IF;
END $$;
INSERT INTO auth.sessions(id,user_id) VALUES('10000000-0000-4000-8000-000000000098','10000000-0000-4000-8000-000000000003');
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000003',true),set_config('test.sid','10000000-0000-4000-8000-000000000098',true);
SET LOCAL ROLE authenticated;
INSERT INTO storage.objects(bucket_id,name) VALUES('pautas_zip','00000000-0000-4000-8000-000000000001/legacy.zip');
DELETE FROM storage.objects WHERE name='00000000-0000-4000-8000-000000000001/legacy.zip';
RESET ROLE;
ROLLBACK;
SELECT 'PASS approved artifact/agenda policies: operation-aware registered reads only, raw PII fences intact, INSERT/UPDATE/DELETE denied, polo/session revocation, policy drift detection and legacy regression';
