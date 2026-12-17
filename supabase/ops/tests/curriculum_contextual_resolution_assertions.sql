\set ON_ERROR_STOP on
-- Use a personalized course's existing unversioned matrix, and an ordinary
-- preset-bound class. Both must pass through the same RLS-bound draft writer.
INSERT INTO public.cursos(id,escola_id,nome,codigo,curriculum_key,is_custom) VALUES
(batch_id(801),batch_id(1),'Personalizado','CP',NULL,true),
(batch_id(802),batch_id(1),'Com modelo','CM','esg_puniv_cej',false),
(batch_id(803),batch_id(1),'Sem modelo','SM',NULL,true);
INSERT INTO public.classes(id,escola_id,curso_id,nome,ano_letivo_id) VALUES
(batch_id(811),batch_id(1),batch_id(801),'10ª Classe',batch_id(31)),
(batch_id(812),batch_id(1),batch_id(802),'12ª Classe',batch_id(31)),
(batch_id(813),batch_id(1),batch_id(803),'12ª Classe',batch_id(31));
INSERT INTO public.curso_matriz(id,escola_id,curso_id,classe_id,disciplina_id,curso_curriculo_id,carga_horaria,carga_horaria_semanal,obrigatoria,ativo,classificacao,periodos_ativos,entra_no_horario,avaliacao_mode,status_completude,conta_para_media_med)
VALUES(batch_id(821),batch_id(1),batch_id(801),batch_id(811),batch_id(320),NULL,3,3,true,true,'core',ARRAY[1,2,3],true,'inherit_school','completo',true);
INSERT INTO public.curriculum_preset_subjects(id,preset_id,grade_level,name,weekly_hours,conta_para_media_med,is_active,subject_type)
VALUES(batch_id(831),'esg_puniv_cej','12ª Classe','Matematica',4,true,true,'core'),
(batch_id(832),'esg_puniv_cej','12ª Classe','Ingles',3,true,true,'eletivo'),
(batch_id(833),'esg_puniv_cej','11ª Classe','Nao pertence',3,true,true,'core');
INSERT INTO public.school_subjects(escola_id,preset_subject_id,custom_name,custom_weekly_hours,conta_para_media_med,is_active)
VALUES(batch_id(1),batch_id(831),'Matematica escolar',5,true,true),
(batch_id(2),batch_id(831),'Outro tenant',8,false,true);
INSERT INTO public.turmas(id,escola_id,curso_id,classe_id,ano_letivo_id,ano_letivo,session_id)
VALUES(batch_id(841),batch_id(1),batch_id(801),batch_id(811),batch_id(31),2026,batch_id(31));
INSERT INTO public.turma_disciplinas(id,escola_id,turma_id,curso_matriz_id,professor_id,carga_horaria_semanal,classificacao,entra_no_horario,periodos_ativos,avaliacao_mode,avaliacao_disciplina_id,conta_para_media_med)
VALUES(batch_id(842),batch_id(1),batch_id(841),batch_id(821),batch_id(780),3,'core',true,ARRAY[1,2,3],'inherit_school',batch_id(320),true);
INSERT INTO public.avaliacoes(id,escola_id,turma_disciplina_id,periodo_letivo_id,ano_letivo,trimestre,nome,tipo,peso,nota_max)
VALUES(batch_id(843),batch_id(1),batch_id(842),batch_id(710),2026,1,'MAC','MAC',1,20);
INSERT INTO public.notas VALUES(batch_id(844),batch_id(1),batch_id(843),16);
INSERT INTO public.aulas VALUES(batch_id(845),batch_id(1),batch_id(842),DATE '2026-10-12','finalizada');
INSERT INTO public.frequencias VALUES(batch_id(846),batch_id(1),batch_id(706),DATE '2026-10-12',batch_id(845),'presente','legacy');
BEGIN;
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',batch_id(55),'escola_id',batch_id(1))::text,true);
SET LOCAL ROLE authenticated;
DO $test$
DECLARE legacy jsonb; again jsonb; preset jsonb; version integer; published record;
BEGIN
 legacy:=public.curriculo_ensure_editable_class(batch_id(1),batch_id(801),batch_id(811),batch_id(31));
 IF legacy->>'source'<>'legacy' OR legacy->>'createdDraft'<>'true' THEN RAISE EXCEPTION 'LEGACY_NOT_PREPARED: %',legacy; END IF;
 again:=public.curriculo_ensure_editable_class(batch_id(1),batch_id(801),batch_id(811),batch_id(31));
 IF again->>'createdDraft'<>'false' OR again->>'draftCurriculoId'<>legacy->>'draftCurriculoId' THEN RAISE EXCEPTION 'DRAFT_NOT_REUSED'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.curso_matriz m JOIN public.curso_matriz old ON old.id=batch_id(821)
   WHERE m.curso_curriculo_id=(legacy->>'draftCurriculoId')::uuid AND old.curso_curriculo_id IS NULL
   AND (to_jsonb(m)-ARRAY['id','curso_curriculo_id','created_at'])=(to_jsonb(old)-ARRAY['id','curso_curriculo_id','created_at']))
 THEN RAISE EXCEPTION 'LEGACY_MATRIX_CHANGED'; END IF;
 preset:=public.curriculo_ensure_editable_class(batch_id(1),batch_id(802),batch_id(812),batch_id(31));
 IF preset->>'source'<>'preset' OR (SELECT count(*) FROM public.curso_matriz WHERE curso_curriculo_id=(preset->>'draftCurriculoId')::uuid)<>2
 OR NOT EXISTS(SELECT 1 FROM public.curso_matriz m JOIN public.disciplinas_catalogo d ON d.id=m.disciplina_id
   WHERE m.curso_curriculo_id=(preset->>'draftCurriculoId')::uuid AND d.nome='Matematica escolar' AND m.carga_horaria_semanal=5)
 THEN RAISE EXCEPTION 'PRESET_SCOPE_OR_OVERRIDE_INVALID: %',preset; END IF;
 BEGIN
   PERFORM public.curriculo_ensure_editable_class(batch_id(1),batch_id(803),batch_id(813),batch_id(31));
   RAISE EXCEPTION 'MODEL_GUESSED';
 EXCEPTION WHEN check_violation THEN IF SQLERRM<>'CURRICULO_MODELO_NECESSARIO' THEN RAISE; END IF; END;
 IF EXISTS(SELECT 1 FROM public.curso_curriculos WHERE classe_id=batch_id(813)) THEN RAISE EXCEPTION 'EMPTY_DRAFT_LEFT'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.turma_disciplinas WHERE id=batch_id(842) AND curso_matriz_id=batch_id(821) AND professor_id=batch_id(780))
 THEN RAISE EXCEPTION 'LEGACY_ASSIGNMENT_CHANGED_DURING_PREPARE'; END IF;
 -- Publish using the real existing writer, not a second synchronization path.
 SELECT c.version INTO version FROM public.curso_curriculos c WHERE c.id=(legacy->>'draftCurriculoId')::uuid;
 SELECT * INTO published FROM public.curriculo_publish_atomic_v2(batch_id(1),batch_id(801),batch_id(31),version,false,batch_id(811));
 IF published.ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'LEGACY_PUBLICATION_REJECTED: %',published.message; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.turma_disciplinas td JOIN public.curso_matriz m ON m.id=td.curso_matriz_id
   WHERE td.id=batch_id(842) AND td.professor_id=batch_id(780) AND m.curso_curriculo_id=(legacy->>'draftCurriculoId')::uuid)
 OR NOT EXISTS(SELECT 1 FROM public.notas WHERE id=batch_id(844) AND valor=16 AND avaliacao_id=batch_id(843))
 OR NOT EXISTS(SELECT 1 FROM public.frequencias WHERE id=batch_id(846) AND aula_id=batch_id(845) AND status='presente')
 THEN RAISE EXCEPTION 'LEGACY_EVIDENCE_LOST'; END IF;
