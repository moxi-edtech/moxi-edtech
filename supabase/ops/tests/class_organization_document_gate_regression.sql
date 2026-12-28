\set ON_ERROR_STOP on
DO $test$
DECLARE
 school uuid:='10000000-0000-4000-8000-000000000001';
 other_school uuid:='10000000-0000-4000-8000-000000000002';
 source_class uuid:='20000000-0000-4000-8000-000000000001';
 dest_class uuid:='20000000-0000-4000-8000-000000000002';
 actor uuid:='30000000-0000-4000-8000-000000000001';
 job uuid:='40000000-0000-4000-8000-000000000001';
 item uuid:='50000000-0000-4000-8000-000000000001';
 period uuid:='60000000-0000-4000-8000-000000000001';
 token uuid:='70000000-0000-4000-8000-000000000001';
 classes uuid[]:=ARRAY[source_class,dest_class]; path text; archive_before jsonb; original_rows jsonb;
BEGIN
 path:=school::text||'/'||source_class::text||'/'||period::text||'/balcao/'||item::text||'/'||token::text||'.pdf';
 IF internal.class_organization_document_blocked_v1(school,classes) IS DISTINCT FROM false THEN RAISE EXCEPTION 'empty classes blocked'; END IF;
 INSERT INTO public.pautas_oficiais VALUES(school,dest_class,'SUCCESS','old.pdf',now());
 IF NOT internal.class_organization_document_blocked_v1(school,classes) THEN RAISE EXCEPTION 'definitive destination permitted'; END IF;
 UPDATE public.pautas_oficiais SET status='PENDING';
 IF NOT internal.class_organization_document_blocked_v1(school,classes) THEN RAISE EXCEPTION 'prior definitive bytes permitted'; END IF;
 UPDATE public.pautas_oficiais SET status='PROCESSING',pdf_path='',generated_at=NULL;
 IF NOT internal.class_organization_document_blocked_v1(school,classes) THEN RAISE EXCEPTION 'active reservation permitted'; END IF;
 UPDATE public.pautas_oficiais SET status='PENDING',pdf_path='',generated_at=NULL;
 INSERT INTO public.pautas_lote_jobs VALUES(job,school,actor,'trimestral',period,'PROCESSING',NULL);
 INSERT INTO public.pautas_lote_itens VALUES(item,job,source_class,'QUEUED',NULL,NULL);
 IF NOT internal.class_organization_document_blocked_v1(school,classes) THEN RAISE EXCEPTION 'active job permitted'; END IF;
 UPDATE public.pautas_lote_jobs SET status='FAILED';
 UPDATE public.pautas_lote_itens SET status='FAILED';
 IF internal.class_organization_document_blocked_v1(school,classes) IS DISTINCT FROM false THEN RAISE EXCEPTION 'terminal failure without artifact blocked'; END IF;
 UPDATE public.pautas_lote_itens SET pdf_path='unexpected.pdf';
 IF NOT internal.class_organization_document_blocked_v1(school,classes) THEN RAISE EXCEPTION 'unattested failed artifact permitted'; END IF;
 UPDATE public.pautas_lote_jobs SET status='SUCCESS';
 UPDATE public.pautas_lote_itens SET status='SUCCESS',pdf_path=path,checksum_sha256=repeat('a',64);
 IF NOT internal.class_organization_document_blocked_v1(school,classes) THEN RAISE EXCEPTION 'unattested success permitted'; END IF;
 INSERT INTO public.balcao_academic_operacoes VALUES(item,actor,school,'preparar_publicacao',
  jsonb_build_object('job_id',job,'turma_id',source_class,'periodo_id',period,'tipo','trimestral'),
  jsonb_build_object('status','SUCCESS','partial',true,'pdf_path',path,'token',token));
 IF internal.class_organization_document_blocked_v1(school,classes) IS DISTINCT FROM false THEN RAISE EXCEPTION 'attested historical partial blocked'; END IF;
 -- The exact #952 reader returns the immutable path for the surviving ledger.
 PERFORM set_config('request.jwt.claim.role','service_role',true);
 SELECT jsonb_agg(to_jsonb(a) ORDER BY a.turma_id) INTO archive_before
   FROM public.pauta_lote_partial_paths_v1(school,job) a;
 IF archive_before IS DISTINCT FROM jsonb_build_array(jsonb_build_object('turma_id',source_class,'pdf_path',path))
 THEN RAISE EXCEPTION 'partial snapshot path not readable by exact #952 archive helper'; END IF;
 original_rows:=jsonb_build_object('ledger',(SELECT jsonb_agg(to_jsonb(o)) FROM public.balcao_academic_operacoes o),
  'items',(SELECT jsonb_agg(to_jsonb(i)) FROM public.pautas_lote_itens i),
  'official',(SELECT jsonb_agg(to_jsonb(p)) FROM public.pautas_oficiais p));
 PERFORM internal.class_organization_document_blocked_v1(school,classes);
 IF (SELECT jsonb_agg(to_jsonb(a) ORDER BY a.turma_id) FROM public.pauta_lote_partial_paths_v1(school,job) a) IS DISTINCT FROM archive_before
 OR jsonb_build_object('ledger',(SELECT jsonb_agg(to_jsonb(o)) FROM public.balcao_academic_operacoes o),
  'items',(SELECT jsonb_agg(to_jsonb(i)) FROM public.pautas_lote_itens i),
  'official',(SELECT jsonb_agg(to_jsonb(p)) FROM public.pautas_oficiais p)) IS DISTINCT FROM original_rows
 THEN RAISE EXCEPTION 'document gate changed the archive or publication state'; END IF;
 IF EXISTS(SELECT 1 FROM public.pauta_lote_partial_paths_v1(other_school,job)) THEN RAISE EXCEPTION 'archive path visible across tenant'; END IF;
 PERFORM set_config('request.jwt.claim.role','authenticated',true);
 IF EXISTS(SELECT 1 FROM public.pauta_lote_partial_paths_v1(school,job)) THEN RAISE EXCEPTION 'archive helper accepted non-service JWT'; END IF;
 IF has_function_privilege('authenticated','public.pauta_lote_partial_paths_v1(uuid,uuid)','EXECUTE')
 OR has_function_privilege('anon','public.pauta_lote_partial_paths_v1(uuid,uuid)','EXECUTE')
 OR NOT has_function_privilege('service_role','public.pauta_lote_partial_paths_v1(uuid,uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'archive helper grants drifted'; END IF;

 UPDATE public.balcao_academic_operacoes SET actor_id=other_school;
 IF NOT internal.class_organization_document_blocked_v1(school,classes) THEN RAISE EXCEPTION 'wrong actor accepted'; END IF;
 UPDATE public.balcao_academic_operacoes SET actor_id=actor;
 UPDATE public.pautas_lote_itens SET checksum_sha256='invalid';
 IF NOT internal.class_organization_document_blocked_v1(school,classes) THEN RAISE EXCEPTION 'invalid checksum accepted'; END IF;
 UPDATE public.pautas_lote_itens SET checksum_sha256=repeat('a',64);
 UPDATE public.pautas_lote_jobs SET cancel_requested_at=now();
 IF NOT internal.class_organization_document_blocked_v1(school,classes) THEN RAISE EXCEPTION 'cancelled job accepted'; END IF;
 UPDATE public.pautas_lote_jobs SET cancel_requested_at=NULL,tipo='anual';
 IF NOT internal.class_organization_document_blocked_v1(school,classes) THEN RAISE EXCEPTION 'annual partial accepted'; END IF;
 IF internal.class_organization_document_blocked_v1(other_school,classes) IS DISTINCT FROM false THEN RAISE EXCEPTION 'other tenant evidence leaked'; END IF;
 IF has_function_privilege('anon','internal.class_organization_document_blocked_v1(uuid,uuid[])','EXECUTE')
 OR has_function_privilege('authenticated','internal.class_organization_document_blocked_v1(uuid,uuid[])','EXECUTE')
 OR has_function_privilege('service_role','internal.class_organization_document_blocked_v1(uuid,uuid[])','EXECUTE')
 THEN RAISE EXCEPTION 'private gate executable by caller'; END IF;
 IF (SELECT count(*) FROM public.pautas_oficiais)<>1 OR (SELECT count(*) FROM public.pautas_lote_itens)<>1
 OR (SELECT count(*) FROM public.balcao_academic_operacoes)<>1 THEN RAISE EXCEPTION 'historical ledger altered'; END IF;
END $test$;
SELECT 'CLASS_ORGANIZATION_DOCUMENT_GATE_OK' AS result;
