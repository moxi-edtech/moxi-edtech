BEGIN;
INSERT INTO auth.users(id) VALUES('10000000-0000-4000-8000-000000000009');
INSERT INTO public.profiles(user_id,role) VALUES('10000000-0000-4000-8000-000000000009','diretor_pedagogico');
INSERT INTO public.escola_users VALUES('00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000009','k12','diretor_pedagogico');
INSERT INTO auth.sessions(id,user_id) VALUES('10000000-0000-4000-8000-000000000099','10000000-0000-4000-8000-000000000009');
INSERT INTO klasse_presence_private.institutional_staff_rollout(school_id,enabled) VALUES('00000000-0000-4000-8000-000000000001',true);
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000009',true),set_config('test.sid','10000000-0000-4000-8000-000000000099',true),set_config('test.school','00000000-0000-4000-8000-000000000001',true);
DO $reserve$
DECLARE a uuid:='00000000-0000-4000-8000-000000000001'; y uuid:='20000000-0000-4000-8000-000000000001'; t uuid:='80000000-0000-4000-8000-000000000001'; p uuid; result jsonb;
BEGIN
 SELECT id INTO p FROM public.periodos_letivos WHERE escola_id=a AND ano_letivo_id=y AND numero=1;
 BEGIN PERFORM public.klasse_pedagogical_document_job_v1(a,y,'trimestral',p,ARRAY['80000000-0000-4000-8000-000000000003']::uuid[]); RAISE EXCEPTION 'foreign polo reservation'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 result:=public.klasse_pedagogical_document_job_v1(a,y,'trimestral',p,ARRAY[t]);
 PERFORM set_config('test.document_job',result->>'job_id',true);
 PERFORM set_config('test.document_period',p::text,true);
 IF (public.klasse_pedagogical_document_job_v1(a,y,'trimestral',p,ARRAY[t])->>'job_id') IS DISTINCT FROM result->>'job_id' THEN RAISE EXCEPTION 'reservation not idempotent'; END IF;
 IF NOT public.klasse_pedagogical_document_verify_v1(a,(result->>'job_id')::uuid,t) THEN RAISE EXCEPTION 'valid actor rejected'; END IF;
 BEGIN PERFORM public.klasse_pedagogical_document_job_v1(a,y,'lista_nominal',NULL,ARRAY[t]); RAISE EXCEPTION 'unapproved document type'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 IF EXISTS(SELECT 1 FROM public.pautas_lote_jobs) THEN RAISE EXCEPTION 'raw job boundary opened'; END IF;
END $reserve$;
RESET ROLE;
UPDATE public.pautas_lote_itens SET status='PROCESSING' WHERE job_id=current_setting('test.document_job')::uuid;
SET LOCAL ROLE authenticated;
DO $publish$
DECLARE a uuid:='00000000-0000-4000-8000-000000000001'; t uuid:='80000000-0000-4000-8000-000000000001'; p uuid:=current_setting('test.document_period')::uuid; j uuid:=current_setting('test.document_job')::uuid; c jsonb;
BEGIN
 BEGIN PERFORM public.pauta_lote_publicacao_v1(j,a,t,p,'trimestral','10000000-0000-4000-8000-000000000003','reserve'); RAISE EXCEPTION 'forged actor'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 c:=public.pauta_lote_publicacao_v1(j,a,t,p,'trimestral',auth.uid(),'reserve');
 IF c->>'status'<>'PROCESSING' OR c->>'token' IS NULL THEN RAISE EXCEPTION 'canonical publication reservation'; END IF;
 PERFORM set_config('test.document_token',c->>'token',true);
 PERFORM set_config('test.document_path',c->>'pdf_path',true);
 BEGIN PERFORM public.pauta_lote_publicacao_v1(j,a,t,p,'trimestral',auth.uid(),'confirm',(c->>'token')::uuid); RAISE EXCEPTION 'publication without bytes'; EXCEPTION WHEN check_violation THEN NULL; END;
END $publish$;
RESET ROLE;
INSERT INTO storage.objects(bucket_id,name,metadata) VALUES('pautas_oficiais_fechadas',current_setting('test.document_path'),'{"size":900,"mimetype":"application/pdf"}');
SET LOCAL ROLE authenticated;
DO $confirm$
DECLARE a uuid:='00000000-0000-4000-8000-000000000001'; t uuid:='80000000-0000-4000-8000-000000000001'; p uuid:=current_setting('test.document_period')::uuid; j uuid:=current_setting('test.document_job')::uuid; c jsonb;
BEGIN
 PERFORM set_config('test.doc_source','source-v2',true);
 BEGIN PERFORM public.pauta_lote_publicacao_v1(j,a,t,p,'trimestral',auth.uid(),'confirm',current_setting('test.document_token')::uuid); RAISE EXCEPTION 'stale publication source'; EXCEPTION WHEN serialization_failure THEN NULL; END;
 PERFORM set_config('test.doc_source','source-v1',true);
 c:=public.pauta_lote_publicacao_v1(j,a,t,p,'trimestral',auth.uid(),'confirm',current_setting('test.document_token')::uuid);
 IF c->>'status'<>'SUCCESS' THEN RAISE EXCEPTION 'canonical publication failed'; END IF;
 c:=public.pauta_lote_publicacao_v1(j,a,t,p,'trimestral',auth.uid(),'reserve');
 IF c->>'status'<>'SUCCESS' OR c->>'pdf_path'<>current_setting('test.document_path') THEN RAISE EXCEPTION 'official bytes not reused'; END IF;