END $test$;
RESET ROLE;
ROLLBACK;
BEGIN;
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',batch_id(54),'escola_id',batch_id(1))::text,true);
SET LOCAL ROLE authenticated;
DO $test$
DECLARE legacy jsonb; again jsonb; preset jsonb; version integer; published record;
BEGIN
 legacy:=public.curriculo_ensure_editable_class(batch_id(1),batch_id(801),batch_id(811),batch_id(31));
 IF legacy->>'source'<>'legacy' OR legacy->>'createdDraft'<>'true' THEN RAISE EXCEPTION 'LEGACY_NOT_PREPARED: %',legacy; END IF;
 again:=public.curriculo_ensure_editable_class(batch_id(1),batch_id(801),batch_id(811),batch_id(31));
 IF again->>'createdDraft'<>'false' OR again->>'draftCurriculoId'<>legacy->>'draftCurriculoId' THEN RAISE EXCEPTION 'DRAFT_NOT_REUSED'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.curso_matriz m JOIN public.curso_matriz old ON old.id=batch_id(821)
   WHERE m.curso_curriculo_id=(legacy->>'draftCurriculoId')::uuid AND old.curso_curriculo_id IS NULL
   AND (to_jsonb(m)-ARRAY['id','curso_curriculo_id','created_at'])=(to_jsonb(old)-ARRAY['id','curso_curriculo_id','created_at']))
 THEN RAISE EXCEPTION 'LEGACY_MATRIX_CHANGED'; END IF;
 preset:=public.curriculo_ensure_editable_class(batch_id(1),batch_id(802),batch_id(812),batch_id(31));
 IF preset->>'source'<>'preset' OR (SELECT count(*) FROM public.curso_matriz WHERE curso_curriculo_id=(preset->>'draftCurriculoId')::uuid)<>2
 OR NOT EXISTS(SELECT 1 FROM public.curso_matriz m JOIN public.disciplinas_catalogo d ON d.id=m.disciplina_id
   WHERE m.curso_curriculo_id=(preset->>'draftCurriculoId')::uuid AND d.nome='Matematica escolar' AND m.carga_horaria_semanal=5)
 THEN RAISE EXCEPTION 'PRESET_SCOPE_OR_OVERRIDE_INVALID: %',preset; END IF;
 BEGIN
   PERFORM public.curriculo_ensure_editable_class(batch_id(1),batch_id(803),batch_id(813),batch_id(31));
   RAISE EXCEPTION 'MODEL_GUESSED';
 EXCEPTION WHEN check_violation THEN IF SQLERRM<>'CURRICULO_MODELO_NECESSARIO' THEN RAISE; END IF; END;
 IF EXISTS(SELECT 1 FROM public.curso_curriculos WHERE classe_id=batch_id(813)) THEN RAISE EXCEPTION 'EMPTY_DRAFT_LEFT'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.turma_disciplinas WHERE id=batch_id(842) AND curso_matriz_id=batch_id(821) AND professor_id=batch_id(780))
 THEN RAISE EXCEPTION 'LEGACY_ASSIGNMENT_CHANGED_DURING_PREPARE'; END IF;
 -- Publish using the real existing writer, not a second synchronization path.
 SELECT c.version INTO version FROM public.curso_curriculos c WHERE c.id=(legacy->>'draftCurriculoId')::uuid;
 SELECT * INTO published FROM public.curriculo_publish_atomic_v2(batch_id(1),batch_id(801),batch_id(31),version,false,batch_id(811));
 IF published.ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'LEGACY_PUBLICATION_REJECTED: %',published.message; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.turma_disciplinas td JOIN public.curso_matriz m ON m.id=td.curso_matriz_id
   WHERE td.id=batch_id(842) AND td.professor_id=batch_id(780) AND m.curso_curriculo_id=(legacy->>'draftCurriculoId')::uuid)
 OR NOT EXISTS(SELECT 1 FROM public.notas WHERE id=batch_id(844) AND valor=16 AND avaliacao_id=batch_id(843))
 OR NOT EXISTS(SELECT 1 FROM public.frequencias WHERE id=batch_id(846) AND aula_id=batch_id(845) AND status='presente')
 THEN RAISE EXCEPTION 'LEGACY_EVIDENCE_LOST'; END IF;
