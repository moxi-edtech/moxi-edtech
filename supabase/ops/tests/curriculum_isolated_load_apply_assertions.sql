\set ON_ERROR_STOP on
BEGIN;
-- Two independent subjects in the published curriculum and a pending draft
-- with a different load, classification and assessment settings.
INSERT INTO public.classes(id,escola_id,curso_id,nome,ano_letivo_id)
 VALUES(batch_id(971),batch_id(1),batch_id(301),'Classe carga isolada',batch_id(31));
INSERT INTO public.curso_curriculos(id,escola_id,curso_id,classe_id,ano_letivo_id,version,status)
 VALUES(batch_id(972),batch_id(1),batch_id(301),batch_id(971),batch_id(31),1,'published'),
 (batch_id(973),batch_id(1),batch_id(301),batch_id(971),batch_id(31),2,'draft');
INSERT INTO public.curso_matriz(id,escola_id,curso_id,classe_id,disciplina_id,curso_curriculo_id,carga_horaria,carga_horaria_semanal,obrigatoria,ativo,classificacao,periodos_ativos,entra_no_horario,avaliacao_mode,status_completude,conta_para_media_med)
 SELECT batch_id(v.id),batch_id(1),batch_id(301),batch_id(971),batch_id(v.subject),batch_id(v.parent),v.carga,v.carga,v.core,true,
 CASE WHEN v.core THEN 'core' ELSE 'complementar' END,v.periodos,true,'inherit_school','completo',v.media
 FROM (VALUES(974,320,972,3,true,ARRAY[1,2,3],true),(975,321,972,4,true,ARRAY[1,2,3],true),
 (976,320,973,3,true,ARRAY[1,2,3],true),(977,321,973,7,false,ARRAY[1,2],false)) v(id,subject,parent,carga,core,periodos,media);
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',batch_id(55),'escola_id',batch_id(1))::text,true);
SET LOCAL ROLE authenticated;
DO $test$
DECLARE r jsonb; published uuid; selected_matrix uuid; old_pending jsonb; old_other jsonb; old_original jsonb; other_class_draft jsonb;
BEGIN
 SELECT to_jsonb(m) INTO old_pending FROM public.curso_matriz m WHERE m.id=batch_id(977);
 SELECT to_jsonb(m) INTO old_original FROM public.curso_matriz m WHERE m.id=batch_id(974);
 SELECT to_jsonb(m) INTO old_other FROM public.curso_matriz m WHERE m.id=batch_id(975);
 SELECT coalesce(jsonb_agg(to_jsonb(cc) ORDER BY cc.id),'[]'::jsonb) INTO other_class_draft
 FROM public.curso_curriculos cc WHERE cc.escola_id=batch_id(1) AND cc.classe_id<>batch_id(971);
 -- Identity mismatch and foreign tenant must not write.
 BEGIN
  PERFORM public.curriculo_atomic_edit_v1(batch_id(1),batch_id(31),batch_id(301),batch_id(971),batch_id(974),batch_id(972),5,NULL,NULL,NULL,NULL,'load',jsonb_build_object('actorId',batch_id(56)));
  RAISE EXCEPTION 'WRONG_ACTOR_ACCEPTED';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN
  PERFORM public.curriculo_atomic_edit_v1(batch_id(2),batch_id(31),batch_id(301),batch_id(971),batch_id(974),batch_id(972),5,NULL,NULL,NULL,NULL,'load',jsonb_build_object('actorId',batch_id(55)));
  RAISE EXCEPTION 'WRONG_TENANT_ACCEPTED';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 r:=public.curriculo_atomic_edit_v1(batch_id(1),batch_id(31),batch_id(301),batch_id(971),batch_id(974),batch_id(972),3,NULL,NULL,NULL,NULL,'load',jsonb_build_object('actorId',batch_id(55)));
 IF r->>'unchanged' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'NO_OP_FAILED'; END IF;
 -- A draft ID is never accepted as a published baseline.
 BEGIN
  PERFORM public.curriculo_atomic_edit_v1(batch_id(1),batch_id(31),batch_id(301),batch_id(971),batch_id(976),batch_id(973),5,NULL,NULL,NULL,NULL,'load',jsonb_build_object('actorId',batch_id(55)));
  RAISE EXCEPTION 'PENDING_DRAFT_ACCEPTED_AS_SOURCE';
 EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
 r:=public.curriculo_atomic_edit_v1(batch_id(1),batch_id(31),batch_id(301),batch_id(971),batch_id(974),batch_id(972),5,NULL,NULL,NULL,NULL,'load',jsonb_build_object('actorId',batch_id(55)));
 published:=(r->>'publishedId')::uuid;
 IF r->>'ok' IS DISTINCT FROM 'true' OR r->>'pendingPreserved' IS DISTINCT FROM 'true' OR published IS NULL
 OR (SELECT status FROM public.curso_curriculos WHERE id=batch_id(972)) IS DISTINCT FROM 'archived'
 OR (SELECT status FROM public.curso_curriculos WHERE id=batch_id(973)) IS DISTINCT FROM 'draft'
 OR (SELECT version FROM public.curso_curriculos WHERE id=batch_id(973))<>4
 OR (SELECT version FROM public.curso_curriculos WHERE id=published)<>3
 OR (SELECT count(*) FROM public.curso_curriculos WHERE classe_id=batch_id(971) AND status='draft')<>1
 OR (SELECT count(*) FROM public.curso_matriz WHERE curso_curriculo_id=published)<>2
 OR (SELECT carga_horaria_semanal FROM public.curso_matriz WHERE curso_curriculo_id=published AND disciplina_id=batch_id(320))<>5
 OR (SELECT carga_horaria_semanal FROM public.curso_matriz WHERE id=batch_id(976))<>5
 OR (SELECT to_jsonb(m) FROM public.curso_matriz m WHERE m.id=batch_id(977)) IS DISTINCT FROM old_pending
 OR (SELECT to_jsonb(m) FROM public.curso_matriz m WHERE m.id=batch_id(974)) IS DISTINCT FROM old_original
 OR (SELECT to_jsonb(m)-ARRAY['id','curso_curriculo_id','created_at'] FROM public.curso_matriz m WHERE m.curso_curriculo_id=published AND m.disciplina_id=batch_id(321)) IS DISTINCT FROM (old_other-ARRAY['id','curso_curriculo_id','created_at'])
 OR (SELECT coalesce(jsonb_agg(to_jsonb(cc) ORDER BY cc.id),'[]'::jsonb) FROM public.curso_curriculos cc WHERE cc.escola_id=batch_id(1) AND cc.classe_id<>batch_id(971)) IS DISTINCT FROM other_class_draft
 THEN RAISE EXCEPTION 'ISOLATED_PUBLICATION_LOST_PENDING_OR_OTHER_SCOPE %',r; END IF;
 -- An independently edited load in the pending draft remains pending.
 SELECT m.id INTO STRICT selected_matrix FROM public.curso_matriz m WHERE m.curso_curriculo_id=published AND m.disciplina_id=batch_id(321);
 r:=public.curriculo_atomic_edit_v1(batch_id(1),batch_id(31),batch_id(301),batch_id(971),selected_matrix,published,6,NULL,NULL,NULL,NULL,'load',jsonb_build_object('actorId',batch_id(55)));
 IF (SELECT to_jsonb(m) FROM public.curso_matriz m WHERE m.id=batch_id(977)) IS DISTINCT FROM old_pending
 OR (SELECT carga_horaria_semanal FROM public.curso_matriz WHERE curso_curriculo_id=(r->>'publishedId')::uuid AND disciplina_id=batch_id(321))<>6
 THEN RAISE EXCEPTION 'INDEPENDENT_PENDING_LOAD_OVERWRITTEN'; END IF;
 -- A stale official identifier must reject, with all prior writes retained.
 BEGIN
  PERFORM public.curriculo_atomic_edit_v1(batch_id(1),batch_id(31),batch_id(301),batch_id(971),batch_id(974),batch_id(972),8,NULL,NULL,NULL,NULL,'load',jsonb_build_object('actorId',batch_id(55)));
  RAISE EXCEPTION 'STALE_OFFICIAL_ACCEPTED';
 EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
 -- Existing incompatible live academic evidence remains protected.
 BEGIN
  PERFORM public.curriculo_atomic_edit_v1(batch_id(1),batch_id(31),batch_id(301),batch_id(311),batch_id(361),batch_id(341),4,NULL,NULL,NULL,NULL,'load',jsonb_build_object('actorId',batch_id(55)));
  RAISE EXCEPTION 'LIVE_INCOMPATIBLE_LOAD_ACCEPTED';
 EXCEPTION WHEN check_violation THEN NULL; END;
 IF (SELECT status FROM public.curso_curriculos WHERE id=batch_id(341)) IS DISTINCT FROM 'published'
 OR EXISTS(SELECT 1 FROM public.curso_curriculos WHERE classe_id=batch_id(311) AND status='draft')
 OR NOT EXISTS(SELECT 1 FROM public.turma_disciplinas WHERE id=batch_id(703) AND curso_matriz_id=batch_id(361) AND professor_id=batch_id(780))
 THEN RAISE EXCEPTION 'LIVE_EVIDENCE_ROLLBACK_FAILED'; END IF;
END $test$;
RESET ROLE;
SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;
SELECT 'PASS: isolated load, pending draft rebase, same-field preservation, exact scope and live evidence rollback';
