DO $test$
DECLARE s uuid:='00000000-0000-4000-8000-000000000001'; y uuid:='00000000-0000-4000-8000-000000000002'; t uuid:='00000000-0000-4000-8000-000000000003'; p uuid:='00000000-0000-4000-8000-000000000021'; j jsonb; req uuid:=gen_random_uuid();
BEGIN
 IF (internal.med_year_readiness(s,y)->>'ok')::boolean IS DISTINCT FROM false THEN RAISE EXCEPTION 'strict validator accepts deadlines'; END IF;
 IF (internal.med_year_readiness_core_v1(s,y,true)->>'ok')::boolean IS DISTINCT FROM true THEN RAISE EXCEPTION 'valid calendar with deadline refused'; END IF;
 IF has_function_privilege('authenticated','internal.med_year_readiness_core_v1(uuid,uuid,boolean)','EXECUTE') OR has_function_privilege('anon','internal.med_year_readiness_core_v1(uuid,uuid,boolean)','EXECUTE') OR has_function_privilege('service_role','internal.med_year_readiness_core_v1(uuid,uuid,boolean)','EXECUTE') THEN RAISE EXCEPTION 'unexpected core grant'; END IF;
 SET LOCAL ROLE authenticated;
 j:=public.klasse_pedagogical_document_job_v1(s,y,'trimestral',p,ARRAY[t]);
 IF j->>'status'<>'PROCESSING' THEN RAISE EXCEPTION 'document job rejected'; END IF;
 IF (public.klasse_pedagogical_document_job_v1(s,y,'trimestral',p,ARRAY[t])->>'reused')::boolean IS DISTINCT FROM true THEN RAISE EXCEPTION 'duplicate job'; END IF;
 j:=public.klasse_pedagogical_quarterly_job_v1(s,y,'trimestral',p,ARRAY[t],req);
 IF j->>'status'<>'PROCESSING' THEN RAISE EXCEPTION 'quarterly job rejected'; END IF;
 IF (public.klasse_pedagogical_quarterly_job_v1(s,y,'trimestral',p,ARRAY[t],req)->>'reused')::boolean IS DISTINCT FROM true THEN RAISE EXCEPTION 'duplicate quarterly job'; END IF;
 BEGIN
 PERFORM public.klasse_pedagogical_quarterly_job_v1(s,y,'trimestral',p,ARRAY[gen_random_uuid()],gen_random_uuid());
 RAISE EXCEPTION 'foreign turma accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RESET ROLE;
 IF (SELECT count(*) FROM public.pautas_lote_jobs)<>2 OR (SELECT count(*) FROM public.pautas_lote_itens)<>2 THEN RAISE EXCEPTION 'job/item count differs'; END IF;
 UPDATE public.periodos_letivos SET data_fim=data_fim+1 WHERE id=p;
 IF (internal.med_year_readiness_core_v1(s,y,true)->>'ok')::boolean IS DISTINCT FROM false THEN RAISE EXCEPTION 'altered calendar accepted'; END IF;
 SET LOCAL ROLE authenticated;
 BEGIN
 PERFORM public.klasse_pedagogical_quarterly_job_v1(s,y,'trimestral',p,ARRAY[t],gen_random_uuid());
 RAISE EXCEPTION 'altered calendar accepted by writer'; EXCEPTION WHEN check_violation THEN IF SQLERRM<>'DOCUMENT_CALENDAR_NOT_READY' THEN RAISE; END IF; END;
 RESET ROLE;
 UPDATE public.periodos_letivos SET data_fim=data_fim-1,trava_notas_em=NULL WHERE id=p;
 UPDATE public.periodos_letivos SET trava_notas_em=NULL;
 IF internal.med_year_readiness(s,y) IS DISTINCT FROM internal.med_year_readiness_core_v1(s,y,true) OR (internal.med_year_readiness(s,y)->>'ok')::boolean IS DISTINCT FROM true THEN RAISE EXCEPTION 'no-deadline parity failed'; END IF;
END $test$;