END $test$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS: single RLS-bound preparation, legacy copy and publication, school overrides, model-required without writes';

BEGIN;
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',batch_id(55),'escola_id',batch_id(1))::text,true);
SET LOCAL ROLE authenticated;
DO $test$
DECLARE a jsonb; b jsonb; preview jsonb; done jsonb; scopes jsonb; subj jsonb:='[{"nome":"Nova disciplina","carga":3,"classificacao":"core"}]';
BEGIN
 BEGIN
   PERFORM public.curriculo_ensure_editable_class(batch_id(1),batch_id(803),batch_id(813),batch_id(31),'unknown');
   RAISE EXCEPTION 'INVALID_MODEL_ACCEPTED';
 EXCEPTION WHEN check_violation THEN IF SQLERRM<>'CURRICULO_MODELO_INVALIDO' THEN RAISE; END IF; END;
 a:=public.curriculo_ensure_editable_class(batch_id(1),batch_id(803),batch_id(813),batch_id(31),'esg_puniv_cej');
 b:=public.curriculo_ensure_editable_class(batch_id(1),batch_id(802),batch_id(812),batch_id(31));
 IF a->>'source'<>'preset' OR b->>'source'<>'preset' THEN RAISE EXCEPTION 'MODEL_NOT_PREPARED'; END IF;
 scopes:=jsonb_build_array(jsonb_build_object('cursoId',batch_id(803),'classeId',batch_id(813),'draftOnly',true),
 jsonb_build_object('cursoId',batch_id(802),'classeId',batch_id(812),'draftOnly',true));
 preview:=public.curriculo_self_service_batch_v1(batch_id(1),batch_id(31),scopes,NULL,subj,NULL,true);
 IF EXISTS(SELECT 1 FROM public.disciplinas_catalogo WHERE nome='Nova disciplina' AND escola_id=batch_id(1)) THEN RAISE EXCEPTION 'PREVIEW_MUTATED'; END IF;
 BEGIN
  PERFORM public.curriculo_self_service_batch_v1(batch_id(1),batch_id(31),scopes,NULL,subj,'stale',true);
  RAISE EXCEPTION 'STALE_ACCEPTED';
 EXCEPTION WHEN serialization_failure THEN NULL; END;
 done:=public.curriculo_self_service_batch_v1(batch_id(1),batch_id(31),scopes,NULL,subj,preview->>'revision',true);
 IF done->>'draftOnly'<>'true' OR jsonb_array_length(done->'published')<>0 OR (done->>'classes')::int<>2
 OR (SELECT count(*) FROM public.curso_curriculos WHERE id IN((a->>'draftCurriculoId')::uuid,(b->>'draftCurriculoId')::uuid) AND status='draft')<>2
 OR (SELECT count(*) FROM public.curso_matriz m JOIN public.disciplinas_catalogo d ON d.id=m.disciplina_id WHERE m.curso_curriculo_id IN((a->>'draftCurriculoId')::uuid,(b->>'draftCurriculoId')::uuid) AND d.nome='Nova disciplina')<>2
 THEN RAISE EXCEPTION 'BATCH_DRAFT_NOT_ATOMIC: %',done; END IF;
 IF EXISTS(SELECT 1 FROM public.turma_disciplinas WHERE curso_matriz_id IN(SELECT id FROM public.curso_matriz WHERE curso_curriculo_id IN((a->>'draftCurriculoId')::uuid,(b->>'draftCurriculoId')::uuid))) THEN RAISE EXCEPTION 'DRAFT_SYNCED'; END IF;
 IF EXISTS(SELECT 1 FROM public.cursos WHERE id=batch_id(803) AND curriculum_key IS NOT NULL) THEN RAISE EXCEPTION 'COURSE_MODEL_MUTATED'; END IF;
