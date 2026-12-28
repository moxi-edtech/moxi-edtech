-- One transaction per statement so real observation precedes occurrence.
DO $empty$
BEGIN
 IF EXISTS(SELECT 1 FROM internal.academic_temporal_eligibility_events_v1) THEN RAISE EXCEPTION 'Installation backfilled historical state'; END IF;
END $empty$;
CREATE TABLE internal.qa_eligibility_test_times(key text PRIMARY KEY,observed_time timestamptz);
DO $selection$
DECLARE s uuid:='00000000-0000-4000-8000-000000000001'; m uuid:='00000000-0000-4000-8000-000000000090'; u uuid:='00000000-0000-4000-8000-000000000009'; r jsonb;
BEGIN
 PERFORM set_config('qa.school',s::text,true); PERFORM set_config('qa.actor',u::text,true);
 PERFORM set_config('qa.live','true',true); PERFORM set_config('qa.role','admin_escola',true);
 SET LOCAL ROLE authenticated;
 SELECT public.matricula_curricular_set_v1(s,m,NULL,ARRAY[]::uuid[]) INTO r;
 RESET ROLE;
 IF r->>'revision' IS NULL OR NOT EXISTS(SELECT 1 FROM internal.academic_temporal_eligibility_events_v1 WHERE enrollment_id=m AND kind='observed'
 AND offers->'00000000-0000-4000-8000-000000000092'->>'eligible'='true'
 AND offers->'00000000-0000-4000-8000-000000000093'->>'eligible'='false')
 THEN RAISE EXCEPTION 'Canonical setter did not capture complete selected/unselected set'; END IF;
 INSERT INTO internal.qa_eligibility_test_times VALUES('first',clock_timestamp());
END $selection$;

-- Keep exact occurrence identity. Past lesson before observation, current
-- mandatory and elective lessons after observation; no fabricated attendance.
INSERT INTO public.aulas(id,escola_id,turma_disciplina_id,data,inicio_real,professor_id)
SELECT x.id::uuid,'00000000-0000-4000-8000-000000000001',x.offer::uuid,(x.observed_time AT TIME ZONE 'Africa/Luanda')::date,x.observed_time,'00000000-0000-4000-8000-000000000009'
FROM (SELECT '00000000-0000-4000-8000-000000000103' id,'00000000-0000-4000-8000-000000000092' offer,observed_time-interval '30 seconds' AS observed_time FROM internal.qa_eligibility_test_times WHERE key='first'
UNION ALL SELECT '00000000-0000-4000-8000-000000000104','00000000-0000-4000-8000-000000000092',observed_time FROM internal.qa_eligibility_test_times WHERE key='first'
UNION ALL SELECT '00000000-0000-4000-8000-000000000105','00000000-0000-4000-8000-000000000093',observed_time FROM internal.qa_eligibility_test_times WHERE key='first') x;
UPDATE public.matriculas SET ativo=false,status='desistente' WHERE id='00000000-0000-4000-8000-000000000090';
INSERT INTO public.aulas(id,escola_id,turma_disciplina_id,data,inicio_real,professor_id)
VALUES('00000000-0000-4000-8000-000000000106','00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000092',
(clock_timestamp() AT TIME ZONE 'Africa/Luanda')::date,clock_timestamp(),'00000000-0000-4000-8000-000000000009');
UPDATE public.matriculas SET ativo=true,status='ativo' WHERE id='00000000-0000-4000-8000-000000000090';
-- Physical matrix change invalidates future evidence without changing past.
UPDATE public.curso_matriz SET disciplina_id='00000000-0000-4000-8000-000000000096' WHERE id='00000000-0000-4000-8000-000000000095';
INSERT INTO public.aulas(id,escola_id,turma_disciplina_id,data,inicio_real,professor_id)
VALUES('00000000-0000-4000-8000-000000000107','00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000092',
(clock_timestamp() AT TIME ZONE 'Africa/Luanda')::date,clock_timestamp(),'00000000-0000-4000-8000-000000000009');

DO $resume$
DECLARE s uuid:='00000000-0000-4000-8000-000000000001'; m uuid:='00000000-0000-4000-8000-000000000090'; u uuid:='00000000-0000-4000-8000-000000000009';
 rev uuid; r jsonb;
