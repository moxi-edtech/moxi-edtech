\set ON_ERROR_STOP on
DO $test$
DECLARE school uuid:=gen_random_uuid(); yearid uuid:=gen_random_uuid(); course uuid:=gen_random_uuid();
 grade uuid:=gen_random_uuid(); source uuid:=gen_random_uuid(); dest uuid:=gen_random_uuid();
 curr uuid:=gen_random_uuid(); pr uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid(); 
 student uuid; enrollment uuid; fee uuid; disc uuid; matrix uuid; offering uuid; target_offering uuid;
 component text; assess uuid; i integer; j integer; role_name text; p jsonb; r jsonb; note_before jsonb; fee_before jsonb;
 job uuid:=gen_random_uuid(); item uuid:=gen_random_uuid(); token uuid:=gen_random_uuid(); pdf text; ledger_before jsonb;
 refusal boolean; failed_id uuid; blocker text; original_count int; dest2 uuid; selected_student uuid; selected_enrollment uuid; started timestamptz; hist jsonb;
 temporal boolean:=to_regclass('internal.academic_class_membership_events_v1') IS NOT NULL;
 model jsonb:='{"tipo":"trimestral","estado":"resolvido","version":1,"formula":{"componentes":[{"code":"MAC"},{"code":"NPP"},{"code":"NPT"}]}}';
