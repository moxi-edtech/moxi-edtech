DO $test$
DECLARE school uuid:=gen_random_uuid(); yearid uuid:=gen_random_uuid(); course uuid:=gen_random_uuid(); grade uuid:=gen_random_uuid();
 source uuid:=gen_random_uuid(); dest uuid:=gen_random_uuid(); curr uuid:=gen_random_uuid(); period uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid();
 student uuid:=gen_random_uuid(); enrollment uuid:=gen_random_uuid(); student2 uuid:=gen_random_uuid(); enrollment2 uuid:=gen_random_uuid();
 disc uuid:=gen_random_uuid(); matrix uuid:=gen_random_uuid(); offering uuid:=gen_random_uuid(); target_offering uuid:=gen_random_uuid();
 paid uuid:=gen_random_uuid(); partial uuid:=gen_random_uuid(); clean uuid:=gen_random_uuid(); partial2 uuid:=gen_random_uuid();
 payment uuid:=gen_random_uuid(); payment2 uuid:=gen_random_uuid(); paid_payment uuid:=gen_random_uuid();
 alloc uuid:=gen_random_uuid(); company uuid:=gen_random_uuid(); invoice uuid:=gen_random_uuid(); receipt uuid:=gen_random_uuid();
 role_name text; component text; p jsonb; r jsonb; batch_preview jsonb; note_before jsonb; assessments_before jsonb; paid_before jsonb; partial_before jsonb;
 artifact_before jsonb; artifact_after jsonb; denied boolean;
 model jsonb:='{"tipo":"trimestral","estado":"resolvido","version":1,"formula":{"componentes":[{"code":"MAC"},{"code":"NPP"},{"code":"NPT"}]}}';