BEGIN
 SELECT revision INTO rev FROM internal.matricula_curricular_opcoes WHERE matricula_id=m;
 PERFORM set_config('qa.school',s::text,true); PERFORM set_config('qa.actor',u::text,true);
 PERFORM set_config('qa.live','true',true); PERFORM set_config('qa.role','admin_escola',true);
 SET LOCAL ROLE authenticated;
 SELECT public.matricula_curricular_set_v1(s,m,rev,ARRAY[]::uuid[]) INTO r;
 RESET ROLE;
 IF r->>'revision'<>rev::text THEN RAISE EXCEPTION 'Idempotent authorized review changed canonical choice revision'; END IF;
END $resume$;
INSERT INTO public.aulas(id,escola_id,turma_disciplina_id,data,inicio_real,professor_id)
VALUES('00000000-0000-4000-8000-000000000108','00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000092',
(clock_timestamp() AT TIME ZONE 'Africa/Luanda')::date,clock_timestamp(),'00000000-0000-4000-8000-000000000009');

DO $verify$
DECLARE s uuid:='00000000-0000-4000-8000-000000000001'; m uuid:='00000000-0000-4000-8000-000000000090'; p uuid:='00000000-0000-4000-8000-000000000010'; untracked uuid:='00000000-0000-4000-8000-000000000101';
 day date:=(clock_timestamp() AT TIME ZONE 'Africa/Luanda')::date; x record; r jsonb; before_count int; denied boolean;
BEGIN
 FOR x IN SELECT * FROM (VALUES
 ('00000000-0000-4000-8000-000000000103'::uuid,'unavailable',NULL::text,NULL::text),
 ('00000000-0000-4000-8000-000000000104','known','true','true'),
 ('00000000-0000-4000-8000-000000000105','known','true','false'),
 ('00000000-0000-4000-8000-000000000106','known','false','true'),
 ('00000000-0000-4000-8000-000000000107','unavailable',NULL,NULL),
 ('00000000-0000-4000-8000-000000000108','known','true','true')) z(aula,state,active,eligible) LOOP
 r:=internal.academic_temporal_attendance_eligibility_at_v1(s,m,x.aula,day,p);
 IF (r->>'state',r->>'active',r->>'eligible') IS DISTINCT FROM (x.state,x.active,x.eligible)
 THEN RAISE EXCEPTION 'Eligibility evidence mismatch %: %',x.aula,r; END IF;
 END LOOP;
 SELECT count(*) INTO before_count FROM internal.academic_temporal_eligibility_events_v1;
 UPDATE public.matriculas SET ativo=false,status='desistente' WHERE id=untracked;
 IF (SELECT count(*) FROM internal.academic_temporal_eligibility_events_v1)<>before_count THEN RAISE EXCEPTION 'Untracked legacy mutation wrote history'; END IF;
 BEGIN
 UPDATE public.matriculas SET ativo=false,status='desistente' WHERE id=m;
 RAISE EXCEPTION 'qa rollback' USING ERRCODE='P0002';
 EXCEPTION WHEN no_data_found THEN NULL; END;
 IF (SELECT count(*) FROM internal.academic_temporal_eligibility_events_v1)<>before_count OR NOT EXISTS(SELECT 1 FROM public.matriculas WHERE id=m AND ativo AND status='ativo')
 THEN RAISE EXCEPTION 'Rolled back mutation leaked temporal snapshot'; END IF;
 denied:=false;
 BEGIN DELETE FROM internal.academic_temporal_eligibility_events_v1; EXCEPTION WHEN OTHERS THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Append-only state evidence could be deleted'; END IF;
 IF EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) n(r)
 WHERE has_table_privilege(n.r,'internal.academic_temporal_eligibility_events_v1','SELECT')
 OR has_function_privilege(n.r,'internal.academic_temporal_eligibility_observe_v1(uuid,uuid)','EXECUTE')
 OR has_function_privilege(n.r,'internal.academic_temporal_attendance_eligibility_at_v1(uuid,uuid,uuid,date,uuid)','EXECUTE'))
 THEN RAISE EXCEPTION 'Private eligibility evidence exposed'; END IF;
END $verify$;
SELECT 'PASS prospective canonical curricular choice, status withdrawal/reactivation, exact occurrence, no retroactive inference, invalidation/re-observation, rollback and private grants';
