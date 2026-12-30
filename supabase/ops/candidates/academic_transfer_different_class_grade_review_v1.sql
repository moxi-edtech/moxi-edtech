-- Phase 3b: explicit different-class grade review manifest. This is not
-- a promotion, legal equivalence certificate or applied transfer.
BEGIN;
SET LOCAL lock_timeout='3s';
DO $pre$
DECLARE x record;
BEGIN
 IF to_regprocedure('internal.academic_exam_historical_identity_v1(uuid,uuid,uuid)') IS NULL
 OR EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout WHERE academic_temporal_membership_enabled)
 THEN RAISE EXCEPTION 'DIFFERENT_CLASS_REVIEW_PHASE_REQUIRED_INACTIVE'; END IF;
 FOR x IN SELECT * FROM (VALUES
 ('public.course_transfer_history_v1(uuid,uuid)','db9070ec8ab54c43a543abab6d63058d','{postgres=X/postgres,authenticated=X/postgres}'),
 ('internal.course_transfer_plan_v1(uuid,uuid,uuid,boolean)','455f395b32973dfe4b99698ef43ed7c6','{postgres=X/postgres}'),
 ('internal.course_transfer_plan_v1(uuid,uuid,uuid)','5f4b3dfe0448c81493a992fc26fe256c','{postgres=X/postgres}'),
 ('public.klasse_class_organization_history_v1(uuid,uuid,uuid)','f3f70aff3d8f511e4cdd5ace7c39a0e5','{postgres=X/postgres,authenticated=X/postgres}'),
 ('public.reconcile_course_transfer_v1(uuid,uuid,uuid,text,text)','37e0a3d6ed1404cc2e485e475abe77ed','{postgres=X/postgres,authenticated=X/postgres}'),
 ('internal.course_transfer_grade_map_v1(uuid,uuid,uuid)','14219f48bc53ef5f22a8342ef31865e0','{postgres=X/postgres}'),
 ('klasse_private.class_organization_allowed(uuid)','fe318af8d99febbb9d9f7d5a2bb8d5fb','{postgres=X/postgres}'),
 ('klasse_private.class_organization_assert_scope(uuid,uuid,uuid,uuid,uuid)','308d0ab6d46f3cdc46fa11daafb46b7d','{postgres=X/postgres}')
 ) v(signature,fingerprint,acl) LOOP
 IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=to_regprocedure(x.signature) AND p.proowner='postgres'::regrole
 AND md5(pg_get_functiondef(p.oid))=x.fingerprint AND p.proacl::text=x.acl)
 THEN RAISE EXCEPTION 'DIFFERENT_CLASS_REVIEW_BASELINE_CHANGED: %',x.signature; END IF;
 END LOOP;
END $pre$;

CREATE TABLE internal.academic_different_class_grade_reviews_v1(
 id uuid DEFAULT gen_random_uuid() PRIMARY KEY,school_id uuid NOT NULL,enrollment_id uuid NOT NULL,student_id uuid NOT NULL,year_id uuid NOT NULL,
 source_class_id uuid NOT NULL,target_class_id uuid NOT NULL,actor_id uuid NOT NULL,reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 reviewed_revision text NOT NULL CHECK(reviewed_revision ~ '^[0-9a-f]{64}$'), reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 10 AND 300),
 evidence jsonb NOT NULL,decisions jsonb NOT NULL, review_state text NOT NULL DEFAULT 'reviewed_not_applied'
 CHECK(review_state='reviewed_not_applied'), CHECK(source_class_id<>target_class_id));
ALTER TABLE internal.academic_different_class_grade_reviews_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON internal.academic_different_class_grade_reviews_v1 FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX academic_different_class_grade_reviews_enrollment_v1 ON internal.academic_different_class_grade_reviews_v1(school_id,enrollment_id,reviewed_at);
CREATE FUNCTION internal.academic_different_class_review_immutable_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $immutable$
BEGIN RAISE EXCEPTION 'DIFFERENT_CLASS_GRADE_REVIEW_APPEND_ONLY' USING ERRCODE='23514'; END $immutable$;
REVOKE ALL ON FUNCTION internal.academic_different_class_review_immutable_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER different_class_grade_review_immutable_rows BEFORE UPDATE OR DELETE ON internal.academic_different_class_grade_reviews_v1
 FOR EACH ROW EXECUTE FUNCTION internal.academic_different_class_review_immutable_v1();
