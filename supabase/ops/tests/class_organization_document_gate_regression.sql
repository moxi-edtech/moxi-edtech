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
 classes uuid[]:=ARRAY[source_class,dest_class]; path text;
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
