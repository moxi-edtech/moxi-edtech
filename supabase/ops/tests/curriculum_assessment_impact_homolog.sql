BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
-- Hosted synthetic test. Install candidate inside the same rollback transaction.
DO $f$ DECLARE s uuid:='4089c237-b2f8-4317-b2d5-8a9db07284af'; a uuid:='9de986e9-b0e1-4ac6-b9f0-a10d84086dfc'; j uuid:=gen_random_uuid(); BEGIN
IF EXISTS(SELECT 1 FROM auth.users WHERE email IS NULL OR email NOT LIKE '%.invalid') OR EXISTS(SELECT 1 FROM public.turmas) OR EXISTS(SELECT 1 FROM public.alunos) OR EXISTS(SELECT 1 FROM public.cursos) THEN RAISE EXCEPTION 'NOT_SYNTHETIC'; END IF;
INSERT INTO auth.sessions(id,user_id,created_at,updated_at) VALUES(j,a,now(),now());
PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',a,'role','authenticated','session_id',j,'app_metadata',jsonb_build_object('escola_id',s))::text,true);
PERFORM set_config('request.jwt.claim.sub',a::text,true);
END $f$;
SET LOCAL ROLE authenticated;
DO $t$ DECLARE s uuid:='4089c237-b2f8-4317-b2d5-8a9db07284af'; y uuid:='610d003e-3a7e-444e-a7b5-245fc8a8edad'; c uuid; cl uuid; r jsonb; t uuid; o uuid; v integer; p jsonb; BEGIN
r:=public.curriculo_install_orchestrated(s,'esg_ciclo1',y,true,false,NULL,'{}'::jsonb,'academic-domino-fixture');
IF r->>'ok'<>'true' THEN RAISE EXCEPTION 'INSTALL_FAILED %',r; END IF;
c:=(r->'applied'->>'curso_id')::uuid;
o:=public.ensure_k12_course_offering(s,c,'esg_ciclo1'); IF o IS NULL THEN RAISE EXCEPTION 'OFFERING_NOT_CONFIGURED'; END IF;
SELECT id INTO cl FROM public.classes WHERE escola_id=s AND curso_id=c ORDER BY numero LIMIT 1;
SELECT version INTO STRICT v FROM public.curso_curriculos WHERE escola_id=s AND curso_id=c AND classe_id=cl AND ano_letivo_id=y AND status='published';
r:=public.gerar_turmas_from_curriculo(s,c,2026,jsonb_build_object('capacidadeMaxima',43,'turmas',jsonb_build_array(jsonb_build_object('classeId',cl,'turno','M','quantidade',1))),'academic-domino-generate');
IF r->>'ok'<>'true' THEN RAISE EXCEPTION 'GENERATION_FAILED %',r; END IF;
t:=(r->'turmas'->0->>'id')::uuid;
IF NOT EXISTS(SELECT 1 FROM public.turmas WHERE id=t AND curso_id=c AND classe_id=cl AND escola_id=s AND ano_letivo_id=y AND capacidade_maxima=43) THEN RAISE EXCEPTION 'COURSE_IDENTITY_OR_CAPACITY_LOST'; END IF;
p:=public.curriculo_publication_impact_v1(s,c,y,v,cl);
IF (p->>'assessments_created')::int<>0 THEN RAISE EXCEPTION 'DUPLICATE_IMPACT %',p; END IF;
BEGIN PERFORM public.curriculo_publication_impact_v1('bc4c3a28-d60d-43e7-b8f7-24604fe3dfce',c,y,v,cl); RAISE EXCEPTION 'CROSS_TENANT_PREVIEW'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
PERFORM set_config('domino.fixture',jsonb_build_object('s',s,'y',y,'c',c,'cl',cl,'v',v,'t',t)::text,true);
END $t$;
RESET ROLE;
-- Remove two synthetic assessment rows only; never alter a real record.
DELETE FROM public.avaliacoes WHERE id IN (SELECT a.id FROM public.avaliacoes a JOIN public.turma_disciplinas d ON d.id=a.turma_disciplina_id AND d.escola_id=a.escola_id
WHERE d.turma_id=(current_setting('domino.fixture')::jsonb->>'t')::uuid ORDER BY a.id LIMIT 2);
SET LOCAL ROLE authenticated;
DO $verify$ DECLARE f jsonb:=current_setting('domino.fixture')::jsonb; s uuid:=(f->>'s')::uuid;c uuid:=(f->>'c')::uuid;y uuid:=(f->>'y')::uuid;cl uuid:=(f->>'cl')::uuid;t uuid:=(f->>'t')::uuid;v integer:=(f->>'v')::int;p jsonb;r record;before_ids uuid[];actual jsonb; BEGIN
SELECT array_agg(a.id) INTO before_ids FROM public.avaliacoes a JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id AND td.escola_id=a.escola_id WHERE td.escola_id=s AND td.turma_id=t;
p:=public.curriculo_publication_impact_v1(s,c,y,v,cl);
IF (p->>'assessments_created')::int<>2 OR p IS DISTINCT FROM public.curriculo_publication_impact_v1(s,c,y,v,cl) THEN RAISE EXCEPTION 'IMPACT_NOT_EXACT %',p; END IF;
IF has_function_privilege(current_user,'public.curriculo_publish_atomic_v2(uuid,uuid,uuid,integer,boolean,uuid)','EXECUTE')
 OR has_function_privilege(current_user,'public.curriculo_publish(uuid,uuid,uuid,integer,boolean)','EXECUTE')
 OR has_function_privilege(current_user,'public.curriculo_publish(uuid,uuid,uuid,integer,boolean,uuid)','EXECUTE')
 OR has_function_privilege(current_user,'public.curriculo_publish_legacy(uuid,uuid,uuid,integer,boolean)','EXECUTE')
 OR has_function_privilege(current_user,'public.curriculo_publish_single(uuid,uuid,uuid,integer,boolean,uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'DIRECT_PUBLICATION_EXECUTABLE'; END IF;
BEGIN
 PERFORM public.curriculo_publish_reviewed_v1(s,c,y,v,cl,'00000000000000000000000000000000');
 RAISE EXCEPTION 'STALE_REVIEW_ACCEPTED';
EXCEPTION WHEN serialization_failure THEN IF SQLERRM<>'CURRICULUM_IMPACT_STALE' THEN RAISE; END IF; END;
SELECT * INTO STRICT r FROM public.curriculo_publish_reviewed_v1(s,c,y,v,cl,p->>'digest');
IF NOT r.ok OR (r.sync_summary->>'assessments_created')::int<>2 THEN RAISE EXCEPTION 'WRITER_MISMATCH %',r; END IF;
SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.turma_id,q.disciplina_id,q.trimestre,q.tipo,q.periodo_letivo_id),'[]'::jsonb) INTO actual FROM (
SELECT t.id turma_id,t.nome turma_nome,cm.disciplina_id,dc.nome disciplina_nome,a.periodo_letivo_id,a.trimestre,a.tipo,a.nota_max,a.peso
FROM public.avaliacoes a JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id AND td.escola_id=a.escola_id
JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
JOIN public.disciplinas_catalogo dc ON dc.id=cm.disciplina_id AND dc.escola_id=cm.escola_id
WHERE a.escola_id=s AND t.id=(f->>'t')::uuid AND NOT a.id=ANY(before_ids)) q;
IF actual IS DISTINCT FROM p->'items' THEN RAISE EXCEPTION 'IMPACT_ITEMS_MISMATCH % <> %',actual,p->'items'; END IF;
PERFORM set_config('domino.result',jsonb_build_object('capacity',43,'disciplines',(SELECT count(*) FROM public.turma_disciplinas d WHERE d.escola_id=s AND d.turma_id=t),'preview',p->'assessments_created','writer',r.sync_summary->'assessments_created','exact_items',true)::text,true);
END $verify$;
RESET ROLE;
-- Verify a new subject cannot be published indirectly. Both paths must retain
-- drafts, leave official versions unchanged, and create no evaluations.
SET LOCAL ROLE authenticated;
DO $specialized$
DECLARE f jsonb:=current_setting('domino.fixture')::jsonb;s uuid:=(f->>'s')::uuid;c uuid:=(f->>'c')::uuid;y uuid:=(f->>'y')::uuid;cl uuid:=(f->>'cl')::uuid;
 cid uuid; cl2 uuid; cid2 uuid; r jsonb; scopes jsonb; subjects jsonb; p jsonb; before_count bigint;
