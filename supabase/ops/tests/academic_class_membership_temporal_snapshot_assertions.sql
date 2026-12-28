DO $assert$
DECLARE s uuid:='00000000-0000-4000-8000-000000000001'; y uuid:='00000000-0000-4000-8000-000000000002'; c uuid:='00000000-0000-4000-8000-000000000110';
 m uuid:='00000000-0000-4000-8000-000000000111'; legacy uuid:='00000000-0000-4000-8000-000000000113';
 f uuid:='00000000-0000-4000-8000-000000000115'; pr uuid:='00000000-0000-4000-8000-000000000117';
 d uuid:='00000000-0000-4000-8000-000000000096'; u uuid:='00000000-0000-4000-8000-000000000009';
 p uuid:='00000000-0000-4000-8000-000000000010'; day date:=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date;
 payload jsonb; result jsonb; after_result jsonb; initial int; denied boolean:=false;
BEGIN
 IF EXISTS(SELECT 1 FROM internal.academic_temporal_eligibility_events_v1 WHERE enrollment_id IN(m,legacy))
 THEN RAISE EXCEPTION 'Fixture already contained prospective enrollment observation'; END IF;
 PERFORM set_config('qa.school',s::text,true); PERFORM set_config('qa.actor',u::text,true);
 PERFORM set_config('qa.live','true',true); PERFORM set_config('qa.role','professor',true); PERFORM set_config('qa.class',c::text,true);
 payload:=jsonb_build_object('mode','snapshot','actor_id',u,'professor_id',pr,'ano_letivo_id',y,'turma_disciplina_id',f,'periodo_letivo_id',p);
 SET LOCAL ROLE authenticated;
 SELECT public.upsert_frequencias_batch(s,c,d,day,payload) INTO result;
 SELECT public.upsert_frequencias_batch(s,c,d,day,payload) INTO after_result;
 RESET ROLE;
 IF result IS DISTINCT FROM after_result OR result->>'ok'<>'true' OR result->>'base_version' !~ '^[a-f0-9]{64}$'
 OR result->'marks' IS DISTINCT FROM '{}'::jsonb OR result->>'closed'<>'false'
 THEN RAISE EXCEPTION 'Existing canonical snapshot response changed: %',result; END IF;
 IF (SELECT count(*) FROM internal.academic_temporal_eligibility_events_v1 WHERE enrollment_id=m AND kind='observed')<>1
 OR EXISTS(SELECT 1 FROM internal.academic_temporal_eligibility_events_v1 WHERE enrollment_id=legacy)
 OR EXISTS(SELECT 1 FROM public.aulas WHERE turma_disciplina_id=f)
 THEN RAISE EXCEPTION 'Snapshot duplicated, backfilled or wrote a lesson'; END IF;
 -- A matrix mutation invalidates later evidence. Wrong polo is rejected;
 -- historical dated snapshot can retain previous response behavior but
 -- cannot manufacture observation now.
 UPDATE public.curso_matriz SET ativo=ativo WHERE id='00000000-0000-4000-8000-000000000116';
 PERFORM set_config('qa.class',gen_random_uuid()::text,true);
 SET LOCAL ROLE authenticated;
 BEGIN PERFORM public.upsert_frequencias_batch(s,c,d,day,payload);
 EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Wrong polo snapshot succeeded'; END IF;
 PERFORM set_config('qa.class',c::text,true);
 PERFORM public.upsert_frequencias_batch(s,c,d,day-1,payload);
 RESET ROLE;
 IF (SELECT count(*) FROM internal.academic_temporal_eligibility_events_v1 WHERE enrollment_id=m AND kind='observed')<>1
 THEN RAISE EXCEPTION 'Past or denied snapshot created evidence'; END IF;
 SET LOCAL ROLE authenticated;
 PERFORM public.upsert_frequencias_batch(s,c,d,day,payload);
 RESET ROLE;
 IF (SELECT count(*) FROM internal.academic_temporal_eligibility_events_v1 WHERE enrollment_id=m AND kind='observed')<>2
 OR EXISTS(SELECT 1 FROM internal.academic_temporal_eligibility_events_v1 WHERE enrollment_id=legacy)
 THEN RAISE EXCEPTION 'Prospective authorized snapshot did not restore exactly one tracked evidence state'; END IF;
END $assert$;
-- Actual later observed occurrence, not scheduled time or retroactive mark.
INSERT INTO public.aulas(id,escola_id,turma_disciplina_id,data,inicio_real,professor_id)
VALUES('00000000-0000-4000-8000-000000000118','00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000115',
(clock_timestamp() AT TIME ZONE 'Africa/Luanda')::date,clock_timestamp(),'00000000-0000-4000-8000-000000000117');
DO $verify$
DECLARE s uuid:='00000000-0000-4000-8000-000000000001'; m uuid:='00000000-0000-4000-8000-000000000111'; legacy uuid:='00000000-0000-4000-8000-000000000113';
 aula uuid:='00000000-0000-4000-8000-000000000118'; p uuid:='00000000-0000-4000-8000-000000000010'; day date:=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date;
 r jsonb;
BEGIN
 r:=internal.academic_temporal_attendance_eligibility_at_v1(s,m,aula,day,p);
 IF r->>'state'<>'known' OR r->>'active'<>'true' OR r->>'eligible'<>'true'
 OR r->>'matrix_id'<>'00000000-0000-4000-8000-000000000116'
 OR internal.academic_temporal_attendance_eligibility_at_v1(s,legacy,aula,day,p)->>'state'<>'unavailable'
 THEN RAISE EXCEPTION 'Exact future occurrence proof or unknown legacy scope failed: %',r; END IF;
 IF EXISTS(SELECT 1 FROM public.frequencias WHERE aula_id=aula)
 OR EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) n(r)
 WHERE has_function_privilege(n.r,'internal.academic_temporal_eligibility_observe_snapshot_v1(uuid,uuid,uuid,uuid,date)','EXECUTE'))
 THEN RAISE EXCEPTION 'Snapshot wrote attendance or expanded access'; END IF;
END $verify$;
SELECT 'PASS actual authenticated canonical teacher snapshot, no response/mark change, deduplicated current observation, historical/wrong polo refusal, known later tracked occurrence and unavailable legacy';