BEGIN
 INSERT INTO public.anos_letivos VALUES(yearid,school,2026,true,NULL);
 INSERT INTO public.classes(id,escola_id,numero) VALUES(grade,school,11);
 INSERT INTO public.turmas(id,escola_id,session_id,ano_letivo_id,ano_letivo,curso_id,classe_id,status_validacao,status_fecho) VALUES
 (source,school,yearid,yearid,2026,course,grade,'ativo','ABERTO'),(dest,school,yearid,yearid,2026,course,grade,'ativo','ABERTO');
 INSERT INTO public.curso_curriculos VALUES(curr,school,yearid,'published');
 INSERT INTO public.periodos_letivos VALUES(pr,school,yearid,'TRIMESTRE',1,NULL,current_date-30,current_date+30,now()+interval '1 day');
 INSERT INTO internal.qa_med VALUES(dest,pr,gen_random_uuid()),(source,pr,gen_random_uuid());
 INSERT INTO klasse_presence_private.institutional_staff_rollout(school_id,enabled,pedagogical_students_enabled,pedagogical_class_organization_enabled) VALUES(school,true,true,true);
 IF temporal THEN
   UPDATE klasse_presence_private.institutional_staff_rollout SET academic_temporal_membership_enabled=true WHERE school_id=school;
 END IF;
 INSERT INTO public.escola_users VALUES(school,actor,'secretaria');
 PERFORM set_config('qa.actor',actor::text,true); PERFORM set_config('qa.school',school::text,true); PERFORM set_config('qa.live','true',true);
 -- 6 offerings x 3 canonical assessments x 62 enrolments = 1116 notes;
 -- all destination assessments are missing and must be deduplicated.
 FOR j IN 1..6 LOOP
   disc:=gen_random_uuid();matrix:=gen_random_uuid();offering:=gen_random_uuid();target_offering:=gen_random_uuid();
   INSERT INTO public.disciplinas_catalogo VALUES(disc,school,'QA '||j);
   INSERT INTO public.curso_matriz VALUES(matrix,school,curr,course,grade,disc,true);
   INSERT INTO public.turma_disciplinas VALUES(offering,school,source,matrix,model,ARRAY[1,2,3]),(target_offering,school,dest,matrix,model,ARRAY[1,2,3]);
   FOREACH component IN ARRAY ARRAY['MAC','NPP','NPT'] LOOP
     INSERT INTO public.avaliacoes(escola_id,turma_disciplina_id,periodo_letivo_id,ano_letivo,trimestre,tipo,peso,nota_max,nome)
     VALUES(school,offering,pr,2026,1,component,1,20,component);
   END LOOP;
 END LOOP;
 FOR i IN 1..62 LOOP
   enrollment:=gen_random_uuid();student:=gen_random_uuid();fee:=gen_random_uuid();
   INSERT INTO public.matriculas(id,escola_id,turma_id,session_id,ano_letivo,ativo,status,aluno_id)
   VALUES(enrollment,school,source,yearid,2026,true,'ativo',student);
   INSERT INTO public.notas(id,escola_id,matricula_id,avaliacao_id,valor)
   SELECT gen_random_uuid(),school,enrollment,a.id,10+(i%10) FROM public.avaliacoes a WHERE a.escola_id=school;
   INSERT INTO public.mensalidades VALUES(fee,school,enrollment,'pago',20000,NULL,source);
 END LOOP;
 SELECT jsonb_agg(to_jsonb(n)-'avaliacao_id' ORDER BY n.id) INTO note_before FROM public.notas n WHERE n.escola_id=school;
 SELECT jsonb_agg(to_jsonb(f) ORDER BY f.id) INTO fee_before FROM public.mensalidades f WHERE f.escola_id=school;
 -- A completed, attested partial publication is historical, not a permanent
 -- transfer blocker; prove that the exact ledger and path remain unchanged.
 pdf:=school::text||'/'||source::text||'/'||pr::text||'/balcao/'||item::text||'/'||token::text||'.pdf';
 INSERT INTO public.pautas_oficiais VALUES(school,source,'PENDING',NULL,NULL);
 INSERT INTO public.pautas_lote_jobs VALUES(job,school,actor,'trimestral',pr,'SUCCESS',NULL);
 INSERT INTO public.pautas_lote_itens VALUES(item,job,source,'SUCCESS',pdf,repeat('a',64));
 INSERT INTO public.balcao_academic_operacoes VALUES(item,actor,school,'preparar_publicacao',
 jsonb_build_object('job_id',job,'turma_id',source,'periodo_id',pr,'tipo','trimestral'),
 jsonb_build_object('status','SUCCESS','partial',true,'pdf_path',pdf,'token',token));
 SELECT to_jsonb(o) INTO ledger_before FROM public.balcao_academic_operacoes o WHERE o.chave=item;
 -- Exact scoped candidate authority is exercised with the synthetic membership
 -- double. Hosted readiness/scope is an independent proof, not replaced.
 FOREACH role_name IN ARRAY ARRAY['admin_financeiro','diretor','diretor_pedagogico','secretaria'] LOOP
   UPDATE public.escola_users SET papel=role_name WHERE escola_id=school AND user_id=actor;
   IF NOT public.klasse_class_organization_ready_v1(school) THEN RAISE EXCEPTION 'Denied staff %',role_name; END IF;
 END LOOP;
 UPDATE public.escola_users SET papel='admin_financeiro' WHERE escola_id=school AND user_id=actor;
 PERFORM set_config('qa.portal','financeiro',true);
 IF public.klasse_class_organization_ready_v1(school) THEN RAISE EXCEPTION 'Pure finance granted'; END IF;
 PERFORM set_config('qa.portal','',true);
 FOREACH role_name IN ARRAY ARRAY['professor','aluno'] LOOP
   UPDATE public.escola_users SET papel=role_name WHERE escola_id=school AND user_id=actor;
   IF public.klasse_class_organization_ready_v1(school) THEN RAISE EXCEPTION 'Unprivileged role granted %',role_name; END IF;
 END LOOP;
 UPDATE public.escola_users SET papel='secretaria' WHERE escola_id=school AND user_id=actor;
 IF has_function_privilege('authenticated','klasse_private.class_organization_allowed(uuid)','EXECUTE') OR has_table_privilege('authenticated','klasse_private.class_organization_nonce_v1','INSERT') THEN RAISE EXCEPTION 'Private authority granted'; END IF;
 -- Batch preview has protected recipe; same 18 components not 1116.
 SET LOCAL ROLE authenticated;
 p:=public.klasse_class_organization_preview_v1(school,yearid,NULL,source,dest,'batch');
 RESET ROLE;
 IF p->>'allow' IS DISTINCT FROM 'true' OR (p->>'assessments_to_prepare')::int<>18 OR (p->'academic_reconciliation'->>'equivalent_count')::int<>1116 OR p ? 'assessment_preparation' OR p ? 'member_revisions' THEN
 RAISE EXCEPTION 'QA batch preview %',p; END IF;
 SELECT m.id INTO failed_id FROM public.matriculas m WHERE m.escola_id=school ORDER BY m.id OFFSET 1 LIMIT 1;
 -- A blocked operation must identify the legitimate obstacle, not only a
 -- generic historical-support message; underlying evidence stays untouched.
 SELECT m.aluno_id INTO selected_student FROM public.matriculas m WHERE m.id=failed_id;
 INSERT INTO public.frequencias VALUES(school,failed_id);
 SET LOCAL ROLE authenticated;
 r:=public.klasse_class_organization_preview_v1(school,yearid,selected_student,NULL,dest,'individual');
 RESET ROLE;
 IF r->>'allow' IS DISTINCT FROM 'false' OR NOT (r->'blockers' ? 'Há frequência, exames ou outros registos académicos que precisam de ser preservados antes da transferência.')
 OR jsonb_array_length(r->'blockers')<>1 THEN RAISE EXCEPTION 'Expected precise historical blocker: %',r; END IF;
 DELETE FROM public.frequencias WHERE escola_id=school AND matricula_id=failed_id;
 refusal:=false;
 BEGIN
   SET LOCAL ROLE authenticated;
   PERFORM public.klasse_class_organization_apply_v1(school,yearid,NULL,source,dest,'batch',p->>'revision','QA sem confirmação explícita',false);
 EXCEPTION WHEN SQLSTATE '22023' THEN refusal:=true; END;
 RESET ROLE;
 IF NOT refusal THEN RAISE EXCEPTION 'Unconfirmed apply succeeded'; END IF;
 refusal:=false;
 BEGIN
   SET LOCAL ROLE authenticated;
   PERFORM public.klasse_class_organization_apply_v1(school,yearid,NULL,source,dest,'batch',repeat('0',32),'QA revisão desactualizada',true);
 EXCEPTION WHEN SQLSTATE 'PT409' THEN refusal:=true; END;
 RESET ROLE;
 IF NOT refusal THEN RAISE EXCEPTION 'Stale apply succeeded'; END IF;
 PERFORM set_config('qa.fail_enrollment',failed_id::text,true);
 refusal:=false;
 BEGIN
   SET LOCAL ROLE authenticated;
   PERFORM public.klasse_class_organization_apply_v1(school,yearid,NULL,source,dest,'batch',p->>'revision','QA recusa no segundo aluno',true);
 EXCEPTION WHEN SQLSTATE 'P0001' THEN GET STACKED DIAGNOSTICS blocker=MESSAGE_TEXT; IF blocker<>'QA injected refusal' THEN RAISE; END IF; refusal:=true; END;
 RESET ROLE;
 IF NOT refusal THEN RAISE EXCEPTION 'Injected failure did not abort'; END IF;
 IF EXISTS(SELECT 1 FROM public.matriculas m WHERE m.escola_id=school AND m.turma_id=dest)
 OR EXISTS(SELECT 1 FROM public.avaliacoes a JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id WHERE a.escola_id=school AND td.turma_id=dest)
 OR EXISTS(SELECT 1 FROM internal.course_transfer_reviews_v1 x WHERE x.escola_id=school)
 OR EXISTS(SELECT 1 FROM public.audit_logs x WHERE x.escola_id=school)
 OR EXISTS(SELECT 1 FROM klasse_private.class_organization_nonce_v1)
 OR EXISTS(SELECT 1 FROM public.balcao_pauta_turma_correction_nonce) THEN RAISE EXCEPTION 'Preparation, transfer, archive or nonce leaked after rollback'; END IF;
 IF (SELECT jsonb_agg(to_jsonb(n)-'avaliacao_id' ORDER BY n.id) FROM public.notas n WHERE n.escola_id=school) IS DISTINCT FROM note_before THEN RAISE EXCEPTION 'Rollback changed notes'; END IF;
 IF temporal THEN
   IF (SELECT count(*) FROM internal.academic_class_membership_events_v1 e WHERE e.school_id=school AND e.event_kind='observed')<>62
   OR EXISTS(SELECT 1 FROM internal.academic_class_membership_events_v1 e WHERE e.school_id=school AND e.event_kind<>'observed')
   THEN RAISE EXCEPTION 'Rejected batch leaked temporal movement'; END IF;
 END IF;
 PERFORM set_config('qa.fail_enrollment','',true);
 -- Direct reconciliation RPC must not give a secretary the legacy course path.
 refusal:=false;
 BEGIN
   SET LOCAL ROLE authenticated;
   PERFORM public.reconcile_course_transfer_v1(school,failed_id,dest,repeat('0',32),'QA chamada directa recusada');
 EXCEPTION WHEN SQLSTATE '42501' THEN refusal:=true; END;
 RESET ROLE;
 IF NOT refusal THEN RAISE EXCEPTION 'Direct reconciliation without scoped nonce succeeded'; END IF;
 started:=clock_timestamp();
 SET LOCAL ROLE authenticated;
 r:=public.klasse_class_organization_apply_v1(school,yearid,NULL,source,dest,'batch',p->>'revision','QA transferência integral confirmada',true);
 RESET ROLE;
 RAISE NOTICE 'QA full 62/1116/18 batch apply elapsed milliseconds: %',round(extract(epoch FROM clock_timestamp()-started)*1000);
 IF temporal THEN
   IF (SELECT count(*) FROM internal.academic_class_membership_events_v1 e WHERE e.school_id=school AND e.event_kind='batch'
       AND e.source_class_id=source AND e.target_class_id=dest AND e.confirmed_revision=p->>'revision' AND e.actor_id=actor)<>62
   OR (SELECT count(DISTINCT e.effective_at) FROM internal.academic_class_membership_events_v1 e WHERE e.school_id=school AND e.event_kind='batch')<>1
   THEN RAISE EXCEPTION 'Temporal batch evidence not identical to confirmed revision'; END IF;
 END IF;

 IF r->>'transferred' IS DISTINCT FROM '62' OR (SELECT count(*) FROM public.matriculas m WHERE m.escola_id=school AND m.turma_id=dest)<>62
 OR (SELECT count(*) FROM public.avaliacoes a JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id WHERE a.escola_id=school AND td.turma_id=dest)<>18
 OR (SELECT count(*) FROM public.notas n JOIN public.avaliacoes a ON a.id=n.avaliacao_id JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id WHERE n.escola_id=school AND td.turma_id=dest)<>1116
 OR (SELECT count(*) FROM internal.course_transfer_reviews_v1 x WHERE x.escola_id=school AND jsonb_array_length(x.source_notes)=18)<>62
 THEN RAISE EXCEPTION 'Incomplete transfer %',r; END IF;
 IF (SELECT jsonb_agg(to_jsonb(n)-'avaliacao_id' ORDER BY n.id) FROM public.notas n WHERE n.escola_id=school) IS DISTINCT FROM note_before
 OR (SELECT jsonb_agg(to_jsonb(f) ORDER BY f.id) FROM public.mensalidades f WHERE f.escola_id=school) IS DISTINCT FROM fee_before
 OR (SELECT to_jsonb(o) FROM public.balcao_academic_operacoes o WHERE o.chave=item) IS DISTINCT FROM ledger_before
 OR NOT EXISTS(SELECT 1 FROM public.pautas_lote_itens x WHERE x.id=item AND x.pdf_path=pdf AND x.checksum_sha256=repeat('a',64))
 OR EXISTS(SELECT 1 FROM klasse_private.class_organization_nonce_v1)
 OR EXISTS(SELECT 1 FROM public.balcao_pauta_turma_correction_nonce)
 THEN RAISE EXCEPTION 'Historical artifacts, grades, paid fees or nonce parity failed'; END IF;
 IF (SELECT count(*) FROM public.audit_logs l WHERE l.escola_id=school AND l.action='CLASS_ORGANIZATION_ASSESSMENTS_PREPARED'
 AND l.actor_id=actor AND l.details->>'confirmed_revision'=p->>'revision' AND (l.details->>'assessment_count')::int=18
 AND l.details->>'reconciliation_revision'<>'' AND l.details->>'recipe_digest'~'^[0-9a-f]{32}$')<>1
 THEN RAISE EXCEPTION 'Preparation audit not linked to confirmation'; END IF;
 -- Individual apply as each of the four institutional role fixtures, with
 -- actual missing assessments on the new destination. All prior paid rows
 -- and all original note IDs/values must still survive.
 FOREACH role_name IN ARRAY ARRAY['admin_financeiro','diretor','diretor_pedagogico','secretaria'] LOOP
   UPDATE public.escola_users SET papel=role_name WHERE escola_id=school AND user_id=actor;
   dest2:=gen_random_uuid();
   INSERT INTO public.turmas(id,escola_id,session_id,ano_letivo_id,ano_letivo,curso_id,classe_id,status_validacao,status_fecho)
   VALUES(dest2,school,yearid,yearid,2026,course,grade,'ativo','ABERTO');
   INSERT INTO internal.qa_med VALUES(dest2,pr,gen_random_uuid());
   INSERT INTO public.turma_disciplinas
   SELECT gen_random_uuid(),school,dest2,cm.id,model,ARRAY[1,2,3] FROM public.curso_matriz cm WHERE cm.escola_id=school;
   SELECT m.aluno_id,m.id INTO selected_student,selected_enrollment FROM public.matriculas m WHERE m.escola_id=school AND m.turma_id=dest ORDER BY m.id LIMIT 1;
   SET LOCAL ROLE authenticated;
   p:=public.klasse_class_organization_preview_v1(school,yearid,selected_student,NULL,dest2,'individual');
   IF p->>'allow' IS DISTINCT FROM 'true' OR (p->>'assessments_to_prepare')::int<>18 OR (p->'academic_reconciliation'->>'equivalent_count')::int<>18 THEN RAISE EXCEPTION 'Individual preview %: %',role_name,p; END IF;
   r:=public.klasse_class_organization_apply_v1(school,yearid,selected_student,dest,dest2,'individual',p->>'revision','QA transferência individual confirmada',true);
   RESET ROLE;
   IF r->>'transferred' IS DISTINCT FROM '1' OR (SELECT count(*) FROM public.notas n JOIN public.avaliacoes a ON a.id=n.avaliacao_id JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id WHERE n.matricula_id=selected_enrollment AND td.turma_id=dest2)<>18
   THEN RAISE EXCEPTION 'Individual write failed for %: %',role_name,r; END IF;
 END LOOP;
 -- All four staff fixtures can read academic-only archives; professors,
 -- pupils and a cross-school requested scope cannot read them.
 FOREACH role_name IN ARRAY ARRAY['admin_financeiro','diretor','diretor_pedagogico','secretaria'] LOOP
   UPDATE public.escola_users SET papel=role_name WHERE escola_id=school AND user_id=actor;
   SET LOCAL ROLE authenticated;
   hist:=public.klasse_class_organization_history_v1(school,selected_student,yearid);
   RESET ROLE;
   IF hist->>'ok'<>'true' OR jsonb_array_length(hist->'items')<>2 OR (hist->'items'->0->>'note_count')::int<>18
   OR jsonb_array_length(hist->'items'->0->'notes')<>18 OR hist->'items'->0 ? 'source_enrollment'
   OR hist->'items'->0 ? 'result' OR hist->'items'->0 ? 'mensalidades'
   OR hist->'items'->0->'notes'->0 ? 'mapping'
   OR (hist->'items'->0->'notes'->0->>'value') IS NULL THEN RAISE EXCEPTION 'Archive projection failed for %',role_name; END IF;
 END LOOP;
 FOREACH role_name IN ARRAY ARRAY['professor','aluno'] LOOP
   UPDATE public.escola_users SET papel=role_name WHERE escola_id=school AND user_id=actor;
   refusal:=false;
   BEGIN
     SET LOCAL ROLE authenticated;
     PERFORM public.klasse_class_organization_history_v1(school,selected_student,yearid);
   EXCEPTION WHEN SQLSTATE '42501' THEN refusal:=true; END;
   RESET ROLE;
   IF NOT refusal THEN RAISE EXCEPTION 'Unauthorized archive disclosed to %',role_name; END IF;
 END LOOP;
 UPDATE public.escola_users SET papel='secretaria' WHERE escola_id=school AND user_id=actor;
 PERFORM set_config('qa.denied_turma',dest::text,true);
 SET LOCAL ROLE authenticated;
 hist:=public.klasse_class_organization_history_v1(school,selected_student,yearid);
 RESET ROLE;
 IF jsonb_array_length(hist->'items')<>0 THEN RAISE EXCEPTION 'Archive outside the two-class scope was disclosed'; END IF;
 PERFORM set_config('qa.denied_turma','',true);
 IF has_function_privilege('anon','public.klasse_class_organization_history_v1(uuid,uuid,uuid)','EXECUTE')
 OR has_function_privilege('service_role','public.klasse_class_organization_history_v1(uuid,uuid,uuid)','EXECUTE') THEN RAISE EXCEPTION 'Archive RPC granted to wrong SQL roles'; END IF;
 refusal:=false;
 BEGIN
   SET LOCAL ROLE authenticated;
   PERFORM public.klasse_class_organization_history_v1(gen_random_uuid(),selected_student,yearid);
 EXCEPTION WHEN SQLSTATE '42501' THEN refusal:=true; END;
 RESET ROLE;
 IF NOT refusal THEN RAISE EXCEPTION 'Cross-tenant history request succeeded'; END IF;
 IF (SELECT jsonb_agg(to_jsonb(n)-'avaliacao_id' ORDER BY n.id) FROM public.notas n WHERE n.escola_id=school) IS DISTINCT FROM note_before
 OR (SELECT jsonb_agg(to_jsonb(f) ORDER BY f.id) FROM public.mensalidades f WHERE f.escola_id=school) IS DISTINCT FROM fee_before
 OR (SELECT count(*) FROM internal.course_transfer_reviews_v1 x WHERE x.escola_id=school)<>66
 THEN RAISE EXCEPTION 'Post-individual parity failed'; END IF;
 IF temporal THEN
   IF (SELECT count(*) FROM internal.academic_class_membership_events_v1 e WHERE e.school_id=school)<>128
   OR (SELECT count(*) FROM internal.academic_class_membership_events_v1 e WHERE e.school_id=school AND e.event_kind='individual')<>4
   THEN RAISE EXCEPTION 'Temporal individual movement count differs'; END IF;
 END IF;
END $test$;
SELECT 'CLASS_ORGANIZATION_WRITER_FIXTURE_OK_62_1116_18' AS result;