CREATE TRIGGER different_class_grade_review_immutable_truncate BEFORE TRUNCATE ON internal.academic_different_class_grade_reviews_v1
 FOR EACH STATEMENT EXECUTE FUNCTION internal.academic_different_class_review_immutable_v1();

-- Preserve every source note, even a broken academic reference. A match
-- across class on canonical discipline, exact component/period/scale/model
-- is only a candidate; it is never a certified regulatory equivalence.
CREATE FUNCTION internal.academic_different_class_grade_plan_v1(p_school uuid,p_enrollment uuid,p_target uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $plan$
DECLARE m public.matriculas%ROWTYPE; s public.turmas%ROWTYPE; d public.turmas%ROWTYPE; entries jsonb; evidence jsonb; revision text; v_count int;
BEGIN
 SELECT * INTO m FROM public.matriculas WHERE id=p_enrollment AND escola_id=p_school;
 IF NOT FOUND OR m.turma_id IS NULL OR m.session_id IS NULL OR auth.uid() IS NULL
 THEN RAISE EXCEPTION 'DIFFERENT_CLASS_REVIEW_FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM klasse_private.class_organization_assert_scope(p_school,m.turma_id,p_target,m.session_id,m.aluno_id);
 SELECT * INTO s FROM public.turmas WHERE id=m.turma_id AND escola_id=p_school;
 SELECT * INTO d FROM public.turmas WHERE id=p_target AND escola_id=p_school;
 IF s.id IS NULL OR d.id IS NULL OR s.id=d.id OR s.classe_id IS NULL OR d.classe_id IS NULL OR s.classe_id=d.classe_id
 OR s.curso_id IS NULL OR d.curso_id IS NULL OR s.session_id IS DISTINCT FROM m.session_id OR d.session_id IS DISTINCT FROM m.session_id
 OR s.ano_letivo_id IS DISTINCT FROM m.session_id OR d.ano_letivo_id IS DISTINCT FROM m.session_id
 OR NOT m.ativo OR m.status<>'ativo' OR s.status_validacao<>'ativo' OR d.status_validacao<>'ativo'
 OR s.status_fecho<>'ABERTO' OR d.status_fecho<>'ABERTO'
 THEN RAISE EXCEPTION 'DIFFERENT_CLASS_REVIEW_CONTEXT_INVALID' USING ERRCODE='23514'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.curso_matriz cm JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
 WHERE cm.escola_id=p_school AND cm.curso_id=d.curso_id AND cm.classe_id=d.classe_id AND cm.ativo
 AND cc.ano_letivo_id=m.session_id AND cc.status='published')
 THEN RAISE EXCEPTION 'DIFFERENT_CLASS_DESTINATION_NOT_PUBLISHED' USING ERRCODE='23514'; END IF;
 WITH source_rows AS (
 SELECT n.id note_id,to_jsonb(n) note_row,to_jsonb(a) assessment_row,to_jsonb(td) offering_row,to_jsonb(cm) matrix_row,
 a.id assessment_id, a.ano_letivo, a.trimestre,a.periodo_letivo_id,a.tipo,a.peso,a.nota_max,
 td.avaliacao_modelo_snapshot,cm.disciplina_id,
 coalesce(a.id IS NOT NULL AND td.id IS NOT NULL AND cm.id IS NOT NULL AND cc.id IS NOT NULL
 AND td.turma_id=s.id AND cm.classe_id=s.classe_id AND cm.curso_id=s.curso_id AND cm.ativo
 AND cc.ano_letivo_id=m.session_id AND cc.status='published'
 AND pl.ano_letivo_id=m.session_id AND pl.tipo::text='TRIMESTRE' AND pl.offering_id IS NULL
 AND a.ano_letivo=s.ano_letivo,false) valid_source
 FROM public.notas n
 LEFT JOIN public.avaliacoes a ON a.id=n.avaliacao_id AND a.escola_id=n.escola_id
 LEFT JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id AND td.escola_id=n.escola_id
 LEFT JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=n.escola_id
 LEFT JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=n.escola_id
 LEFT JOIN public.periodos_letivos pl ON pl.id=a.periodo_letivo_id AND pl.escola_id=n.escola_id
 WHERE n.escola_id=p_school AND n.matricula_id=m.id
 ), destination_curriculum AS (
 SELECT cm.* FROM public.curso_matriz cm
 JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
 WHERE cm.escola_id=p_school AND cm.curso_id=d.curso_id AND cm.classe_id=d.classe_id AND cm.ativo
 AND cc.ano_letivo_id=m.session_id AND cc.status='published'
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('note_id',sr.note_id,'note',sr.note_row,'assessment',sr.assessment_row,
 'offering',sr.offering_row,'matrix',sr.matrix_row,'canonical_discipline_id',sr.disciplina_id,
 'disposition',CASE WHEN NOT sr.valid_source THEN 'unresolved_source'
  WHEN NOT EXISTS(SELECT 1 FROM destination_curriculum q WHERE q.disciplina_id=sr.disciplina_id) THEN 'history_only'
  ELSE 'equivalence_review_required' END,
 'candidates',CASE WHEN sr.valid_source THEN x.candidates ELSE '[]'::jsonb END)
 ORDER BY sr.note_id),'[]'::jsonb) INTO entries
 FROM source_rows sr CROSS JOIN LATERAL (
 SELECT coalesce(jsonb_agg(jsonb_build_object('assessment',to_jsonb(da),'offering',to_jsonb(dt),'matrix',to_jsonb(dm))
 ORDER BY da.id),'[]'::jsonb) candidates
 FROM destination_curriculum dm JOIN public.turma_disciplinas dt ON dt.curso_matriz_id=dm.id AND dt.escola_id=p_school AND dt.turma_id=d.id
 JOIN public.avaliacoes da ON da.turma_disciplina_id=dt.id AND da.escola_id=p_school
 WHERE dm.disciplina_id=sr.disciplina_id AND da.ano_letivo=sr.ano_letivo AND da.trimestre=sr.trimestre
 AND da.periodo_letivo_id=sr.periodo_letivo_id AND upper(trim(da.tipo))=upper(trim(sr.tipo))
 AND da.peso IS NOT DISTINCT FROM sr.peso AND da.nota_max IS NOT DISTINCT FROM sr.nota_max
 AND sr.nota_max IS NOT NULL AND sr.avaliacao_modelo_snapshot IS NOT NULL AND dt.avaliacao_modelo_snapshot=sr.avaliacao_modelo_snapshot
 ) x;
 SELECT count(*) INTO v_count FROM public.notas WHERE escola_id=p_school AND matricula_id=m.id;
 IF v_count<>jsonb_array_length(entries) THEN RAISE EXCEPTION 'DIFFERENT_CLASS_REVIEW_SOURCE_COUNT_CHANGED'; END IF;
 evidence:=jsonb_build_object('school_id',p_school,'enrollment',to_jsonb(m),'source',to_jsonb(s),'destination',to_jsonb(d),
 'notes',entries,'source_count',v_count,'application_ready',false);
 revision:=encode(sha256(convert_to(evidence::text,'UTF8')),'hex');
 RETURN evidence||jsonb_build_object('revision',revision);
