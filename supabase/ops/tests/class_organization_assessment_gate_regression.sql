\set ON_ERROR_STOP on
DO $test$
DECLARE
 school uuid:=gen_random_uuid(); other_school uuid:=gen_random_uuid(); yr uuid:=gen_random_uuid();
 course uuid:=gen_random_uuid(); grade uuid:=gen_random_uuid(); discipline uuid:=gen_random_uuid();
 source uuid:=gen_random_uuid(); dest uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid();
 curr uuid:=gen_random_uuid(); matrix uuid:=gen_random_uuid(); so uuid:=gen_random_uuid(); de uuid:=gen_random_uuid();
 pr uuid:=gen_random_uuid(); student uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); note uuid:=gen_random_uuid();
 model jsonb:='{"tipo":"trimestral","estado":"resolvido","version":1,"formula":{"componentes":[{"code":"MAC"},{"code":"NPP"},{"code":"NPT"}]}}';
 first_plan jsonb; changed jsonb; target uuid; preview jsonb; after_preview jsonb;
BEGIN
 INSERT INTO public.classes VALUES(grade,school,11);
 INSERT INTO public.anos_letivos VALUES(yr,school,2026,true,NULL);
 INSERT INTO public.disciplinas_catalogo VALUES(discipline,school,'Disciplina QA');
 INSERT INTO public.turmas(id,escola_id,session_id,ano_letivo_id,ano_letivo,curso_id,classe_id,status_validacao,status_fecho) VALUES(source,school,yr,yr,2026,course,grade,'ativo','ABERTO'),(dest,school,yr,yr,2026,course,grade,'ativo','ABERTO'),(outsider,other_school,yr,yr,2026,course,grade,'ativo','ABERTO');
 INSERT INTO public.matriculas(id,escola_id,turma_id,session_id,ano_letivo,ativo,status) VALUES(student,school,source,yr,2026,true,'ativo');
 INSERT INTO public.curso_curriculos VALUES(curr,school,yr,'published');
 INSERT INTO public.curso_matriz VALUES(matrix,school,curr,course,grade,discipline,true);
 INSERT INTO public.turma_disciplinas VALUES(so,school,source,matrix,model,ARRAY[1,2,3]),(de,school,dest,matrix,model,ARRAY[1,2,3]);
 INSERT INTO public.periodos_letivos VALUES(pr,school,yr,'TRIMESTRE',1,NULL,current_date-30,current_date+30,now()+interval '1 day');
 INSERT INTO internal.qa_med VALUES(dest,pr,gen_random_uuid());
 INSERT INTO public.avaliacoes VALUES(a,school,so,pr,2026,1,'NPT',1,20,'NPT');
 INSERT INTO public.notas VALUES(note,school,student,a,15);
 SELECT to_jsonb(x) INTO STRICT first_plan FROM internal.class_organization_missing_assessments_v1(school,student,dest) x;
 IF first_plan->>'source_assessment' IS DISTINCT FROM a::text OR first_plan->>'target_offering' IS DISTINCT FROM de::text
 OR first_plan->>'period_id' IS DISTINCT FROM pr::text OR first_plan->>'component'<>'NPT' OR (first_plan->>'scale')::numeric<>20
 THEN RAISE EXCEPTION 'Incorrect canonical preparation'; END IF;
 preview:=internal.course_transfer_plan_v1(school,student,dest,true);
 IF preview->'blockers'<>'[]'::jsonb OR (preview->>'equivalent_count')::int<>1
 OR jsonb_array_length(preview->'missing_assessments')<>1 OR preview->'grades'->0->>'disposition'<>'review_required'
 THEN RAISE EXCEPTION 'Confirmed preparation not reflected in exact transfer plan: %',preview; END IF;
 INSERT INTO public.mensalidades VALUES(gen_random_uuid(),school,student,'pendente',10,NULL,source);
 IF NOT (internal.course_transfer_plan_v1(school,student,dest,true)->'blockers' ? 'revisao_financeira_necessaria')
 THEN RAISE EXCEPTION 'Assessment preparation suppressed a financial blocker'; END IF;
 DELETE FROM public.mensalidades WHERE escola_id=school AND matricula_id=student;
 INSERT INTO public.frequencias VALUES(school,student);
 IF NOT (internal.course_transfer_plan_v1(school,student,dest,true)->'blockers' ? 'historico_adicional_requer_revisao')
 THEN RAISE EXCEPTION 'Assessment preparation suppressed attendance history blocker'; END IF;
 DELETE FROM public.frequencias WHERE escola_id=school AND matricula_id=student;
 IF EXISTS(SELECT 1 FROM internal.class_organization_missing_assessments_v1(other_school,student,dest))
 OR EXISTS(SELECT 1 FROM internal.class_organization_missing_assessments_v1(school,student,outsider))
 THEN RAISE EXCEPTION 'Cross-school preparation'; END IF;
 UPDATE public.avaliacoes SET peso=2 WHERE id=a;
 IF EXISTS(SELECT 1 FROM internal.class_organization_missing_assessments_v1(school,student,dest)) THEN RAISE EXCEPTION 'Noncanonical weight prepared'; END IF;
 UPDATE public.avaliacoes SET peso=1,nota_max=10 WHERE id=a;
 IF EXISTS(SELECT 1 FROM internal.class_organization_missing_assessments_v1(school,student,dest)) THEN RAISE EXCEPTION 'Noncanonical scale prepared'; END IF;
 UPDATE public.avaliacoes SET nota_max=20,tipo='inventada' WHERE id=a;
 IF EXISTS(SELECT 1 FROM internal.class_organization_missing_assessments_v1(school,student,dest)) THEN RAISE EXCEPTION 'Unknown component prepared'; END IF;
 UPDATE public.avaliacoes SET tipo='NPT' WHERE id=a;
 UPDATE public.turma_disciplinas SET avaliacao_modelo_snapshot=model||'{"estado":"configuracao_legada"}'::jsonb WHERE id IN(so,de);
 IF EXISTS(SELECT 1 FROM internal.class_organization_missing_assessments_v1(school,student,dest)) THEN RAISE EXCEPTION 'Unresolved legacy model prepared'; END IF;
 UPDATE public.turma_disciplinas SET avaliacao_modelo_snapshot=model WHERE id IN(so,de);
 UPDATE public.turma_disciplinas SET periodos_ativos=ARRAY[2,3] WHERE id=de;
 IF EXISTS(SELECT 1 FROM internal.class_organization_missing_assessments_v1(school,student,dest)) THEN RAISE EXCEPTION 'Inactive term prepared'; END IF;
 UPDATE public.turma_disciplinas SET periodos_ativos=ARRAY[1,2,3] WHERE id=de;
 UPDATE public.periodos_letivos SET trava_notas_em=now()-interval '1 day' WHERE id=pr;
 IF EXISTS(SELECT 1 FROM internal.class_organization_missing_assessments_v1(school,student,dest)) THEN RAISE EXCEPTION 'Closed period prepared'; END IF;
 UPDATE public.periodos_letivos SET trava_notas_em=now()+interval '2 days' WHERE id=pr;
 SELECT to_jsonb(x) INTO STRICT changed FROM internal.class_organization_missing_assessments_v1(school,student,dest) x;
 IF changed->>'contract_digest'=first_plan->>'contract_digest' THEN RAISE EXCEPTION 'Period revision not bound'; END IF;
 DELETE FROM internal.qa_med WHERE turma=dest;
 IF EXISTS(SELECT 1 FROM internal.class_organization_missing_assessments_v1(school,student,dest)) THEN RAISE EXCEPTION 'Unreconciled MED profile prepared'; END IF;
 INSERT INTO internal.qa_med VALUES(dest,pr,gen_random_uuid());
 INSERT INTO public.avaliacoes VALUES(gen_random_uuid(),school,de,pr,2026,1,'NPT',2,20,'NPT') RETURNING id INTO target;
 IF EXISTS(SELECT 1 FROM internal.class_organization_missing_assessments_v1(school,student,dest)) THEN RAISE EXCEPTION 'Existing incompatible assessment ignored'; END IF;
 DELETE FROM public.avaliacoes WHERE id=target;
 INSERT INTO public.avaliacoes(escola_id,turma_disciplina_id,periodo_letivo_id,ano_letivo,trimestre,nome,tipo,peso,nota_max)
 SELECT school,x.target_offering,x.period_id,x.year_number,x.term_number,x.component,x.component,1,x.scale FROM internal.class_organization_missing_assessments_v1(school,student,dest) x;
 IF (SELECT count(*) FROM public.avaliacoes WHERE turma_disciplina_id=de)<>1
 OR EXISTS(SELECT 1 FROM internal.class_organization_missing_assessments_v1(school,student,dest)) THEN RAISE EXCEPTION 'Not destination-only or idempotent'; END IF;
 after_preview:=internal.course_transfer_plan_v1(school,student,dest,true);
 IF after_preview->'blockers'<>'[]'::jsonb OR jsonb_array_length(after_preview->'missing_assessments')<>0
 OR after_preview->'grades'->0->>'disposition'<>'equivalent'
 OR after_preview->>'revision'=preview->>'revision' OR (after_preview->>'equivalent_count')::int<>1 THEN
 RAISE EXCEPTION 'Post-preparation equivalence/revision failed: %',after_preview; END IF;
 IF (SELECT count(*) FROM public.notas WHERE id=note AND avaliacao_id=a AND valor=15)<>1 THEN RAISE EXCEPTION 'Preparation modified original note'; END IF;
 IF has_function_privilege('authenticated','internal.class_organization_missing_assessments_v1(uuid,uuid,uuid)','EXECUTE') OR has_function_privilege('anon','internal.class_organization_missing_assessments_v1(uuid,uuid,uuid)','EXECUTE') THEN RAISE EXCEPTION 'Private planner exposed'; END IF;
END $test$;
SELECT 'CLASS_ORGANIZATION_ASSESSMENT_GATE_OK' AS result;