BEGIN
 SELECT id INTO STRICT cid FROM public.curso_curriculos WHERE escola_id=s AND curso_id=c AND classe_id=cl AND ano_letivo_id=y AND status='published';
 SELECT count(*) INTO before_count FROM public.avaliacoes WHERE escola_id=s;
 BEGIN
  r:=public.curriculo_atomic_edit_v1(s,y,c,cl,NULL,cid,2,ARRAY[1,2,3],true,true,'core','create',jsonb_build_object('nome','Disciplina Sintetica Especializada','sigla','DSE','area','Teste','isAvaliavel',true));
  IF r->>'reviewRequired' IS DISTINCT FROM 'true' OR NOT EXISTS(SELECT 1 FROM public.curso_curriculos WHERE id=(r->>'draftId')::uuid AND status='draft')
   OR NOT EXISTS(SELECT 1 FROM public.curso_curriculos WHERE id=cid AND status='published')
   OR (SELECT count(*) FROM public.avaliacoes WHERE escola_id=s)<>before_count THEN RAISE EXCEPTION 'SPECIALIZED_REVIEW_FAILED'; END IF;
  RAISE EXCEPTION 'TEST_RESET' USING ERRCODE='P0002';
 EXCEPTION WHEN no_data_found THEN IF SQLERRM<>'TEST_RESET' THEN RAISE; END IF; END;
 SELECT id INTO STRICT cl2 FROM public.classes WHERE escola_id=s AND curso_id=c AND id<>cl ORDER BY numero LIMIT 1;
 SELECT id INTO STRICT cid2 FROM public.curso_curriculos WHERE escola_id=s AND curso_id=c AND classe_id=cl2 AND ano_letivo_id=y AND status='published';
 scopes:=jsonb_build_array(jsonb_build_object('cursoId',c,'classeId',cl),jsonb_build_object('cursoId',c,'classeId',cl2));
 subjects:=jsonb_build_array(jsonb_build_object('nome','Disciplina Sintetica Lote','carga',2,'classificacao','core'));
 p:=public.curriculo_self_service_batch_v1(s,y,scopes,NULL,subjects,NULL);
 r:=public.curriculo_self_service_batch_v1(s,y,scopes,NULL,subjects,p->>'revision');
 IF r->>'reviewRequired' IS DISTINCT FROM 'true' OR jsonb_array_length(r->'published')<>0 OR jsonb_array_length(r->'prepared')<>2
 OR (SELECT count(*) FROM public.curso_curriculos WHERE id IN (SELECT (j->>'draftId')::uuid FROM jsonb_array_elements(r->'prepared') j) AND status='draft')<>2
 OR NOT EXISTS(SELECT 1 FROM public.curso_curriculos WHERE id=cid2 AND status='published')
 OR NOT EXISTS(SELECT 1 FROM public.curso_curriculos WHERE id=cid AND status='published')
 OR (SELECT count(*) FROM public.avaliacoes WHERE escola_id=s)<>before_count THEN RAISE EXCEPTION 'BATCH_REVIEW_FAILED'; END IF;
 PERFORM set_config('domino.result',(current_setting('domino.result')::jsonb||jsonb_build_object('specialized_draft',true,'batch_draft',true,'batch_classes',2))::text,true);
 -- Installer retry may not publish later edits to an already published class.
 r:=public.curriculo_install_orchestrated(s,'esg_ciclo1',y,true,false,NULL,'{}'::jsonb,'academic-domino-install-retry');
 IF NOT EXISTS(SELECT 1 FROM public.curso_curriculos WHERE id=cid AND status='published') OR NOT EXISTS(SELECT 1 FROM public.curso_curriculos WHERE escola_id=s AND curso_id=c AND classe_id=cl AND status='draft')
 OR (SELECT count(*) FROM public.avaliacoes WHERE escola_id=s)<>before_count THEN RAISE EXCEPTION 'INSTALLER_RETRY_CHANGED_OFFICIAL'; END IF;
