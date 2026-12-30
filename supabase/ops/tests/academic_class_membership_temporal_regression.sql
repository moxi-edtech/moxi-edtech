\set ON_ERROR_STOP on
-- Runs AFTER real scoped-writer 62/1116/18 fixture. Separate statement: the
-- clock observation is already committed and can be resolved as-of.
DO $test$
DECLARE anchor internal.academic_class_membership_events_v1%ROWTYPE;
 move internal.academic_class_membership_events_v1%ROWTYPE;
 last_move internal.academic_class_membership_events_v1%ROWTYPE;
 seen jsonb; initial jsonb; p jsonb; r jsonb; denied boolean; actor uuid; x uuid; legacy_student uuid;
BEGIN
 SELECT * INTO STRICT anchor FROM internal.academic_class_membership_events_v1 e WHERE e.seq=1 AND
  e.enrollment_id=(SELECT enrollment_id FROM internal.academic_class_membership_events_v1 WHERE seq=3 ORDER BY enrollment_id LIMIT 1);
 SELECT * INTO STRICT move FROM internal.academic_class_membership_events_v1 e WHERE e.enrollment_id=anchor.enrollment_id AND e.seq=2;
 SELECT * INTO STRICT last_move FROM internal.academic_class_membership_events_v1 e WHERE e.enrollment_id=anchor.enrollment_id ORDER BY seq DESC LIMIT 1;
 initial:=internal.academic_class_membership_at_v1(anchor.school_id,anchor.enrollment_id,anchor.academic_year_id,anchor.effective_local_date,anchor.effective_at);
 IF initial->>'state'<>'known_class' OR initial->>'turma_id'<>anchor.target_class_id::text THEN RAISE EXCEPTION 'Anchor missing: %',initial; END IF;
 seen:=internal.academic_class_membership_at_v1(anchor.school_id,anchor.enrollment_id,anchor.academic_year_id,
     ((move.effective_at-interval '1 microsecond') AT TIME ZONE 'Africa/Luanda')::date,move.effective_at-interval '1 microsecond');
 IF seen->>'turma_id'<>anchor.target_class_id::text THEN RAISE EXCEPTION 'Wrong class just before move: %',seen; END IF;
 seen:=internal.academic_class_membership_at_v1(anchor.school_id,anchor.enrollment_id,anchor.academic_year_id,move.effective_local_date,move.effective_at);
 IF seen->>'turma_id'<>move.target_class_id::text THEN RAISE EXCEPTION 'Wrong class at exact move boundary: %',seen; END IF;
 seen:=internal.academic_class_membership_at_v1(anchor.school_id,anchor.enrollment_id,anchor.academic_year_id,last_move.effective_local_date,last_move.effective_at);
 IF seen->>'turma_id'<>last_move.target_class_id::text THEN RAISE EXCEPTION 'Wrong class after second move: %',seen; END IF;
 IF internal.academic_class_membership_at_v1(anchor.school_id,anchor.enrollment_id,anchor.academic_year_id,move.effective_local_date,NULL)->>'state'<>'ambiguous'
 OR internal.academic_class_membership_at_v1(anchor.school_id,anchor.enrollment_id,anchor.academic_year_id,
     ((anchor.effective_at-interval '1 microsecond') AT TIME ZONE 'Africa/Luanda')::date,anchor.effective_at-interval '1 microsecond')->>'state'<>'unknown'
 OR internal.academic_class_membership_at_v1(gen_random_uuid(),anchor.enrollment_id,anchor.academic_year_id,move.effective_local_date,move.effective_at)->>'state'<>'unknown'
 OR internal.academic_class_membership_at_v1(anchor.school_id,anchor.enrollment_id,gen_random_uuid(),move.effective_local_date,move.effective_at)->>'state'<>'unknown'
 OR internal.academic_class_membership_at_v1(anchor.school_id,anchor.enrollment_id,anchor.academic_year_id,move.effective_local_date+1,move.effective_at)->>'state'<>'unknown'
 THEN RAISE EXCEPTION 'Boundary, legacy or foreign scope improperly inferred'; END IF;
 FOREACH x IN ARRAY ARRAY[anchor.enrollment_id] LOOP
   denied:=false;
   BEGIN UPDATE internal.academic_class_membership_events_v1 SET tx=0 WHERE enrollment_id=x;
   EXCEPTION WHEN check_violation THEN denied:=true; END;
   IF NOT denied THEN RAISE EXCEPTION 'Owner UPDATE changed append-only history'; END IF;
   denied:=false;
   BEGIN DELETE FROM internal.academic_class_membership_events_v1 WHERE enrollment_id=x;
   EXCEPTION WHEN check_violation THEN denied:=true; END;
   IF NOT denied THEN RAISE EXCEPTION 'Owner DELETE changed append-only history'; END IF;
 END LOOP;
 denied:=false;
 BEGIN TRUNCATE internal.academic_class_membership_events_v1;
 EXCEPTION WHEN check_violation THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Owner TRUNCATE changed append-only history'; END IF;
 IF EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) n(name)
  WHERE has_table_privilege(n.name,'internal.academic_class_membership_events_v1','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
   OR has_function_privilege(n.name,'internal.academic_class_membership_at_v1(uuid,uuid,uuid,date,timestamptz)','EXECUTE'))
 THEN RAISE EXCEPTION 'Private ledger exposed'; END IF;
 -- Gate off is not a gap in already-tracked membership. Use a reviewed,
 -- canonical reversal with the original actor and same-class equivalence.
 SELECT user_id INTO STRICT actor FROM public.escola_users WHERE escola_id=anchor.school_id LIMIT 1;
 PERFORM set_config('qa.actor',actor::text,true);
 PERFORM set_config('qa.school',anchor.school_id::text,true);
 PERFORM set_config('qa.live','true',true);
 UPDATE public.escola_users SET papel='secretaria' WHERE escola_id=anchor.school_id AND user_id=actor;
 UPDATE klasse_presence_private.institutional_staff_rollout SET academic_temporal_membership_enabled=false WHERE school_id=anchor.school_id;
 SET LOCAL ROLE authenticated;
 p:=public.klasse_class_organization_preview_v1(anchor.school_id,anchor.academic_year_id,anchor.student_id,NULL,move.target_class_id,'individual');
 IF p->>'allow'<>'true' THEN RAISE EXCEPTION 'Canonical reversal not available: %',p; END IF;
 r:=public.klasse_class_organization_apply_v1(anchor.school_id,anchor.academic_year_id,anchor.student_id,last_move.target_class_id,move.target_class_id,
   'individual',p->>'revision','QA reversão temporal confirmada',true);
 RESET ROLE;
 IF r->>'transferred'<>'1' OR NOT EXISTS(SELECT 1 FROM internal.academic_class_membership_events_v1 e WHERE e.enrollment_id=anchor.enrollment_id
   AND e.seq=last_move.seq+1 AND e.target_class_id=move.target_class_id AND e.confirmed_revision=p->>'revision')
 THEN RAISE EXCEPTION 'Gate-off canonical reversal created tracking gap'; END IF;
 -- No historical inference for a legacy enrollment inserted while disabled.
 INSERT INTO public.matriculas(id,escola_id,turma_id,session_id,ano_letivo,ativo,status,aluno_id)
 VALUES(gen_random_uuid(),anchor.school_id,anchor.target_class_id,anchor.academic_year_id,2026,true,'ativo',gen_random_uuid()) RETURNING id,aluno_id INTO x,legacy_student;
 IF internal.academic_class_membership_at_v1(anchor.school_id,x,anchor.academic_year_id,anchor.effective_local_date,NULL)->>'reason'<>'untracked'
 THEN RAISE EXCEPTION 'Historically untracked enrollment guessed'; END IF;
 -- The first confirmed move of a pre-existing enrollment has an observed
 -- origin but no fabricated earlier validity window.
 UPDATE klasse_presence_private.institutional_staff_rollout SET academic_temporal_membership_enabled=true WHERE school_id=anchor.school_id;
 INSERT INTO public.notas(id,escola_id,matricula_id,avaliacao_id,valor)
 SELECT gen_random_uuid(),anchor.school_id,x,a.id,12 FROM public.avaliacoes a
 JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id WHERE td.turma_id=anchor.target_class_id;
 SET LOCAL ROLE authenticated;
 p:=public.klasse_class_organization_preview_v1(anchor.school_id,anchor.academic_year_id,legacy_student,NULL,move.target_class_id,'individual');
 IF p->>'allow'<>'true' THEN RAISE EXCEPTION 'Legacy first move review unexpectedly blocked: %',p; END IF;
 r:=public.klasse_class_organization_apply_v1(anchor.school_id,anchor.academic_year_id,legacy_student,anchor.target_class_id,move.target_class_id,
    'individual',p->>'revision','QA primeira transferência com registo',true);
 RESET ROLE;
 IF r->>'transferred'<>'1' OR (SELECT count(*) FROM internal.academic_class_membership_events_v1 e WHERE e.enrollment_id=x)<>1
 OR NOT EXISTS(SELECT 1 FROM internal.academic_class_membership_events_v1 e WHERE e.enrollment_id=x AND e.seq=1 AND e.event_kind='individual'
    AND e.source_class_id=anchor.target_class_id AND e.target_class_id=move.target_class_id)
 THEN RAISE EXCEPTION 'First move invented a historical anchor'; END IF;

END $test$;
SELECT 'ACADEMIC_TEMPORAL_MEMBERSHIP_WRITER_BOUNDARY_ROLLBACK_REVERSAL_OK' AS result;