BEGIN
 INSERT INTO public.anos_letivos VALUES(yearid,school,2026,true,NULL);
 INSERT INTO public.classes(id,escola_id,numero) VALUES(grade,school,11);
 INSERT INTO public.turmas(id,escola_id,session_id,ano_letivo_id,ano_letivo,curso_id,classe_id,status_validacao,status_fecho) VALUES
 (source,school,yearid,yearid,2026,course,grade,'ativo','ABERTO'),(dest,school,yearid,yearid,2026,course,grade,'ativo','ABERTO');
 INSERT INTO public.curso_curriculos VALUES(curr,school,yearid,'published');
 INSERT INTO public.periodos_letivos VALUES(period,school,yearid,'TRIMESTRE',1,NULL,current_date-30,current_date+30,now()+interval '1 day');
 INSERT INTO internal.qa_med VALUES(dest,period,gen_random_uuid()),(source,period,gen_random_uuid());
 INSERT INTO klasse_presence_private.institutional_staff_rollout(school_id,enabled,pedagogical_students_enabled,pedagogical_class_organization_enabled) VALUES(school,true,true,true);
 INSERT INTO public.escola_users VALUES(school,actor,'secretaria');
 PERFORM set_config('qa.actor',actor::text,true); PERFORM set_config('qa.school',school::text,true); PERFORM set_config('qa.live','true',true);
 INSERT INTO public.disciplinas_catalogo VALUES(disc,school,'Disciplina QA');
 INSERT INTO public.curso_matriz VALUES(matrix,school,curr,course,grade,disc,true);
 INSERT INTO public.turma_disciplinas VALUES(offering,school,source,matrix,model,ARRAY[1,2,3]),(target_offering,school,dest,matrix,model,ARRAY[1,2,3]);
 FOREACH component IN ARRAY ARRAY['MAC','NPP','NPT'] LOOP
  INSERT INTO public.avaliacoes(escola_id,turma_disciplina_id,periodo_letivo_id,ano_letivo,trimestre,tipo,peso,nota_max,nome)
  VALUES(school,offering,period,2026,1,component,1,20,component),(school,target_offering,period,2026,1,component,1,20,component);
 END LOOP;
 INSERT INTO public.matriculas(id,escola_id,turma_id,session_id,ano_letivo,ativo,status,aluno_id)
 VALUES(enrollment,school,source,yearid,2026,true,'ativo',student),(enrollment2,school,source,yearid,2026,true,'ativo',student2);
 INSERT INTO public.notas(id,escola_id,matricula_id,avaliacao_id,valor)
 SELECT gen_random_uuid(),school,enrollment,a.id,14 FROM public.avaliacoes a WHERE a.escola_id=school AND a.turma_disciplina_id=offering
 UNION ALL SELECT gen_random_uuid(),school,enrollment2,a.id,12 FROM public.avaliacoes a WHERE a.escola_id=school AND a.turma_disciplina_id=offering;
 INSERT INTO public.fiscal_escola_bindings VALUES(gen_random_uuid(),school,company);
 INSERT INTO public.fiscal_documentos VALUES(invoice,company,1,'FT','emitido',80,'{"qa":"invoice"}'),(receipt,company,2,'RC','emitido',30,'{"qa":"receipt"}');
 INSERT INTO public.mensalidades(id,escola_id,matricula_id,aluno_id,turma_id,ano_letivo,status,valor,valor_previsto,valor_pago_total,valor_original,desconto_aplicado,status_fiscal,fiscal_documento_id)
 VALUES(paid,school,enrollment,student,source,'2026','pago',80,80,80,80,0,'pending',NULL),
 (partial,school,enrollment,student,source,'2026','pago_parcial',80,80,30,80,0,'ok',invoice),
 (clean,school,enrollment,student,source,'2026','pendente',80,80,0,80,0,'pending',NULL),
 (partial2,school,enrollment2,student2,source,'2026','pago_parcial',80,80,25,80,0,'pending',NULL);
 INSERT INTO public.pagamentos VALUES(payment,school,student,partial,30,'settled',NULL,receipt,'{}',now()),
 (paid_payment,school,student,paid,80,'settled',NULL,NULL,'{}',now()),
 (payment2,school,student2,partial2,25,'settled',NULL,NULL,'{}',now());
 INSERT INTO public.financeiro_pagamento_alocacoes VALUES(alloc,school,payment,partial,invoice,30,30,0,'aplicacao',NULL),
 (gen_random_uuid(),school,paid_payment,paid,NULL,80,NULL,NULL,'aplicacao',NULL),(gen_random_uuid(),school,payment2,partial2,NULL,25,NULL,NULL,'aplicacao',NULL);
 INSERT INTO public.financeiro_recibo_alocacoes VALUES(gen_random_uuid(),school,payment,receipt,alloc,invoice,30,30,0);
 -- Existing flag off: exact old preview remains blocked.
 SET LOCAL ROLE authenticated;
 p:=public.klasse_class_organization_preview_v1(school,yearid,student,NULL,dest,'individual');
 RESET ROLE;
 IF p->>'allow'<>'false' OR NOT (p->'blockers' ? 'Há mensalidades protegidas ou em regularização. Reveja a situação financeira sem alterar os pagamentos existentes.')
 THEN RAISE EXCEPTION 'Flag-off protected title preview changed: %',p; END IF;
 UPDATE klasse_presence_private.institutional_staff_rollout SET academic_protected_title_transfer_enabled=true WHERE school_id=school;
 FOREACH role_name IN ARRAY ARRAY['diretor','diretor_pedagogico','admin_financeiro','secretaria'] LOOP
  UPDATE public.escola_users SET papel=role_name WHERE escola_id=school AND user_id=actor;
  SET LOCAL ROLE authenticated;
  p:=public.klasse_class_organization_preview_v1(school,yearid,student,NULL,dest,'individual');
  RESET ROLE;
  IF p->>'allow'<>'true' THEN RAISE EXCEPTION 'Protected preview wrongly blocked role %: %',role_name,p; END IF;
 END LOOP;
 UPDATE public.escola_users SET papel='professor' WHERE escola_id=school AND user_id=actor;
 denied:=false;
 BEGIN SET LOCAL ROLE authenticated;
 PERFORM public.klasse_class_organization_preview_v1(school,yearid,student,NULL,dest,'individual');
 EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
 RESET ROLE;
 IF NOT denied THEN RAISE EXCEPTION 'Unauthorized professor gained protected scope'; END IF;
 UPDATE public.escola_users SET papel='secretaria' WHERE escola_id=school AND user_id=actor;
 SET LOCAL ROLE authenticated;
 p:=public.klasse_class_organization_preview_v1(school,yearid,student,NULL,dest,'individual');
 batch_preview:=public.klasse_class_organization_preview_v1(school,yearid,NULL,source,dest,'batch');
 RESET ROLE;
 IF p->>'allow'<>'true' OR NOT (p->'avisos' ? 'As mensalidades parcialmente pagas e os pagamentos ficam intactos; a ligação à turma de destino é registada para revisão financeira.')
 OR p->'academic_reconciliation'->>'equivalent_count'<>'3' OR batch_preview->>'allow'<>'false'
 THEN RAISE EXCEPTION 'Enabled individual preview or unchanged batch gate: % %',p,batch_preview; END IF;
 SELECT jsonb_agg(to_jsonb(n)-'avaliacao_id' ORDER BY n.id) INTO note_before FROM public.notas n WHERE n.matricula_id=enrollment;
 SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) INTO assessments_before FROM public.avaliacoes a WHERE a.escola_id=school;
 SELECT to_jsonb(b) INTO paid_before FROM public.mensalidades b WHERE b.id=paid;
 SELECT to_jsonb(b) INTO partial_before FROM public.mensalidades b WHERE b.id=partial;
 artifact_before:=internal.academic_protected_finance_snapshot_v1(school,enrollment,student,source,dest);
 -- Exact authenticated apply/reconcile writer and actual finance trigger.
 SET LOCAL ROLE authenticated;
 r:=public.klasse_class_organization_apply_v1(school,yearid,student,source,dest,'individual',p->>'revision','QA transferência com mensalidade parcialmente paga',true);
 RESET ROLE;
 artifact_after:=internal.academic_protected_finance_snapshot_v1(school,enrollment,student,source,dest);
 IF r->>'transferred'<>'1' OR NOT EXISTS(SELECT 1 FROM public.matriculas WHERE id=enrollment AND turma_id=dest)
 OR (SELECT jsonb_agg(to_jsonb(n)-'avaliacao_id' ORDER BY n.id) FROM public.notas n WHERE n.matricula_id=enrollment) IS DISTINCT FROM note_before
 OR EXISTS(SELECT 1 FROM public.notas n JOIN public.avaliacoes a ON a.id=n.avaliacao_id WHERE n.matricula_id=enrollment AND a.turma_disciplina_id<>target_offering)
 OR (SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM public.avaliacoes a WHERE a.escola_id=school) IS DISTINCT FROM assessments_before
 OR (SELECT to_jsonb(b) FROM public.mensalidades b WHERE b.id=paid) IS DISTINCT FROM paid_before
 OR (SELECT to_jsonb(b) FROM public.mensalidades b WHERE b.id=partial) IS DISTINCT FROM partial_before
 OR artifact_before->>'artifacts' IS DISTINCT FROM artifact_after->>'artifacts'
 OR NOT EXISTS(SELECT 1 FROM internal.mensalidade_transfer_holds WHERE mensalidade_id=partial AND turma_origem_id=source AND turma_destino_id=dest)
 OR NOT EXISTS(SELECT 1 FROM internal.academic_protected_finance_transfer_proofs_v1 WHERE enrollment_id=enrollment AND artifact_fingerprint=artifact_before->>'artifacts')
 OR NOT EXISTS(SELECT 1 FROM public.mensalidades WHERE id=clean AND turma_id=dest AND valor=80 AND valor_pago_total=0)
 THEN RAISE EXCEPTION 'Actual protected transfer did not preserve all grade/title/payment/receipt/fiscal evidence: %',r; END IF;
 -- New external reference after preview: confirmed revision must fail and
 -- cannot alter source class, grades, hold or title.
 SET LOCAL ROLE authenticated;
 p:=public.klasse_class_organization_preview_v1(school,yearid,student2,NULL,dest,'individual');
 RESET ROLE;
 IF p->>'allow'<>'true' THEN RAISE EXCEPTION 'Second valid protected preview unexpectedly blocked %',p; END IF;
 INSERT INTO public.payment_references VALUES(gen_random_uuid(),school,partial2,'active','QA active',80);
 denied:=false;
 BEGIN
 SET LOCAL ROLE authenticated;
 PERFORM public.klasse_class_organization_apply_v1(school,yearid,student2,source,dest,'individual',p->>'revision','QA recusa referência externa activa',true);
 EXCEPTION WHEN SQLSTATE 'PT409' OR SQLSTATE 'P1064' THEN denied:=true; END;
 RESET ROLE;
 IF NOT denied OR NOT EXISTS(SELECT 1 FROM public.matriculas WHERE id=enrollment2 AND turma_id=source)
 OR NOT EXISTS(SELECT 1 FROM public.mensalidades WHERE id=partial2 AND turma_id=source AND valor_pago_total=25)
 OR EXISTS(SELECT 1 FROM internal.mensalidade_transfer_holds WHERE mensalidade_id=partial2)
 OR EXISTS(SELECT 1 FROM internal.academic_protected_finance_transfer_proofs_v1 WHERE enrollment_id=enrollment2)
 THEN RAISE EXCEPTION 'External payment after preview did not abort reviewed transfer'; END IF;
END $test$;
SELECT 'PASS actual authenticated individual same-class preview/apply/reconcile with paid+partial financial proof, flag-off and batch unchanged, external payment after preview atomic refusal';