END $test$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS: explicit class model and atomic batch draft save without publication';

-- One batch prepares two known sources, reports ambiguous model, and skips
-- previously published scopes. No new Auth, publication or grade writes.
INSERT INTO public.turmas(id,escola_id,curso_id,classe_id,ano_letivo_id,ano_letivo,session_id)
VALUES(batch_id(850),batch_id(1),batch_id(802),batch_id(812),batch_id(31),2026,batch_id(31)),
(batch_id(851),batch_id(1),batch_id(803),batch_id(813),batch_id(31),2026,batch_id(31));
BEGIN;
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',batch_id(55),'escola_id',batch_id(1))::text,true);
SET LOCAL ROLE authenticated;
DO $batch$
DECLARE scopes jsonb:=jsonb_build_array(
 jsonb_build_object('cursoId',batch_id(801),'classeId',batch_id(811)),
 jsonb_build_object('cursoId',batch_id(802),'classeId',batch_id(812)),
 jsonb_build_object('cursoId',batch_id(803),'classeId',batch_id(813)));
 result jsonb; first_id uuid; ver integer; pub record;
BEGIN
 result:=public.curriculo_prepare_missing_batch_v1(batch_id(1),batch_id(31),scopes);
 IF (SELECT count(*) FROM jsonb_array_elements(result->'items') x WHERE x->>'status'='prepared')<>2
 OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(result->'items') x WHERE x->>'status'='review' AND x->>'code'='CURRICULO_MODELO_NECESSARIO')
 OR EXISTS(SELECT 1 FROM public.curso_curriculos WHERE classe_id IN(batch_id(811),batch_id(812),batch_id(813)) AND status='published')
 THEN RAISE EXCEPTION 'BATCH_PREPARE_INVALID %',result; END IF;
 SELECT (x->>'draftCurriculoId')::uuid,(x->>'version')::int INTO first_id,ver FROM jsonb_array_elements(result->'items') x WHERE x->>'classeId'=batch_id(811)::text;
 result:=public.curriculo_prepare_missing_batch_v1(batch_id(1),batch_id(31),scopes);
 IF (SELECT count(*) FROM jsonb_array_elements(result->'items') x WHERE x->>'status'='existing')<>2
 OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(result->'items') x WHERE x->>'draftCurriculoId'=first_id::text)
 THEN RAISE EXCEPTION 'BATCH_RETRY_CREATED_DRAFT %',result; END IF;
 SELECT * INTO pub FROM public.curriculo_publish_atomic_v2(batch_id(1),batch_id(801),batch_id(31),ver,false,batch_id(811));
 IF pub.ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'PUBLICATION_FAILED %',pub.message; END IF;
 result:=public.curriculo_prepare_missing_batch_v1(batch_id(1),batch_id(31),scopes);
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(result->'items') x WHERE x->>'classeId'=batch_id(811)::text AND x->>'status'='published')
 OR EXISTS(SELECT 1 FROM public.curso_curriculos WHERE classe_id=batch_id(811) AND status='draft')
 THEN RAISE EXCEPTION 'PUBLISHED_SCOPE_REOPENED'; END IF;
 BEGIN PERFORM public.curriculo_prepare_missing_batch_v1(batch_id(2),batch_id(31),scopes); RAISE EXCEPTION 'CROSS_TENANT_ACCEPTED'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.curriculo_prepare_missing_batch_v1(batch_id(1),batch_id(31),scopes||scopes); RAISE EXCEPTION 'DUPLICATE_SCOPE_ACCEPTED'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END $batch$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS: batch preparation, review exceptions, idempotent retry, publication and tenant protection';
