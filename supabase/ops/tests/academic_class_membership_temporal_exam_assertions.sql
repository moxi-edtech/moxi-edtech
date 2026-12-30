DO $assert$
DECLARE s uuid:='00000000-0000-4000-8000-000000000001'; m uuid:='00000000-0000-4000-8000-000000000111';
 student uuid:='00000000-0000-4000-8000-000000000112'; legacy uuid:='00000000-0000-4000-8000-000000000113'; legacy_student uuid:='00000000-0000-4000-8000-000000000114';
 old_m uuid:='00000000-0000-4000-8000-000000000006'; a uuid:='00000000-0000-4000-8000-000000000003'; source_td uuid:='00000000-0000-4000-8000-000000000012';
 f uuid:='00000000-0000-4000-8000-000000000115'; sess uuid:='00000000-0000-4000-8000-000000000203'; comp uuid:='00000000-0000-4000-8000-000000000204';
 v_result_id uuid:='00000000-0000-4000-8000-000000000213'; legacy_result uuid:='00000000-0000-4000-8000-000000000214';
 u uuid:='00000000-0000-4000-8000-000000000009'; ctx jsonb; v record; denied boolean;
BEGIN
 IF EXISTS(SELECT 1 FROM internal.academic_exam_identity_events_v1) THEN RAISE EXCEPTION 'Exam identity installation backfilled'; END IF;
 ctx:=internal.academic_exam_historical_identity_v1(s,old_m,'00000000-0000-4000-8000-000000000210');
 IF ctx->>'state'<>'recorded_only' OR ctx->>'class_id'<>a::text OR ctx->>'offering_id'<>source_td::text
 OR ctx->>'sitting_at' IS NOT NULL OR ctx->>'target_kind'<>'regular'
 THEN RAISE EXCEPTION 'Historical exam did not retain exact original offering without fabricated date: %',ctx; END IF;
 ctx:=internal.academic_exam_historical_identity_v1(s,m,'00000000-0000-4000-8000-000000000211');
 IF ctx->>'state'<>'recorded_only' OR ctx->>'target_kind'<>'pap' OR ctx->>'offering_id' IS NOT NULL THEN RAISE EXCEPTION 'PAP was interpreted as curricular grade'; END IF;
 ctx:=internal.academic_exam_historical_identity_v1(s,m,'00000000-0000-4000-8000-000000000212');
 IF ctx->>'state'<>'recorded_only' OR ctx->>'target_kind'<>'documentary_dependency' OR ctx->>'offering_id' IS NOT NULL
 OR ctx->>'dependency_id'<>'00000000-0000-4000-8000-000000000207'
 THEN RAISE EXCEPTION 'Documentary dependency was interpreted as curricular grade'; END IF;

 PERFORM set_config('qa.school',s::text,true); PERFORM set_config('qa.actor',u::text,true);
 PERFORM set_config('qa.live','true',true); PERFORM set_config('qa.role','admin_escola',true);
 SET LOCAL ROLE authenticated;
 INSERT INTO public.exame_resultados(id,escola_id,matricula_id,aluno_id,exame_sessao_id,exame_componente_id,turma_disciplina_id,nota,estado,lancado_por)
 VALUES(v_result_id,s,m,student,sess,comp,f,17.5,'submetido',u);
 UPDATE public.exame_resultados SET estado='validado' WHERE id=v_result_id;
 denied:=false;
 BEGIN UPDATE public.exame_resultados SET nota=19 WHERE id=v_result_id;
 EXCEPTION WHEN check_violation THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Existing submitted/validated score immutability weakened'; END IF;
 denied:=false;
 BEGIN INSERT INTO public.exame_resultados(id,escola_id,matricula_id,aluno_id,exame_sessao_id,exame_componente_id,turma_disciplina_id,nota,estado,lancado_por)
 VALUES(gen_random_uuid(),s,m,student,sess,comp,source_td,15,'submetido',u);
 EXCEPTION WHEN check_violation THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Existing wrong class exam guard weakened'; END IF;
 INSERT INTO public.exame_resultados(id,escola_id,matricula_id,aluno_id,exame_sessao_id,exame_componente_id,turma_disciplina_id,nota,estado,lancado_por)
 VALUES(legacy_result,s,legacy,legacy_student,sess,comp,f,11,'submetido',u);
 RESET ROLE;
 IF (SELECT count(*) FROM internal.academic_exam_identity_events_v1 WHERE academic_exam_identity_events_v1.result_id=v_result_id AND enrollment_id=m)<>2
 THEN RAISE EXCEPTION 'Exam event log did not preserve exact insertion and validation'; END IF;
 IF NOT EXISTS(SELECT 1 FROM internal.academic_exam_identity_events_v1 x WHERE x.result_id=v_result_id AND mutation='INSERT'
  AND evidence_quality='observed_submission' AND result_row->>'nota'='17.5' AND result_row->>'estado'='submetido')
 OR NOT EXISTS(SELECT 1 FROM internal.academic_exam_identity_events_v1 x WHERE x.result_id=v_result_id AND mutation='UPDATE'
  AND result_row->>'nota'='17.5' AND result_row->>'estado'='validado')
 OR EXISTS(SELECT 1 FROM internal.academic_exam_identity_events_v1 x WHERE x.result_id=legacy_result)
 THEN RAISE EXCEPTION 'Original result snapshot or untracked legacy parity failed'; END IF;
 ctx:=internal.academic_exam_historical_identity_v1(s,m,v_result_id);
 IF ctx->>'state'<>'observed_submission' OR ctx->>'offering_id'<>f::text OR ctx->>'component_id'<>comp::text
 OR ctx->>'session_id'<>sess::text OR ctx->>'sitting_at' IS NOT NULL
 THEN RAISE EXCEPTION 'Exact observed result identity lost: %',ctx; END IF;
 IF internal.academic_exam_historical_identity_v1(s,legacy,legacy_result)->>'state'<>'recorded_only'
 OR internal.academic_exam_historical_identity_v1(gen_random_uuid(),m,v_result_id)->>'state'<>'unavailable'
 OR internal.academic_exam_historical_identity_v1(s,legacy,v_result_id)->>'state'<>'unavailable'
 THEN RAISE EXCEPTION 'Legacy or school/enrollment isolation failed'; END IF;
 SELECT * INTO v FROM internal.raa_exam_component_summary_v1(s,sess,m,f,NULL);
 IF v.total_componentes<>1 OR v.componentes_completos<>1 OR v.nota<>17.5 THEN RAISE EXCEPTION 'Existing exam weighting changed'; END IF;
 SELECT * INTO v FROM internal.raa_exam_component_summary_v1(s,sess,m,source_td,NULL);
 IF v.componentes_completos<>0 OR v.nota IS NOT NULL THEN RAISE EXCEPTION 'Other offering consumed original exam score'; END IF;
 denied:=false;
 BEGIN UPDATE internal.academic_exam_identity_events_v1 SET evidence_quality='recorded_only'; EXCEPTION WHEN check_violation THEN denied:=true; END;
 IF NOT denied OR EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) n(r)
 WHERE has_table_privilege(n.r,'internal.academic_exam_identity_events_v1','SELECT')
 OR has_function_privilege(n.r,'internal.academic_exam_historical_identity_v1(uuid,uuid,uuid)','EXECUTE'))
 THEN RAISE EXCEPTION 'Private append-only exam evidence exposed'; END IF;
END $assert$;
SELECT 'PASS exact original historical exam/component/session, distinct PAP/dependency, actual authenticated canonical insert/validation, immutable score, legacy weighting and private grants';