END $confirm$;
RESET ROLE;
UPDATE public.pautas_lote_itens SET status='SUCCESS',pdf_path=current_setting('test.document_path'),checksum_sha256=repeat('a',64) WHERE job_id=current_setting('test.document_job')::uuid;
UPDATE public.pautas_lote_jobs SET status='SUCCESS',zip_path=escola_id::text||'/'||id::text||'/documentos_oficiais_'||tipo||'.zip',manifest_path=escola_id::text||'/'||id::text||'/manifest.json',zip_checksum_sha256=repeat('b',64) WHERE id=current_setting('test.document_job')::uuid;
SET LOCAL ROLE authenticated;
DO $artifact$
DECLARE a uuid:='00000000-0000-4000-8000-000000000001'; j uuid:=current_setting('test.document_job')::uuid; result jsonb;
BEGIN
 result:=public.klasse_pedagogical_document_artifact_v1(a,j);
 IF result->>'id'<>j::text OR NOT klasse_private.pedagogical_document_storage_scope('pautas_zip',result->>'zip_path')
  OR NOT klasse_private.pedagogical_document_storage_scope('pautas_oficiais_fechadas',current_setting('test.document_path'))
  OR klasse_private.pedagogical_document_storage_scope('pautas_zip','other/'||j::text||'/x.zip')
 THEN RAISE EXCEPTION 'artifact path authorization'; END IF;
 IF (public.klasse_pedagogical_job_metadata_v1(a,j,0)->'job'->>'download_available') IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'download discovery'; END IF;
END $artifact$;
RESET ROLE;
-- A legacy administrator cannot alter a protected job or forge its marker.
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000003',true);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 BEGIN UPDATE public.pautas_lote_jobs SET zip_path='forged.zip' WHERE id=current_setting('test.document_job')::uuid; RAISE EXCEPTION 'forged protected artifact'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN INSERT INTO public.pautas_lote_jobs(escola_id,tipo,idempotency_key) VALUES('00000000-0000-4000-8000-000000000001','certificado','pedagogical-doc-v1:forged'); RAISE EXCEPTION 'forged marker'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000009',true);
UPDATE public.anos_letivos SET ativo=false WHERE id='20000000-0000-4000-8000-000000000001';
UPDATE public.matriculas SET status='concluido',ativo=false WHERE id='b0000000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
DO $certificate$
DECLARE a uuid:='00000000-0000-4000-8000-000000000001'; t uuid:='80000000-0000-4000-8000-000000000001'; c jsonb; j uuid;
BEGIN
 c:=public.klasse_pedagogical_document_job_v1(a,'20000000-0000-4000-8000-000000000001','certificado',NULL,ARRAY[t]);j:=(c->>'job_id')::uuid;
 PERFORM set_config('test.certificate_job',j::text,true);
 c:=public.documento_final_lote_item(j,t,'b0000000-0000-4000-8000-000000000001','certificado');
 IF c->>'docId' IS NULL THEN RAISE EXCEPTION 'certificate canonical writer unavailable'; END IF;
 BEGIN PERFORM public.documento_final_lote_item(j,t,'b0000000-0000-4000-8000-000000000046','certificado'); RAISE EXCEPTION 'foreign enrollment emission'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM public.klasse_pedagogical_document_job_action_v1(a,j,'cancel');
 IF public.klasse_pedagogical_document_verify_v1(a,j,t) THEN RAISE EXCEPTION 'cancelled writer still authorized'; END IF;
END $certificate$;
RESET ROLE;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.fixture_document_emissions WHERE actor_id='10000000-0000-4000-8000-000000000009' AND tipo='certificado') THEN RAISE EXCEPTION 'lost academic actor'; END IF;
 IF EXISTS(SELECT 1 FROM public.fixture_document_contract_baseline b JOIN pg_proc p ON p.oid=b.oid WHERE (b.proowner,b.prosecdef,b.pronargdefaults) IS DISTINCT FROM (p.proowner,p.prosecdef,p.pronargdefaults)) THEN RAISE EXCEPTION 'public writer contract drift'; END IF;
END $$;
UPDATE public.pautas_lote_jobs SET status='FAILED' WHERE id=current_setting('test.certificate_job')::uuid;
UPDATE public.pautas_lote_itens SET status='FAILED' WHERE job_id=current_setting('test.certificate_job')::uuid;
SET LOCAL ROLE authenticated;
SELECT public.klasse_pedagogical_document_job_action_v1('00000000-0000-4000-8000-000000000001',current_setting('test.certificate_job')::uuid,'reprocess');
RESET ROLE;
DELETE FROM auth.sessions WHERE user_id='10000000-0000-4000-8000-000000000009';
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 IF public.klasse_pedagogical_document_verify_v1('00000000-0000-4000-8000-000000000001',current_setting('test.certificate_job')::uuid,'80000000-0000-4000-8000-000000000001') OR klasse_private.pedagogical_document_storage_scope('pautas_oficiais_fechadas',current_setting('test.document_path')) THEN RAISE EXCEPTION 'revoked document access'; END IF;
 BEGIN PERFORM public.klasse_pedagogical_document_artifact_v1('00000000-0000-4000-8000-000000000001',current_setting('test.document_job')::uuid); RAISE EXCEPTION 'revoked artifact metadata'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS: document reservation, exact actor/school/year/polo, canonical publication/source CAS/immutable bytes/audit, historical certificate delegation, artifact scope, protected metadata, cancel/reprocess and revocation; Storage SELECT cutover not installed';
