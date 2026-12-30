DO $assert$
DECLARE s uuid:='00000000-0000-4000-8000-000000000001'; src uuid:='00000000-0000-4000-8000-000000000220'; dst uuid:='00000000-0000-4000-8000-000000000221';
 m uuid:='00000000-0000-4000-8000-000000000224'; student uuid:='00000000-0000-4000-8000-000000000225';
 orphan_m uuid:='00000000-0000-4000-8000-000000000227'; orphan_student uuid:='00000000-0000-4000-8000-000000000228';
 n1 uuid:='00000000-0000-4000-8000-000000000241'; n2 uuid:='00000000-0000-4000-8000-000000000242'; orphan_note uuid:='00000000-0000-4000-8000-000000000243';
 da1 uuid:='00000000-0000-4000-8000-000000000239'; da2 uuid:='00000000-0000-4000-8000-000000000240'; duplicate uuid:='00000000-0000-4000-8000-000000000244';
 u uuid:='00000000-0000-4000-8000-000000000009'; plan jsonb; revised jsonb; r jsonb; manifest jsonb; e1 jsonb; e2 jsonb;
 choices jsonb; ui jsonb; original_notes jsonb; original_assessments jsonb; orig_m jsonb; denied boolean;
BEGIN
 IF EXISTS(SELECT 1 FROM internal.academic_different_class_grade_reviews_v1) THEN RAISE EXCEPTION 'Review install fabricated history'; END IF;
 PERFORM set_config('qa.school',s::text,true); PERFORM set_config('qa.actor',u::text,true); PERFORM set_config('qa.role','admin_escola',true);
 PERFORM set_config('qa.live','true',true); PERFORM set_config('qa.class',src::text,true); PERFORM set_config('qa.class2',dst::text,true);
 PERFORM set_config('qa.student',student::text,true);
 -- Existing low-level map would find identical canonical component; its
 -- production plan rejects different classes. New manifest must not infer
 -- equivalence from the candidate even if the low-level map says equivalent.
 IF NOT EXISTS(SELECT 1 FROM internal.course_transfer_grade_map_v1(s,m,dst) x WHERE x.note_id=n1 AND x.target_assessment=da1 AND x.disposition='equivalent')
 THEN RAISE EXCEPTION 'Expected exact low-level comparison counterexample'; END IF;
 plan:=internal.academic_different_class_grade_plan_v1(s,m,dst);
 SET LOCAL ROLE authenticated;
 ui:=public.klasse_class_organization_grade_review_preview_v1(s,m,dst);
 RESET ROLE;
 IF ui->>'revision' IS DISTINCT FROM plan->>'revision' OR ui->>'application_ready'<>'false'
 OR ui->'notes'->0 ? 'note' OR ui->'notes'->0 ? 'matrix' OR (ui->'notes'->0->'candidates'->0->>'approved')<>'false'
 THEN RAISE EXCEPTION 'Authenticated review preview exposed private evidence or approved a candidate'; END IF;
 SELECT value INTO e1 FROM jsonb_array_elements(plan->'notes') WHERE value->>'note_id'=n1::text;
 SELECT value INTO e2 FROM jsonb_array_elements(plan->'notes') WHERE value->>'note_id'=n2::text;
 IF plan->>'source_count'<>'2' OR plan->>'application_ready'<>'false' OR e1->>'disposition'<>'equivalence_review_required'
 OR jsonb_array_length(e1->'candidates')<>1 OR e1->'candidates'->0->'assessment'->>'id'<>da1::text
 OR e2->>'disposition'<>'history_only' OR e2->'candidates' IS DISTINCT FROM '[]'::jsonb
 THEN RAISE EXCEPTION 'Different-class plan invented a mapping or lost a source note: %',plan; END IF;
 -- Same display name in different canonical UUID does not qualify.
 choices:=jsonb_build_array(jsonb_build_object('note_id',n1,'choice','equivalence_candidate','target_assessment',da2),
 jsonb_build_object('note_id',n2,'choice','history_only'));
 denied:=false;
 BEGIN PERFORM internal.academic_different_class_grade_review_v1(s,m,dst,plan->>'revision','Revisão da correcção de classe',choices);
 EXCEPTION WHEN check_violation THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Review accepted unmatched destination assessment'; END IF;
 choices:=jsonb_build_array(jsonb_build_object('note_id',n1,'choice','history_only'));
 denied:=false;
 BEGIN PERFORM internal.academic_different_class_grade_review_v1(s,m,dst,plan->>'revision','Revisão da correcção de classe',choices);
 EXCEPTION WHEN invalid_parameter_value THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Incomplete note decisions accepted'; END IF;
 -- Concurrent/deliberate target drift invalidates reviewed revision.
 INSERT INTO public.avaliacoes(id,escola_id,turma_disciplina_id,periodo_letivo_id,nome,peso,nota_max,ano_letivo,trimestre,tipo)
 SELECT duplicate,escola_id,turma_disciplina_id,periodo_letivo_id,nome,peso,nota_max,ano_letivo,trimestre,tipo FROM public.avaliacoes WHERE id=da1;
 choices:=jsonb_build_array(jsonb_build_object('note_id',n1,'choice','equivalence_candidate','target_assessment',da1),
 jsonb_build_object('note_id',n2,'choice','history_only'));
 denied:=false;
 BEGIN PERFORM internal.academic_different_class_grade_review_v1(s,m,dst,plan->>'revision','Revisão da correcção de classe',choices);
 EXCEPTION WHEN SQLSTATE 'PT409' THEN IF SQLERRM<>'DIFFERENT_CLASS_REVIEW_STALE' THEN RAISE; END IF; denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Stale mapping accepted after actual target assessment changed'; END IF;
 revised:=internal.academic_different_class_grade_plan_v1(s,m,dst);
 SELECT value INTO e1 FROM jsonb_array_elements(revised->'notes') WHERE value->>'note_id'=n1::text;
 IF jsonb_array_length(e1->'candidates')<>2 OR e1->>'disposition'<>'equivalence_review_required'
 THEN RAISE EXCEPTION 'Duplicate candidate collapsed into false equivalence'; END IF;

 -- The successful review records exact selected candidate as still pending
 -- and explicitly retains the other source note. No live record alteration.
 SELECT jsonb_agg(to_jsonb(n) ORDER BY n.id) INTO original_notes FROM public.notas n;
 SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) INTO original_assessments FROM public.avaliacoes a;
 SELECT to_jsonb(q) INTO orig_m FROM public.matriculas q WHERE q.id=m;
 SET LOCAL ROLE authenticated;
 r:=public.klasse_class_organization_grade_review_confirm_v1(s,m,dst,revised->>'revision','Revisão da correcção de classe',choices);
 ui:=public.klasse_class_organization_grade_review_preview_v1(s,m,dst);
 RESET ROLE;
 IF ui->'latest_review'->>'review_id' IS DISTINCT FROM r->>'review_id'
 OR ui->'latest_review'->>'stale'<>'false' OR ui->'latest_review'->>'application_ready'<>'false'
 THEN RAISE EXCEPTION 'Reviewed operation not retrievable through scoped preview'; END IF;
 SELECT to_jsonb(q) INTO manifest FROM internal.academic_different_class_grade_reviews_v1 q WHERE q.id=(r->>'review_id')::uuid;
 IF r->>'application_ready'<>'false' OR r->>'review_state'<>'reviewed_not_applied'
 OR manifest->'decisions'->0->>'choice'<>'equivalence_review_required' OR manifest->'decisions'->0->>'approved'<>'false'
 OR manifest->'decisions'->1->>'choice'<>'history_only_confirmed'
 OR manifest->'evidence'->'notes'->0->'note'->>'valor'<>'14.25'
 OR manifest->'evidence'->'notes'->1->'note'->>'valor'<>'8'
 OR (SELECT jsonb_agg(to_jsonb(n) ORDER BY n.id) FROM public.notas n) IS DISTINCT FROM original_notes
 OR (SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM public.avaliacoes a) IS DISTINCT FROM original_assessments
 OR (SELECT to_jsonb(q) FROM public.matriculas q WHERE q.id=m) IS DISTINCT FROM orig_m
 THEN RAISE EXCEPTION 'Reviewed manifest changed live data or certified pending equivalence: %',manifest; END IF;
 -- Broken source remains visible in preview and fails closed on review.
 PERFORM set_config('qa.student',orphan_student::text,true);
 plan:=internal.academic_different_class_grade_plan_v1(s,orphan_m,dst);
 IF plan->>'source_count'<>'1' OR plan->'notes'->0->>'disposition'<>'unresolved_source'
 OR plan->'notes'->0->'note'->>'valor'<>'9' THEN RAISE EXCEPTION 'Orphan note vanished from review'; END IF;
 denied:=false;
 BEGIN PERFORM internal.academic_different_class_grade_review_v1(s,orphan_m,dst,plan->>'revision','Revisão da correcção de classe',
 jsonb_build_array(jsonb_build_object('note_id',orphan_note,'choice','history_only')));
 EXCEPTION WHEN SQLSTATE 'PT409' THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Unresolved source certified'; END IF;
 -- Same original authority: both source and destination polo and student.
 PERFORM set_config('qa.student',student::text,true); PERFORM set_config('qa.class2',gen_random_uuid()::text,true);
 denied:=false;
 SET LOCAL ROLE authenticated;
 BEGIN PERFORM public.klasse_class_organization_grade_review_preview_v1(s,m,dst); EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
 RESET ROLE;
 IF NOT denied THEN RAISE EXCEPTION 'Wrong destination polo review exposed'; END IF;
 denied:=false;
 BEGIN DELETE FROM internal.academic_different_class_grade_reviews_v1; EXCEPTION WHEN check_violation THEN denied:=true; END;
 IF NOT denied OR (SELECT count(*) FROM internal.academic_different_class_grade_reviews_v1)<>1
 OR EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) n(r)
 WHERE has_table_privilege(n.r,'internal.academic_different_class_grade_reviews_v1','SELECT')
 OR has_function_privilege(n.r,'internal.academic_different_class_grade_plan_v1(uuid,uuid,uuid)','EXECUTE')
 OR has_function_privilege(n.r,'internal.academic_different_class_grade_review_v1(uuid,uuid,uuid,text,text,jsonb)','EXECUTE'))
 THEN RAISE EXCEPTION 'Review manifest was exposed or lost'; END IF;
 IF EXISTS(SELECT 1 FROM unnest(ARRAY['anon','service_role']) n(r) WHERE
  has_function_privilege(n.r,'public.klasse_class_organization_grade_review_preview_v1(uuid,uuid,uuid)','EXECUTE') OR
  has_function_privilege(n.r,'public.klasse_class_organization_grade_review_confirm_v1(uuid,uuid,uuid,text,text,jsonb)','EXECUTE')) THEN RAISE EXCEPTION 'Public review escaped authenticated scope'; END IF;
END $assert$;
SELECT 'PASS different-class exact canonical candidate not approved, same-name distinct UUID history-only, duplicate/stale revision rejection, authenticated preview/confirm and reload preserve all notes and assessments, unresolved source and scope refusal';
