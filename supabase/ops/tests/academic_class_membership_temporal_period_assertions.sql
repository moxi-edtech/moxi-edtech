DO $assert$
DECLARE s uuid:='00000000-0000-4000-8000-000000000001';
 a uuid:='00000000-0000-4000-8000-000000000003'; b uuid:='00000000-0000-4000-8000-000000000004';
 c uuid:='00000000-0000-4000-8000-000000000005'; unrelated uuid:='00000000-0000-4000-8000-000000000050';
 m uuid:='00000000-0000-4000-8000-000000000006'; legacy uuid:='00000000-0000-4000-8000-000000000007';
 untracked uuid:='00000000-0000-4000-8000-000000000008';
 complete uuid:='00000000-0000-4000-8000-000000000051'; empty_m uuid:='00000000-0000-4000-8000-000000000052';
 p uuid:='00000000-0000-4000-8000-000000000010'; p2 uuid:='00000000-0000-4000-8000-000000000011';
 da uuid:='00000000-0000-4000-8000-000000000012'; db uuid:='00000000-0000-4000-8000-000000000013';
 db2 uuid:='00000000-0000-4000-8000-000000000055';
 day date:=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date-2; y uuid:='00000000-0000-4000-8000-000000000002';
 result jsonb; group_a jsonb; group_b jsonb; reasons text[]; role_name text; denied boolean; conflict_id uuid:=gen_random_uuid();