END $plan$;
REVOKE ALL ON FUNCTION internal.academic_different_class_grade_plan_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Private reviewed record only. Preserve all live notes/assessments; even
-- explicitly selected canonical candidate is pending legal equivalence,
-- not an applied mapping. Any actual future execution must rereview.
CREATE FUNCTION internal.academic_different_class_grade_review_v1(p_school uuid,p_enrollment uuid,p_target uuid,p_revision text,p_reason text,p_decisions jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $review$
DECLARE m public.matriculas%ROWTYPE; source_id uuid; plan jsonb; note jsonb; choice jsonb; resolved jsonb:='[]'::jsonb; review_id uuid; cnt int;
BEGIN
 IF auth.uid() IS NULL OR p_revision IS NULL OR p_revision !~ '^[0-9a-f]{64}$'
 OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 10 AND 300
 OR jsonb_typeof(p_decisions) IS DISTINCT FROM 'array'
 THEN RAISE EXCEPTION 'DIFFERENT_CLASS_REVIEW_INVALID' USING ERRCODE='22023'; END IF;
 SELECT turma_id INTO source_id FROM public.matriculas WHERE id=p_enrollment AND escola_id=p_school;
 IF source_id IS NULL THEN RAISE EXCEPTION 'DIFFERENT_CLASS_REVIEW_FORBIDDEN' USING ERRCODE='42501'; END IF;
 -- Authorize before any locks that could disclose unrelated activity.
 PERFORM internal.academic_different_class_grade_plan_v1(p_school,p_enrollment,p_target);
 BEGIN
 PERFORM 1 FROM public.turmas WHERE escola_id=p_school AND id IN(source_id,p_target) ORDER BY id FOR UPDATE NOWAIT;
 SELECT * INTO m FROM public.matriculas WHERE id=p_enrollment AND escola_id=p_school AND turma_id=source_id FOR UPDATE NOWAIT;
 IF NOT FOUND THEN RAISE EXCEPTION 'DIFFERENT_CLASS_REVIEW_STALE' USING ERRCODE='PT409'; END IF;
 PERFORM 1 FROM public.turma_disciplinas td JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
 JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
 WHERE td.escola_id=p_school AND td.turma_id IN(source_id,p_target) ORDER BY td.id FOR SHARE OF td,cm,cc NOWAIT;
 PERFORM 1 FROM public.avaliacoes a JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id AND td.escola_id=a.escola_id
 WHERE a.escola_id=p_school AND td.turma_id IN(source_id,p_target) ORDER BY a.id FOR SHARE OF a NOWAIT;
 PERFORM 1 FROM public.notas n WHERE n.escola_id=p_school AND n.matricula_id=p_enrollment ORDER BY n.id FOR SHARE NOWAIT;
 EXCEPTION WHEN lock_not_available THEN RAISE EXCEPTION 'DIFFERENT_CLASS_REVIEW_CONCURRENT' USING ERRCODE='PT409'; END;
 plan:=internal.academic_different_class_grade_plan_v1(p_school,p_enrollment,p_target);
 IF plan->>'revision' IS DISTINCT FROM p_revision THEN RAISE EXCEPTION 'DIFFERENT_CLASS_REVIEW_STALE' USING ERRCODE='PT409'; END IF;
 cnt:=(plan->>'source_count')::int;
 IF jsonb_array_length(p_decisions)<>cnt OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_decisions) x
 WHERE jsonb_typeof(x)<>'object' OR x->>'note_id' IS NULL OR x->>'choice' NOT IN ('history_only','equivalence_candidate'))
 OR (SELECT count(DISTINCT x->>'note_id') FROM jsonb_array_elements(p_decisions) x)<>cnt
 THEN RAISE EXCEPTION 'DIFFERENT_CLASS_REVIEW_INCOMPLETE' USING ERRCODE='22023'; END IF;
 FOR note IN SELECT value FROM jsonb_array_elements(plan->'notes') LOOP
 SELECT value INTO choice FROM jsonb_array_elements(p_decisions) WHERE value->>'note_id'=note->>'note_id';
 IF NOT FOUND OR note->>'disposition'='unresolved_source' THEN RAISE EXCEPTION 'DIFFERENT_CLASS_REVIEW_UNRESOLVED_SOURCE' USING ERRCODE='PT409'; END IF;
 IF choice->>'choice'='history_only' AND choice->>'target_assessment' IS NULL THEN
 resolved:=resolved||jsonb_build_array(jsonb_build_object('note_id',note->>'note_id','choice','history_only_confirmed','source_assessment',note->'assessment'->>'id'));
 ELSIF choice->>'choice'='equivalence_candidate' AND note->>'disposition'='equivalence_review_required'
 AND EXISTS(SELECT 1 FROM jsonb_array_elements(note->'candidates') candidate
 WHERE candidate->'assessment'->>'id'=choice->>'target_assessment')
 THEN resolved:=resolved||jsonb_build_array(jsonb_build_object('note_id',note->>'note_id','choice','equivalence_review_required',
 'source_assessment',note->'assessment'->>'id','target_assessment',choice->>'target_assessment','approved',false));
 ELSE RAISE EXCEPTION 'DIFFERENT_CLASS_REVIEW_MAPPING_NOT_PROVED' USING ERRCODE='23514'; END IF;
 END LOOP;
 INSERT INTO internal.academic_different_class_grade_reviews_v1(school_id,enrollment_id,student_id,year_id,source_class_id,target_class_id,actor_id,reviewed_revision,reason,evidence,decisions)
 VALUES(p_school,m.id,m.aluno_id,m.session_id,source_id,p_target,auth.uid(),p_revision,btrim(p_reason),plan,resolved)
 RETURNING id INTO review_id;
 RETURN jsonb_build_object('review_id',review_id,'source_count',cnt,'review_state','reviewed_not_applied','application_ready',false);