END $specialized$;
RESET ROLE;
-- Deliberately leave one missing evaluation in an existing synthetic class.
DELETE FROM public.avaliacoes WHERE id=(SELECT a.id FROM public.avaliacoes a JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id AND td.escola_id=a.escola_id WHERE td.turma_id=(current_setting('domino.fixture')::jsonb->>'t')::uuid ORDER BY a.id LIMIT 1);
SET LOCAL ROLE authenticated;
DO $scope_test$
DECLARE f jsonb:=current_setting('domino.fixture')::jsonb;s uuid:=(f->>'s')::uuid;c uuid:=(f->>'c')::uuid;y uuid:=(f->>'y')::uuid;cl uuid:=(f->>'cl')::uuid;t uuid:=(f->>'t')::uuid; old_count integer; new_count integer; r jsonb; nt uuid;
BEGIN
 IF has_function_privilege(current_user,'public.curriculo_create_avaliacoes_for_turmas(uuid,uuid,uuid,uuid)','EXECUTE')
 OR has_function_privilege(current_user,'internal.curriculum_create_assessments_scoped_v1(uuid,uuid,uuid,uuid,uuid[])','EXECUTE')
 OR has_function_privilege(current_user,'public.curriculo_rebuild_turma_disciplinas(uuid,uuid,uuid)','EXECUTE')
 OR has_function_privilege(current_user,'public.curriculo_rebuild_turma_disciplinas(uuid,uuid,uuid,uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'ASSESSMENT_DIRECT_WRITER_EXECUTABLE'; END IF;
 SELECT count(*) INTO old_count FROM public.avaliacoes a JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id AND td.escola_id=a.escola_id WHERE td.turma_id=t;
 PERFORM public.curriculo_sync_published_offerings(s,c,y,cl);
 IF (SELECT count(*) FROM public.avaliacoes a JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id AND td.escola_id=a.escola_id WHERE td.turma_id=t)<>old_count THEN RAISE EXCEPTION 'SYNC_CREATED_ASSESSMENTS'; END IF;
 r:=public.gerar_turmas_from_curriculo(s,c,2026,jsonb_build_object('capacidadeMaxima',43,'turmas',jsonb_build_array(jsonb_build_object('classeId',cl,'turno','T','quantidade',1))),'academic-domino-generation-scope');
 IF r->>'ok'<>'true' THEN RAISE EXCEPTION 'SCOPED_GENERATION_FAILED %',r; END IF;
 nt:=(r->'turmas'->0->>'id')::uuid;
 SELECT count(*) INTO new_count FROM public.avaliacoes a JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id AND td.escola_id=a.escola_id WHERE td.turma_id=nt;
 IF nt IS NULL OR nt=t OR new_count<1 OR (SELECT count(*) FROM public.avaliacoes a JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id AND td.escola_id=a.escola_id WHERE td.turma_id=t)<>old_count THEN RAISE EXCEPTION 'GENERATION_SCOPE_LEAK'; END IF;
 PERFORM set_config('domino.result',(current_setting('domino.result')::jsonb||jsonb_build_object('direct_assessment_blocked',true,'sync_only',true,'new_class_assessments',new_count,'old_class_untouched',true))::text,true);
END $scope_test$;
RESET ROLE;
SELECT current_setting('domino.result')::jsonb result;
ROLLBACK;