BEGIN
 result:=internal.academic_attendance_period_recorded_v1(s,m,p);
 IF result->>'state'<>'requires_review' OR result->>'closure_ready'<>'false'
 OR result->>'denominator_kind'<>'recorded_rows_in_date_range'
 OR (result->>'recorded_count')::int<>7 OR (result->>'resolved_count')::int<>4 OR (result->>'unresolved_count')::int<>3
 OR (result->>'outside_claim_count')::int<>1 OR (result->>'recorded_only_count')::int<>1
 OR result->'recorded_presence_percent'<>'null'::jsonb
 OR result->'raw_counts'<>jsonb_build_object('presencas',4,'faltas',2,'atrasos',1,'other_status',0)
 THEN RAISE EXCEPTION 'Raw denominator/unresolved evidence changed: %',result; END IF;
 SELECT v INTO group_a FROM jsonb_array_elements(result->'classes') v WHERE v->>'class_id'=a::text;
 SELECT v INTO group_b FROM jsonb_array_elements(result->'classes') v WHERE v->>'class_id'=b::text;
 IF jsonb_array_length(result->'classes')<>2 OR group_a IS NULL OR group_b IS NULL
 OR (group_a->>'recorded_count')::int<>3 OR (group_a->>'faltas')::int<>2 OR (group_a->>'recorded_only_count')::int<>1
 OR group_a->'offerings'->0->>'offering_id'<>da::text
 OR (group_b->>'recorded_count')::int<>1 OR group_b->'offerings'->0->>'offering_id'<>db::text
 THEN RAISE EXCEPTION 'Historical source/target attribution or denominators wrong: %',result; END IF;
 SELECT array_agg(v->>'reason' ORDER BY v->>'reason') INTO reasons FROM jsonb_array_elements(result->'unresolved_evidence') v;
 IF reasons IS DISTINCT FROM ARRAY['claimed_period_outside_dates','class_mismatch','missing_aula','period_mismatch']
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(result->'unresolved_evidence') v WHERE v->>'frequency_id' IS NULL)
 THEN RAISE EXCEPTION 'Explicit unresolved identities/reasons wrong %',result; END IF;

 result:=internal.academic_attendance_period_recorded_v1(s,legacy,p);
 IF result->>'state'<>'requires_review' OR (result->>'recorded_count')::int<>3 OR (result->>'resolved_count')::int<>1
 OR (result->>'unresolved_count')::int<>2 OR (result->>'recorded_only_count')::int<>1
 OR result->'classes'->0->>'class_id'<>a::text OR result->'classes'->0->'offerings'->0->>'offering_id'<>da::text
 OR (SELECT count(*) FROM jsonb_array_elements(result->'unresolved_evidence') v WHERE v->>'reason'='shared_duplicate_evidence')<>2
 THEN RAISE EXCEPTION 'Shared occurrence double counted or legacy origin lost: %',result; END IF;

 result:=internal.academic_attendance_period_recorded_v1(s,complete,p);
 IF result->>'state'<>'recorded_evidence_only' OR result->>'closure_ready'<>'false'
 OR (result->>'recorded_count')::int<>3 OR (result->>'resolved_count')::int<>3 OR (result->>'unresolved_count')::int<>0
 OR (result->>'outside_claim_count')::int<>0 OR (result->>'recorded_presence_percent')::numeric<>33.33
 OR (result->>'frequencia_min_percent')::int<>80
 OR result->'raw_counts'<>jsonb_build_object('presencas',1,'faltas',1,'atrasos',0,'other_status',1)
 THEN RAISE EXCEPTION 'Complete evidence legacy arithmetic or tenant count differs: %',result; END IF;
 SELECT v INTO group_b FROM jsonb_array_elements(result->'classes') v WHERE v->>'class_id'=b::text;
 IF (group_b->>'recorded_count')::int<>2 OR jsonb_array_length(group_b->'offerings')<>2
 OR (SELECT count(*) FROM jsonb_array_elements(group_b->'offerings') v WHERE v->>'offering_id' IN(db::text,db2::text))<>2
 THEN RAISE EXCEPTION 'Offering identity was collapsed %',result; END IF;

 result:=internal.academic_attendance_period_recorded_v1(s,empty_m,p);
 IF result->>'state'<>'recorded_evidence_only' OR result->>'closure_ready'<>'false'
 OR (result->>'recorded_count')::int<>0 OR (result->>'recorded_presence_percent')::numeric<>0
 OR jsonb_array_length(result->'classes')<>0 THEN RAISE EXCEPTION 'Empty evidence invented a roster %',result; END IF;
 IF internal.academic_attendance_period_recorded_v1(s,untracked,p) IS DISTINCT FROM
 jsonb_build_object('state','legacy_untracked','closure_ready',false)
 OR internal.academic_attendance_period_recorded_v1(gen_random_uuid(),complete,p)->>'state'<>'invalid_scope'
 OR internal.academic_attendance_period_recorded_v1(s,complete,gen_random_uuid())->>'state'<>'invalid_scope'
 THEN RAISE EXCEPTION 'Untracked or cross-scope record guessed'; END IF;
 result:=internal.academic_attendance_period_recorded_v1(s,m,p2);
 IF (result->>'recorded_count')::int<>1 OR (result->>'outside_claim_count')::int<>1
 OR (result->>'unresolved_count')::int<>1 OR result->'recorded_presence_percent'<>'null'::jsonb
 THEN RAISE EXCEPTION 'Cross-period claims were silently dropped or counted twice: %',result; END IF;
 IF NOT internal.academic_attendance_class_period_requires_reconciliation_v1(s,a,p)
 OR NOT internal.academic_attendance_class_period_requires_reconciliation_v1(s,b,p2)
 OR NOT internal.academic_attendance_class_period_requires_reconciliation_v1(s,c,p)
 OR internal.academic_attendance_class_period_requires_reconciliation_v1(s,unrelated,p)
 OR internal.academic_attendance_class_period_requires_reconciliation_v1(s,a,p2)
 OR NOT internal.academic_attendance_class_period_requires_reconciliation_v1(gen_random_uuid(),a,p)
 THEN RAISE EXCEPTION 'Conservative class/period boundary and conflicting evidence gate wrong'; END IF;

 INSERT INTO public.periodos_letivos VALUES(conflict_id,s,y,'TRIMESTRE',NULL,day-1,day+1);
 result:=internal.academic_attendance_period_recorded_v1(s,complete,p);
 IF result->>'state'<>'requires_review' OR result->>'calendar_conflict'<>'true'
 OR (result->>'recorded_count')::int<>3 OR (result->>'unresolved_count')::int<>3
 OR jsonb_array_length(result->'classes')<>0 OR result->'recorded_presence_percent'<>'null'::jsonb
 THEN RAISE EXCEPTION 'Overlapping period invented a result %',result; END IF;
 DELETE FROM public.periodos_letivos WHERE id=conflict_id;

 IF EXISTS(SELECT row_data FROM internal.qa_period_before EXCEPT ALL SELECT to_jsonb(f) FROM public.frequencias f)
 OR EXISTS(SELECT to_jsonb(f) FROM public.frequencias f EXCEPT ALL SELECT row_data FROM internal.qa_period_before)
 OR EXISTS(SELECT row_data FROM internal.qa_period_summary_before EXCEPT ALL SELECT to_jsonb(f) FROM public.frequencia_status_periodo f)
 OR EXISTS(SELECT to_jsonb(f) FROM public.frequencia_status_periodo f EXCEPT ALL SELECT row_data FROM internal.qa_period_summary_before)
 OR EXISTS(SELECT row_data FROM internal.qa_period_legacy_before EXCEPT ALL
    SELECT to_jsonb(z) FROM public.frequencia_resumo_periodo(b,p) z WHERE z.matricula_id=untracked)
 OR EXISTS(SELECT to_jsonb(z) FROM public.frequencia_resumo_periodo(b,p) z WHERE z.matricula_id=untracked
    EXCEPT ALL SELECT row_data FROM internal.qa_period_legacy_before)
 THEN RAISE EXCEPTION 'Recorded marks, closed summaries or legacy result changed'; END IF;
 FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
   IF has_function_privilege(role_name,'internal.academic_attendance_period_recorded_v1(uuid,uuid,uuid)','EXECUTE')
   OR has_function_privilege(role_name,'internal.academic_attendance_class_period_requires_reconciliation_v1(uuid,uuid,uuid)','EXECUTE')
   THEN RAISE EXCEPTION 'Private aggregate or gate exposed to %',role_name; END IF;
 END LOOP;
 denied:=false;
 BEGIN SET LOCAL ROLE authenticated;
 PERFORM internal.academic_attendance_period_recorded_v1(s,m,p);
 EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
 RESET ROLE;
 IF NOT denied THEN RAISE EXCEPTION 'Direct application aggregate allowed'; END IF;
END $assert$;
SELECT 'PASS temporal recorded denominator, original class/offering, physical contradictions, legacy parity, private closure gate';
