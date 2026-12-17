\set ON_ERROR_STOP on
-- Disposable PG17; installed canonical bodies and boundary, synthetic data.
BEGIN;
INSERT INTO public.classes(id,escola_id,curso_id,nome,ano_letivo_id)
VALUES(batch_id(890),batch_id(1),batch_id(301),'Classe teste atómica',batch_id(31));
INSERT INTO public.curso_curriculos(id,escola_id,curso_id,classe_id,ano_letivo_id,version,status)
VALUES(batch_id(891),batch_id(1),batch_id(301),batch_id(890),batch_id(31),1,'published');
INSERT INTO public.curso_matriz(id,escola_id,curso_id,classe_id,disciplina_id,curso_curriculo_id,carga_horaria,carga_horaria_semanal,obrigatoria,ativo,classificacao,periodos_ativos,entra_no_horario,avaliacao_mode,status_completude,conta_para_media_med)
VALUES(batch_id(892),batch_id(1),batch_id(301),batch_id(890),batch_id(320),batch_id(891),3,3,true,true,'core',ARRAY[1,2,3],true,'inherit_school','completo',true);
-- Independent official components: both must survive any attempt to group them.
INSERT INTO public.curriculum_preset_subjects(id,name,subject_type)
VALUES(batch_id(895),'Língua Estrangeira','core'),(batch_id(896),'Língua Estrangeira II','core');
INSERT INTO public.classes(id,escola_id,curso_id,nome,ano_letivo_id)
VALUES(batch_id(897),batch_id(1),batch_id(301),'Classe dois componentes',batch_id(31));
INSERT INTO public.curso_curriculos(id,escola_id,curso_id,classe_id,ano_letivo_id,version,status)
VALUES(batch_id(898),batch_id(1),batch_id(301),batch_id(897),batch_id(31),1,'published');
INSERT INTO public.curso_matriz(id,escola_id,curso_id,classe_id,disciplina_id,curso_curriculo_id,preset_subject_id,carga_horaria,carga_horaria_semanal,obrigatoria,ativo,classificacao,periodos_ativos,entra_no_horario,avaliacao_mode,status_completude,conta_para_media_med)
SELECT batch_id(v.id),batch_id(1),batch_id(301),batch_id(897),d.id,batch_id(898),batch_id(v.preset),v.carga,v.carga,true,true,'core',ARRAY[1,2,3],true,'inherit_school','completo',true
FROM (VALUES(899,895,3,320),(900,896,4,321)) v(id,preset,carga,subject) JOIN public.disciplinas_catalogo d ON d.id=batch_id(v.subject) AND d.escola_id=batch_id(1);
INSERT INTO public.modelos_avaliacao(id,escola_id,tipo,is_default,curso_id,updated_at,componentes)
VALUES(batch_id(893),batch_id(1),'trimestral',false,batch_id(301),now(),'{}'::jsonb),
(batch_id(894),batch_id(2),'trimestral',false,NULL,now(),'{}'::jsonb);
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',batch_id(55),'escola_id',batch_id(1))::text,true);
SET LOCAL ROLE authenticated;
DO $test$
DECLARE r jsonb; v_new uuid; v_original uuid; v_subject uuid; v_row uuid; v_group_subject uuid; v_old_count integer; v_third uuid;
BEGIN
 IF (SELECT count(*) FROM public.curso_matriz WHERE curso_curriculo_id=batch_id(898))<>2 THEN RAISE EXCEPTION 'LANGUAGE_COMPONENT_FIXTURE_MISSING'; END IF;
 BEGIN
  PERFORM public.curriculo_atomic_edit_v1(batch_id(1),batch_id(31),batch_id(301),batch_id(897),NULL,batch_id(898),NULL,NULL,NULL,NULL,NULL,'group',
   jsonb_build_object('group','lingua_estrangeira','disciplineIds',jsonb_build_array(batch_id(320),batch_id(321))));
  RAISE EXCEPTION 'DISTINCT_LANGUAGE_COMPONENTS_COLLAPSED';
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM<>'CURRICULAR_LANGUAGE_COMPONENTS_DISTINCT' THEN RAISE; END IF;
 END;
 IF EXISTS(SELECT 1 FROM public.curso_curriculos WHERE classe_id=batch_id(897) AND status='draft')
 OR (SELECT count(*) FROM public.curso_matriz WHERE curso_curriculo_id=batch_id(898) AND obrigatoria AND grupo_opcao_turma IS NULL)<>2
 THEN RAISE EXCEPTION 'LANGUAGE_COMPONENTS_ROLLBACK_FAILED'; END IF;
 r:=public.curriculo_atomic_edit_v1(batch_id(1),batch_id(31),batch_id(301),batch_id(890),batch_id(892),batch_id(891),3,ARRAY[1,2,3],true,true,'core');
 IF r->>'unchanged'<>'true' THEN RAISE EXCEPTION 'NO_OP_CREATED_VERSION'; END IF;
 BEGIN
  PERFORM public.curriculo_atomic_edit_v1(batch_id(2),batch_id(31),batch_id(301),batch_id(890),batch_id(892),batch_id(891),4,ARRAY[1,2,3],true,true,'core');
  RAISE EXCEPTION 'CROSS_TENANT_ACCEPTED';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.curriculo_atomic_edit_v1(batch_id(1),batch_id(31),batch_id(301),batch_id(890),batch_id(892),batch_id(891),4,ARRAY[1,1],true,true,'core');
  RAISE EXCEPTION 'DUPLICATE_PERIOD_ACCEPTED';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 -- Reject a revoked session and a director without institutional capability.
 PERFORM set_config('fixture.session_revoked','true',true);
 BEGIN
  PERFORM public.curriculo_atomic_edit_v1(batch_id(1),batch_id(31),batch_id(301),batch_id(890),batch_id(892),batch_id(891),4,ARRAY[1,2,3],true,true,'core');
  RAISE EXCEPTION 'REVOKED_SESSION_ACCEPTED';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('fixture.session_revoked','false',true);
 PERFORM set_config('fixture.deny_institutional','true',true);
 BEGIN
  PERFORM public.curriculo_atomic_edit_v1(batch_id(1),batch_id(31),batch_id(301),batch_id(890),batch_id(892),batch_id(891),4,ARRAY[1,2,3],true,true,'core');
  RAISE EXCEPTION 'CAPABILITY_DENIAL_IGNORED';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('fixture.deny_institutional','false',true);
 -- Existing evidence fixture: changing the official load is incompatible.
 BEGIN
  PERFORM public.curriculo_atomic_edit_v1(batch_id(1),batch_id(31),batch_id(301),batch_id(311),batch_id(361),batch_id(341),4,ARRAY[1,2,3],true,true,'core');
  RAISE EXCEPTION 'INCOMPATIBLE_EDIT_ACCEPTED';
 EXCEPTION WHEN check_violation THEN NULL; END;
 IF EXISTS(SELECT 1 FROM public.curso_curriculos WHERE classe_id=batch_id(311) AND status='draft')
 OR (SELECT status FROM public.curso_curriculos WHERE id=batch_id(341))<>'published'
 OR (SELECT carga_horaria_semanal FROM public.curso_matriz WHERE id=batch_id(361))<>3
 THEN RAISE EXCEPTION 'ROLLBACK_FAILED'; END IF;
 r:=public.curriculo_atomic_edit_v1(batch_id(1),batch_id(31),batch_id(301),batch_id(890),batch_id(892),batch_id(891),4,ARRAY[1,2,3],true,true,'core');
 v_new:=(r->>'publishedId')::uuid;
 IF r->>'ok'<>'true' OR (SELECT status FROM public.curso_curriculos WHERE id=batch_id(891))<>'archived'
 OR (SELECT carga_horaria_semanal FROM public.curso_matriz WHERE curso_curriculo_id=v_new AND disciplina_id=batch_id(320))<>4
 OR EXISTS(SELECT 1 FROM public.curso_curriculos WHERE classe_id=batch_id(890) AND status='draft')
 OR (SELECT carga_horaria_semanal FROM public.curso_matriz WHERE id=batch_id(892))<>3
 THEN RAISE EXCEPTION 'ATOMIC_EDIT_FAILED %',r; END IF;
 BEGIN
  PERFORM public.curriculo_atomic_edit_v1(batch_id(1),batch_id(31),batch_id(301),batch_id(890),batch_id(892),batch_id(891),5,ARRAY[1,2,3],true,true,'core');
  RAISE EXCEPTION 'STALE_SOURCE_ACCEPTED';
 EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
 -- Creation, exact catalogue identity, special assessment and removal in the same executor.
 v_original:=v_new;
 r:=public.curriculo_atomic_edit_v1(batch_id(1),batch_id(31),batch_id(301),batch_id(890),NULL,v_new,2,ARRAY[1,2,3],true,true,'complementar','create',
 '{"nome":"Disciplina atómica","sigla":"DA","area":null,"isAvaliavel":true,"mode":"inherit_school","modelId":null,"baseId":null}'::jsonb);
 v_new:=(r->>'publishedId')::uuid;
 SELECT m.id,m.disciplina_id INTO STRICT v_row,v_subject FROM public.curso_matriz m JOIN public.disciplinas_catalogo d ON d.id=m.disciplina_id AND d.escola_id=m.escola_id
 WHERE m.curso_curriculo_id=v_new AND d.nome='Disciplina atómica';
 IF NOT EXISTS(SELECT 1 FROM public.curso_curriculos WHERE id=v_original AND status='archived') THEN RAISE EXCEPTION 'CREATE_NOT_PUBLISHED'; END IF;
 BEGIN
  PERFORM public.curriculo_atomic_edit_v1(batch_id(1),batch_id(31),batch_id(301),batch_id(890),v_row,v_new,2,ARRAY[1,2,3],true,true,'complementar','edit',
   jsonb_build_object('mode','custom','modelId',batch_id(894),'baseId',NULL));
  RAISE EXCEPTION 'CROSS_TENANT_MODEL_ACCEPTED';
 EXCEPTION WHEN check_violation THEN NULL; END;
 r:=public.curriculo_atomic_edit_v1(batch_id(1),batch_id(31),batch_id(301),batch_id(890),v_row,v_new,2,ARRAY[1,2,3],true,true,'complementar','edit',
   jsonb_build_object('mode','custom','modelId',batch_id(893),'baseId',NULL));
 v_new:=(r->>'publishedId')::uuid;
 SELECT id INTO STRICT v_row FROM public.curso_matriz WHERE curso_curriculo_id=v_new AND disciplina_id=v_subject AND avaliacao_mode='custom' AND modelo_excecao_id=batch_id(893);
 BEGIN
  PERFORM public.curriculo_atomic_edit_v1(batch_id(1),batch_id(31),batch_id(301),batch_id(311),batch_id(361),batch_id(341),NULL,NULL,NULL,NULL,NULL,'remove','{}');
  RAISE EXCEPTION 'LIVE_OFFERING_REMOVAL_ACCEPTED';
 EXCEPTION WHEN check_violation THEN NULL; END;
 v_original:=v_new;
 r:=public.curriculo_atomic_edit_v1(batch_id(1),batch_id(31),batch_id(301),batch_id(890),v_row,v_new,NULL,NULL,NULL,NULL,NULL,'remove','{}');
 v_new:=(r->>'publishedId')::uuid;
 IF EXISTS(SELECT 1 FROM public.curso_matriz WHERE curso_curriculo_id=v_new AND disciplina_id=v_subject)
 OR NOT EXISTS(SELECT 1 FROM public.curso_matriz WHERE curso_curriculo_id=v_original AND disciplina_id=v_subject)
 OR NOT EXISTS(SELECT 1 FROM public.disciplinas_catalogo WHERE id=v_subject)
 THEN RAISE EXCEPTION 'REMOVE_LOST_HISTORY'; END IF;
 -- Group publication needs at least two alternatives. Use the existing catalogue
 -- entry exactly; no turma is created by this operation.
 r:=public.curriculo_atomic_edit_v1(batch_id(1),batch_id(31),batch_id(301),batch_id(890),NULL,v_new,2,ARRAY[1,2,3],true,true,'complementar','create',
 '{"nome":"Disciplina atómica","sigla":"DA","area":null,"isAvaliavel":true,"mode":"inherit_school","modelId":null,"baseId":null}'::jsonb);
 v_new:=(r->>'publishedId')::uuid;
 r:=public.curriculo_atomic_edit_v1(batch_id(1),batch_id(31),batch_id(301),batch_id(890),NULL,v_new,NULL,NULL,NULL,NULL,NULL,'group',
 jsonb_build_object('group','escolha_teste','disciplineIds',jsonb_build_array(batch_id(320),v_subject)));
 v_new:=(r->>'publishedId')::uuid;
 IF (SELECT count(*) FROM public.curso_matriz WHERE curso_curriculo_id=v_new AND grupo_opcao_turma='escolha_teste' AND classificacao='optativa' AND NOT obrigatoria)<>2
 OR EXISTS(SELECT 1 FROM public.curso_curriculos WHERE classe_id=batch_id(890) AND status='draft')
 THEN RAISE EXCEPTION 'GROUP_NOT_ATOMIC'; END IF;
 -- Extend to three members, then explicitly detach one while keeping two.
 r:=public.curriculo_atomic_edit_v1(batch_id(1),batch_id(31),batch_id(301),batch_id(890),NULL,v_new,2,ARRAY[1,2,3],true,true,'complementar','create',
 '{"nome":"Terceira alternativa","sigla":"TA","area":null,"isAvaliavel":true,"mode":"inherit_school","modelId":null,"baseId":null}'::jsonb);
 v_new:=(r->>'publishedId')::uuid;
 SELECT m.disciplina_id INTO STRICT v_third FROM public.curso_matriz m JOIN public.disciplinas_catalogo d ON d.id=m.disciplina_id
 WHERE m.curso_curriculo_id=v_new AND d.nome='Terceira alternativa';
 r:=public.curriculo_atomic_edit_v1(batch_id(1),batch_id(31),batch_id(301),batch_id(890),NULL,v_new,NULL,NULL,NULL,NULL,NULL,'group',
 jsonb_build_object('group','escolha_teste','disciplineIds',jsonb_build_array(batch_id(320),v_subject,v_third),'exits','{}'::jsonb));
 v_new:=(r->>'publishedId')::uuid;
 v_original:=v_new;
 BEGIN
  PERFORM public.curriculo_atomic_edit_v1(batch_id(1),batch_id(31),batch_id(301),batch_id(890),NULL,v_new,NULL,NULL,NULL,NULL,NULL,'group',
   jsonb_build_object('group','escolha_teste','disciplineIds',jsonb_build_array(batch_id(320),v_subject),'exits','{}'::jsonb));
  RAISE EXCEPTION 'MISSING_PARTIAL_EXIT_ACCEPTED';
 EXCEPTION WHEN check_violation THEN NULL; END;
 r:=public.curriculo_atomic_edit_v1(batch_id(1),batch_id(31),batch_id(301),batch_id(890),NULL,v_new,NULL,NULL,NULL,NULL,NULL,'group',
 jsonb_build_object('group','escolha_teste','disciplineIds',jsonb_build_array(batch_id(320),v_subject),'exits',jsonb_build_object(v_third::text,'complementar')));
 v_new:=(r->>'publishedId')::uuid;
 IF (SELECT count(*) FROM public.curso_matriz WHERE curso_curriculo_id=v_new AND grupo_opcao_turma='escolha_teste')<>2
 OR NOT EXISTS(SELECT 1 FROM public.curso_matriz WHERE curso_curriculo_id=v_new AND disciplina_id=v_third AND grupo_opcao_turma IS NULL AND classificacao='complementar')
 OR (SELECT count(*) FROM public.curso_matriz WHERE curso_curriculo_id=v_original AND grupo_opcao_turma='escolha_teste')<>3
 THEN RAISE EXCEPTION 'PARTIAL_GROUP_EXIT_FAILED'; END IF;
 -- Exact composition must never silently detach a member.
 BEGIN
  PERFORM public.curriculo_atomic_edit_v1(batch_id(1),batch_id(31),batch_id(301),batch_id(890),NULL,v_new,NULL,NULL,NULL,NULL,NULL,'group',
   jsonb_build_object('group','escolha_teste','disciplineIds','[]'::jsonb,'exits','{}'::jsonb));
  RAISE EXCEPTION 'MISSING_GROUP_EXIT_ACCEPTED';
 EXCEPTION WHEN check_violation THEN NULL; END;
 v_original:=v_new;
 r:=public.curriculo_atomic_edit_v1(batch_id(1),batch_id(31),batch_id(301),batch_id(890),NULL,v_new,NULL,NULL,NULL,NULL,NULL,'group',
  jsonb_build_object('group','escolha_teste','disciplineIds','[]'::jsonb,'exits',jsonb_build_object(batch_id(320)::text,'core',v_subject::text,'remove')));
 v_new:=(r->>'publishedId')::uuid;
 IF NOT EXISTS(SELECT 1 FROM public.curso_matriz WHERE curso_curriculo_id=v_new AND disciplina_id=batch_id(320) AND grupo_opcao_turma IS NULL AND classificacao='core' AND obrigatoria)
 OR EXISTS(SELECT 1 FROM public.curso_matriz WHERE curso_curriculo_id=v_new AND disciplina_id=v_subject)
 OR (SELECT count(*) FROM public.curso_matriz WHERE curso_curriculo_id=v_original AND grupo_opcao_turma='escolha_teste')<>2
 OR NOT EXISTS(SELECT 1 FROM public.disciplinas_catalogo WHERE id=v_subject)
 THEN RAISE EXCEPTION 'GROUP_DISSOLUTION_LOST_HISTORY'; END IF;
 -- Restore a two-member group for the active-turma negative test below.
 r:=public.curriculo_atomic_edit_v1(batch_id(1),batch_id(31),batch_id(301),batch_id(890),NULL,v_new,NULL,NULL,NULL,NULL,NULL,'group',
 jsonb_build_object('group','escolha_teste','disciplineIds',jsonb_build_array(batch_id(320),v_third),'exits','{}'::jsonb));