END $review$;
REVOKE ALL ON FUNCTION internal.academic_different_class_grade_review_v1(uuid,uuid,uuid,text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
-- Narrow authenticated user-facing review boundary, equivalent authority
-- to existing class organization/history. Expose only the necessary
-- choices, not archived row metadata or internal evidence objects.
CREATE FUNCTION public.klasse_class_organization_grade_review_preview_v1(p_school uuid,p_enrollment uuid,p_target uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $preview$
DECLARE p jsonb; notes jsonb; previous jsonb;
BEGIN
 p:=internal.academic_different_class_grade_plan_v1(p_school,p_enrollment,p_target);
 SELECT coalesce(jsonb_agg(jsonb_build_object('note_id',x->>'note_id','source_assessment_id',x->'assessment'->>'id',
 'discipline_id',x->>'canonical_discipline_id','discipline',(SELECT d.nome FROM public.disciplinas_catalogo d
  WHERE d.escola_id=p_school AND d.id=(x->>'canonical_discipline_id')::uuid),
 'component',x->'assessment'->>'tipo','term',x->'assessment'->'trimestre','value',x->'note'->'valor',
 'exempt',coalesce(x->'note'->'is_isento'='true'::jsonb,false),'disposition',x->>'disposition',
 'candidates',(SELECT coalesce(jsonb_agg(jsonb_build_object('assessment_id',v->'assessment'->>'id',
 'component',v->'assessment'->>'tipo','term',v->'assessment'->'trimestre','approved',false)
 ORDER BY v->'assessment'->>'id'),'[]'::jsonb) FROM jsonb_array_elements(x->'candidates') v))
 ORDER BY x->>'note_id'),'[]'::jsonb) INTO notes FROM jsonb_array_elements(p->'notes') x;
 SELECT jsonb_build_object('review_id',r.id,'review_state',r.review_state,'reviewed_at',r.reviewed_at,
  'stale',r.reviewed_revision IS DISTINCT FROM p->>'revision','decisions',r.decisions,'application_ready',false)
 INTO previous FROM internal.academic_different_class_grade_reviews_v1 r
 WHERE r.school_id=p_school AND r.enrollment_id=p_enrollment AND r.source_class_id=(p->'source'->>'id')::uuid
 AND r.target_class_id=p_target ORDER BY r.reviewed_at DESC,r.id DESC LIMIT 1;
 RETURN jsonb_build_object('revision',p->>'revision','source_class_id',p->'source'->>'id','target_class_id',p_target,
 'source_count',p->'source_count','notes',notes,'application_ready',false,'latest_review',previous);
END $preview$;
REVOKE ALL ON FUNCTION public.klasse_class_organization_grade_review_preview_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_class_organization_grade_review_preview_v1(uuid,uuid,uuid) TO authenticated;
CREATE FUNCTION public.klasse_class_organization_grade_review_confirm_v1(p_school uuid,p_enrollment uuid,p_target uuid,p_revision text,p_reason text,p_decisions jsonb)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $confirm$
 SELECT internal.academic_different_class_grade_review_v1(p_school,p_enrollment,p_target,p_revision,p_reason,p_decisions)
$confirm$;
REVOKE ALL ON FUNCTION public.klasse_class_organization_grade_review_confirm_v1(uuid,uuid,uuid,text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_class_organization_grade_review_confirm_v1(uuid,uuid,uuid,text,text,jsonb) TO authenticated;
COMMIT;
