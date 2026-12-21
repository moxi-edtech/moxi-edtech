-- Disposable: run the school process fixture and the seven verified predecessor definitions first.
DO $fixture$
DECLARE s uuid:='10000000-0000-4000-8000-000000000001';
 o uuid:='10000000-0000-4000-8000-000000000001';
 i uuid:='10000000-0000-4000-8000-000000000002';
 r uuid[]; pages jsonb;
BEGIN
 SELECT array_agg(id) INTO r FROM public.search_global_entities(s,'4001',ARRAY['aluno']);
 IF r IS DISTINCT FROM ARRAY[o] THEN RAISE EXCEPTION 'central search joined an internal number with a school number: %',r; END IF;
 SELECT array_agg(id) INTO r FROM public.search_global_entities(s,'KLASSE: 4001',ARRAY['aluno']);
 IF r IS DISTINCT FROM ARRAY[i] THEN RAISE EXCEPTION 'central explicit mode did not isolate internal number: %',r; END IF;
 SELECT array_agg(id) INTO r FROM public.search_alunos_global(s,'4001',10);
 IF r IS DISTINCT FROM ARRAY[o] THEN RAISE EXCEPTION 'full global search mixed modes: %',r; END IF;
 SELECT array_agg(id) INTO r FROM public.search_alunos_global(s,'KLASSE: 4001',10);
 IF r IS DISTINCT FROM ARRAY[i] THEN RAISE EXCEPTION 'full global explicit mode failed: %',r; END IF;
 SELECT array_agg(id) INTO r FROM public.search_alunos_global_min(s,'KLASSE: 4001',10,NULL,NULL,NULL,NULL);
 IF r IS DISTINCT FROM ARRAY[i] THEN RAISE EXCEPTION 'paged global explicit mode failed: %',r; END IF;
 SELECT array_agg(id) INTO r FROM public.secretaria_list_alunos_kf2(s,'ativo','4001',2026,10,0,NULL,NULL);
 IF r IS DISTINCT FROM ARRAY[o] THEN RAISE EXCEPTION 'secretary mixed modes: %',r; END IF;
 SELECT array_agg(id) INTO r FROM public.secretaria_list_alunos_kf2(s,'ativo','KLASSE: 4001',2026,10,0,NULL,NULL);
 IF r IS DISTINCT FROM ARRAY[i] THEN RAISE EXCEPTION 'secretary explicit mode failed: %',r; END IF;
 IF EXISTS(SELECT 1 FROM public.secretaria_list_alunos_kf2(s,'ativo','9004',2026,10,0,NULL,NULL)) THEN
   RAISE EXCEPTION 'default incorrectly fell back to an internal identifier';
 END IF;
 IF EXISTS(SELECT 1 FROM public.secretaria_list_alunos_kf2(s,'ativo','KLASSE:',2026,10,0,NULL,NULL)) THEN
   RAISE EXCEPTION 'empty explicit mode returned a list';
 END IF;
 SELECT array_agg(id) INTO r FROM public.search_global_entities(s,'Nome Oficial',ARRAY['aluno']);
 IF r IS DISTINCT FROM ARRAY[o] THEN RAISE EXCEPTION 'name search regressed: %',r; END IF;
 BEGIN PERFORM public.search_global_entities('10000000-0000-4000-8000-000000000002','4001',ARRAY['aluno']);
   RAISE EXCEPTION 'foreign-school search succeeded';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'forbidden' THEN RAISE; END IF; END;
 PERFORM set_config('fixture.restricted','on',true);
 SELECT array_agg(id) INTO r FROM public.search_global_entities(s,'4001',ARRAY['aluno']);
 IF r IS DISTINCT FROM ARRAY[o] THEN RAISE EXCEPTION 'academic global default mode failed: %',r; END IF;
 SELECT array_agg(id) INTO r FROM public.search_global_entities(s,'KLASSE: 4001',ARRAY['aluno']);
 IF r IS DISTINCT FROM ARRAY[i] THEN RAISE EXCEPTION 'academic global explicit mode failed: %',r; END IF;
 IF EXISTS(SELECT 1 FROM public.search_global_entities(s,'4008',ARRAY['aluno'])) THEN RAISE EXCEPTION 'polo scope was widened'; END IF;
 pages:=public.klasse_pedagogical_students_page_v1(s,'20000000-0000-4000-8000-000000000001','{"q":"KLASSE: 4001","limit":20}');
 IF jsonb_array_length(pages->'items')<>1 OR pages->'items'->0->>'id' IS DISTINCT FROM i::text OR pages->'items'->0->>'numero_processo' IS DISTINCT FROM '4001' THEN RAISE EXCEPTION 'academic learner list mixed modes'; END IF;
 IF (SELECT numero_processo FROM public.alunos WHERE id=o)<>'9001' THEN RAISE EXCEPTION 'identifier was rewritten'; END IF;
END $fixture$;