END $test$;
RESET ROLE;
INSERT INTO public.turmas(escola_id,curso_id,classe_id,ano_letivo_id,ano_letivo,session_id,opcoes_curriculares_turma)
VALUES(batch_id(1),batch_id(301),batch_id(890),batch_id(31),2026,batch_id(31),jsonb_build_object('escolha_teste',batch_id(320)));
SET LOCAL ROLE authenticated;
DO $live_group$
DECLARE v_published uuid; v_exits jsonb;
BEGIN
 SELECT id INTO STRICT v_published FROM public.curso_curriculos WHERE escola_id=batch_id(1) AND classe_id=batch_id(890) AND status='published';
 SELECT jsonb_object_agg(disciplina_id::text,'core'::text) INTO v_exits FROM public.curso_matriz
 WHERE curso_curriculo_id=v_published AND grupo_opcao_turma='escolha_teste';
 BEGIN
  PERFORM public.curriculo_atomic_edit_v1(batch_id(1),batch_id(31),batch_id(301),batch_id(890),NULL,v_published,NULL,NULL,NULL,NULL,NULL,'group',
  jsonb_build_object('group','escolha_teste','disciplineIds','[]'::jsonb,'exits',v_exits));
  RAISE EXCEPTION 'LIVE_GROUP_DISSOLUTION_ACCEPTED';
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM<>'CURRICULAR_GROUP_LIVE_REVIEW_REQUIRED' THEN RAISE; END IF;
 END;
 IF EXISTS(SELECT 1 FROM public.curso_curriculos WHERE classe_id=batch_id(890) AND status='draft')
 OR NOT EXISTS(SELECT 1 FROM public.curso_curriculos WHERE id=v_published AND status='published')
 OR (SELECT count(*) FROM public.curso_matriz WHERE curso_curriculo_id=v_published AND grupo_opcao_turma='escolha_teste')<>2
 THEN RAISE EXCEPTION 'LIVE_GROUP_DISSOLUTION_NOT_ROLLED_BACK'; END IF;
END $live_group$;
RESET ROLE;
DO $evidence$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.turma_disciplinas WHERE id=batch_id(703) AND curso_matriz_id=batch_id(361) AND professor_id=batch_id(780))
 OR NOT EXISTS(SELECT 1 FROM public.notas WHERE id=batch_id(701) AND avaliacao_id=batch_id(704) AND valor=15)
 OR NOT EXISTS(SELECT 1 FROM public.frequencias WHERE id=batch_id(702) AND aula_id=batch_id(705) AND status='presente' AND observacao='registo anterior')
 OR NOT EXISTS(SELECT 1 FROM public.avaliacoes WHERE id=batch_id(704))
 THEN RAISE EXCEPTION 'ATOMIC_EDIT_LOST_ACADEMIC_EVIDENCE'; END IF;
END $evidence$;
ROLLBACK;
SELECT 'PASS: atomic edit scope, no-op, stale source, rollback, publication';
