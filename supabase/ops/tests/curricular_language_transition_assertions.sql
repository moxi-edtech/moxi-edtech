\set ON_ERROR_STOP on
-- Disposable PG17. Exercise the actual candidate, actual cohort resolver,
-- snapshot guard, contract resolver, and canonical timetable publication.
-- Identity/authority and the technical subject-type classifier are fixtures.
BEGIN;
-- Enable the candidate only for this test transaction; production candidate
-- intentionally does not grant this entrypoint to application roles.
GRANT EXECUTE ON FUNCTION public.curriculo_language_transition_v1(uuid,uuid,uuid,uuid,uuid,jsonb,boolean) TO authenticated;
-- Explicit catalogue reference to the school default vs named English
-- inheriting that same model: reproduce the real Escola KLASSE divergence.
INSERT INTO public.modelos_avaliacao(id,escola_id,tipo,is_default,curso_id,updated_at,componentes,nome,regras,formula)
VALUES(batch_id(925),batch_id(1),'trimestral',true,NULL,now(),'{"componentes":[{"code":"MAC","peso":30},{"code":"NPP","peso":30},{"code":"PT","peso":40}]}','Padrão da Escola','{}','{"tipo":"trimestral"}'),
(batch_id(926),batch_id(1),'trimestral',false,NULL,now(),'{"componentes":[{"code":"MAC","peso":100}]}','Outro modelo','{}','{"tipo":"trimestral"}');
UPDATE public.disciplinas_catalogo SET aplica_modelo_avaliacao_id=batch_id(925) WHERE id=batch_id(320);
INSERT INTO public.disciplinas_catalogo(id,escola_id,nome,aplica_modelo_avaliacao_id)
VALUES(batch_id(927),batch_id(1),'Língua Inglesa',NULL);
INSERT INTO public.classes(id,escola_id,curso_id,nome,ano_letivo_id,numero)
VALUES(batch_id(910),batch_id(1),batch_id(301),'10ª Línguas teste',batch_id(31),10);
INSERT INTO public.curso_curriculos(id,escola_id,curso_id,classe_id,ano_letivo_id,version,status)
VALUES(batch_id(911),batch_id(1),batch_id(301),batch_id(910),batch_id(31),1,'published');
INSERT INTO public.curso_matriz(id,escola_id,curso_id,classe_id,disciplina_id,curso_curriculo_id,carga_horaria,carga_horaria_semanal,
 obrigatoria,ordem,ativo,classificacao,periodos_ativos,entra_no_horario,avaliacao_mode,status_completude,status_horario,status_avaliacao,conta_para_media_med)
VALUES(batch_id(912),batch_id(1),batch_id(301),batch_id(910),batch_id(320),batch_id(911),3,3,true,1,true,'core',ARRAY[1,2,3],true,'inherit_school','completo','completo','completo',true);
INSERT INTO public.turmas(id,escola_id,curso_id,classe_id,ano_letivo_id,ano_letivo,session_id,turno,opcoes_curriculares_turma)
VALUES(batch_id(913),batch_id(1),batch_id(301),batch_id(910),batch_id(31),2026,batch_id(31),'M','{}'),
(batch_id(914),batch_id(1),batch_id(301),batch_id(910),batch_id(31),2026,batch_id(31),'M','{}');
INSERT INTO public.matriculas VALUES(batch_id(915),batch_id(1),batch_id(913)),(batch_id(916),batch_id(1),batch_id(914));
INSERT INTO public.turma_disciplinas(id,escola_id,turma_id,curso_matriz_id,professor_id,carga_horaria_semanal,classificacao,
 entra_no_horario,periodos_ativos,avaliacao_mode,avaliacao_disciplina_id,conta_para_media_med)
VALUES(batch_id(917),batch_id(1),batch_id(913),batch_id(912),NULL,3,'core',true,ARRAY[1,2,3],'inherit_school',batch_id(320),true),
(batch_id(918),batch_id(1),batch_id(914),batch_id(912),NULL,3,'core',true,ARRAY[1,2,3],'inherit_school',batch_id(320),true);
INSERT INTO public.avaliacoes(id,escola_id,turma_disciplina_id,periodo_letivo_id,ano_letivo,trimestre,nome,tipo,peso,nota_max)
VALUES(batch_id(919),batch_id(1),batch_id(917),batch_id(710),2026,1,'MAC','MAC',1,20),
(batch_id(920),batch_id(1),batch_id(918),batch_id(710),2026,1,'MAC','MAC',1,20);
INSERT INTO public.horario_slots VALUES(batch_id(921),batch_id(1),'matinal',1,'08:00','08:45',false),
(batch_id(922),batch_id(1),'matinal',1,'09:00','09:45',false);
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',batch_id(51),'escola_id',batch_id(1))::text,true);
-- Construct the starting official versions through the actual writers.
DO $initial$
DECLARE v uuid;
BEGIN
 v:=public.ensure_horario_versao(batch_id(1),batch_id(913),NULL,'draft');
 PERFORM public.upsert_quadro_horarios_versao_atomic(batch_id(1),batch_id(913),v,
 jsonb_build_array(jsonb_build_object('slot_id',batch_id(921),'disciplina_id',batch_id(320),'sala_id',NULL,'professor_id',NULL)),true);
 v:=public.ensure_horario_versao(batch_id(1),batch_id(914),NULL,'draft');
 PERFORM public.upsert_quadro_horarios_versao_atomic(batch_id(1),batch_id(914),v,
 jsonb_build_array(jsonb_build_object('slot_id',batch_id(922),'disciplina_id',batch_id(320),'sala_id',NULL,'professor_id',NULL)),true);
 v:=public.ensure_horario_versao(batch_id(1),batch_id(913),NULL,'draft');
 PERFORM public.upsert_quadro_horarios_versao_atomic(batch_id(1),batch_id(913),v,
 jsonb_build_array(jsonb_build_object('slot_id',batch_id(922),'disciplina_id',batch_id(320),'sala_id',NULL,'professor_id',NULL)),false);
END $initial$;
CREATE TEMP TABLE language_before_offers AS SELECT * FROM public.turma_disciplinas WHERE id IN(batch_id(917),batch_id(918));
CREATE TEMP TABLE language_before_assessments AS SELECT * FROM public.avaliacoes WHERE id IN(batch_id(919),batch_id(920));
CREATE TEMP TABLE language_before_versions AS SELECT * FROM public.horario_versoes WHERE turma_id IN(batch_id(913),batch_id(914));
CREATE TEMP TABLE language_before_slots AS SELECT q.* FROM public.quadro_horarios q JOIN language_before_versions v ON v.id=q.versao_id;
-- The proof must reject nonempty academic evidence before mutation.
INSERT INTO public.notas VALUES(batch_id(923),batch_id(1),batch_id(919),16);
SET LOCAL ROLE authenticated;
DO $negative$
DECLARE choices jsonb:=jsonb_build_object(batch_id(913)::text,'en',batch_id(914)::text,'fr');
BEGIN
 BEGIN
  PERFORM public.curriculo_language_transition_v1(batch_id(1),batch_id(301),batch_id(910),batch_id(31),batch_id(911),choices,true);
  RAISE EXCEPTION 'LANGUAGE_EVIDENCE_ACCEPTED';
 EXCEPTION WHEN check_violation THEN IF SQLERRM<>'LANGUAGE_ACADEMIC_EVIDENCE_REVIEW_REQUIRED' THEN RAISE; END IF; END;
 IF EXISTS(SELECT 1 FROM public.curso_curriculos WHERE classe_id=batch_id(910) AND status='draft') THEN RAISE EXCEPTION 'LANGUAGE_FAILED_DRAFT_RETAINED'; END IF;
 BEGIN
  PERFORM public.curriculo_language_transition_v1(batch_id(2),batch_id(301),batch_id(910),batch_id(31),batch_id(911),choices,true);
  RAISE EXCEPTION 'LANGUAGE_CROSS_TENANT_ACCEPTED';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.curriculo_language_transition_v1(batch_id(1),batch_id(301),batch_id(910),batch_id(31),batch_id(911),jsonb_build_object(batch_id(913)::text,'en'),true);
  RAISE EXCEPTION 'LANGUAGE_PARTIAL_CLASS_ACCEPTED';
 EXCEPTION WHEN check_violation THEN IF SQLERRM<>'LANGUAGE_TRANSITION_ALL_TURMAS_REQUIRED' THEN RAISE; END IF; END;
 PERFORM set_config('fixture.session_revoked','true',true);
 BEGIN
  PERFORM public.curriculo_language_transition_v1(batch_id(1),batch_id(301),batch_id(910),batch_id(31),batch_id(911),choices,true);
  RAISE EXCEPTION 'LANGUAGE_REVOKED_SESSION_ACCEPTED';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('fixture.session_revoked','false',true);
 PERFORM set_config('fixture.deny_polo','true',true);
 BEGIN
  PERFORM public.curriculo_language_transition_v1(batch_id(1),batch_id(301),batch_id(910),batch_id(31),batch_id(911),choices,true);
  RAISE EXCEPTION 'LANGUAGE_POLE_SCOPE_ACCEPTED';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('fixture.deny_polo','false',true);
END $negative$;
RESET ROLE;
DELETE FROM public.notas WHERE id=batch_id(923);
UPDATE public.disciplinas_catalogo SET aplica_modelo_avaliacao_id=batch_id(926) WHERE id=batch_id(927);
SET LOCAL ROLE authenticated;
DO $legacy_mismatch$
BEGIN
 BEGIN
  PERFORM public.curriculo_language_transition_v1(batch_id(1),batch_id(301),batch_id(910),batch_id(31),batch_id(911),
    jsonb_build_object(batch_id(913)::text,'en',batch_id(914)::text,'fr'),true);
  RAISE EXCEPTION 'LANGUAGE_NON_DEFAULT_MODEL_ACCEPTED';
 EXCEPTION WHEN check_violation THEN IF SQLERRM<>'LANGUAGE_CATALOGUE_CONTRACT_MISMATCH' THEN RAISE; END IF; END;
END $legacy_mismatch$;
RESET ROLE;
UPDATE public.disciplinas_catalogo SET aplica_modelo_avaliacao_id=NULL WHERE id=batch_id(927);
SET LOCAL ROLE authenticated;
DO $late_rollback$
DECLARE choices jsonb:=jsonb_build_object(batch_id(913)::text,'en',batch_id(914)::text,'fr');
BEGIN
 PERFORM set_config('fixture.language_schedule_fail','true',true);
 BEGIN
  PERFORM public.curriculo_language_transition_v1(batch_id(1),batch_id(301),batch_id(910),batch_id(31),batch_id(911),choices,true);
  RAISE EXCEPTION 'LANGUAGE_TIMETABLE_FAILURE_ACCEPTED';
 EXCEPTION WHEN check_violation THEN IF SQLERRM<>'FIXTURE_TIMETABLE_FAILURE' THEN RAISE; END IF; END;
 PERFORM set_config('fixture.language_schedule_fail','false',true);
END $late_rollback$;
RESET ROLE;
DO $rollback_assert$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.curso_curriculos WHERE id=batch_id(911) AND status='published')
 OR EXISTS(SELECT 1 FROM public.curso_curriculos WHERE classe_id=batch_id(910) AND status='draft')
 OR EXISTS(SELECT 1 FROM language_before_offers b WHERE NOT EXISTS(SELECT 1 FROM public.turma_disciplinas td WHERE td.id=b.id AND to_jsonb(td)=to_jsonb(b)))
 OR EXISTS(SELECT 1 FROM language_before_assessments b WHERE NOT EXISTS(SELECT 1 FROM public.avaliacoes a WHERE a.id=b.id AND to_jsonb(a)=to_jsonb(b)))
 OR EXISTS(SELECT 1 FROM language_before_versions b WHERE NOT EXISTS(SELECT 1 FROM public.horario_versoes v WHERE v.id=b.id AND to_jsonb(v)=to_jsonb(b)))
 OR EXISTS(SELECT 1 FROM language_before_slots b WHERE NOT EXISTS(SELECT 1 FROM public.quadro_horarios q WHERE q.id=b.id AND to_jsonb(q)=to_jsonb(b)))
 OR EXISTS(SELECT 1 FROM public.turmas WHERE id IN(batch_id(913),batch_id(914)) AND opcoes_curriculares_turma<>'{}')
 OR EXISTS(SELECT 1 FROM public.disciplinas_catalogo WHERE escola_id=batch_id(1) AND nome_norm='lingua francesa')
 OR NOT EXISTS(SELECT 1 FROM public.disciplinas_catalogo WHERE id=batch_id(927) AND aplica_modelo_avaliacao_id IS NULL)
 OR NOT EXISTS(SELECT 1 FROM public.disciplinas_catalogo WHERE id=batch_id(320) AND aplica_modelo_avaliacao_id=batch_id(925))
 THEN RAISE EXCEPTION 'LANGUAGE_LATE_FAILURE_NOT_ATOMIC'; END IF;
END $rollback_assert$;
SET LOCAL ROLE authenticated;
DO $success$
DECLARE r jsonb; choices jsonb:=jsonb_build_object(batch_id(913)::text,'en',batch_id(914)::text,'fr');
BEGIN
 r:=public.curriculo_language_transition_v1(batch_id(1),batch_id(301),batch_id(910),batch_id(31),batch_id(911),choices,true);
 IF r->>'ok'<>'true' OR (r->>'remapped_offers')::int<>2 OR (r->>'published_timetables')::int<>2 OR (r->>'updated_drafts')::int<>1
 THEN RAISE EXCEPTION 'LANGUAGE_TRANSITION_COUNTS: %',r; END IF;
 BEGIN
  PERFORM public.curriculo_language_transition_v1(batch_id(1),batch_id(301),batch_id(910),batch_id(31),batch_id(911),choices,true);
  RAISE EXCEPTION 'LANGUAGE_STALE_ACCEPTED';
 EXCEPTION WHEN SQLSTATE 'PT409' THEN
  IF SQLERRM<>'LANGUAGE_TRANSITION_SOURCE_CHANGED' THEN RAISE; END IF;
 END;
END $success$;
RESET ROLE;
DO $verify$
DECLARE en uuid; fr uuid; published uuid;
BEGIN
 SELECT id INTO STRICT en FROM public.disciplinas_catalogo WHERE escola_id=batch_id(1) AND nome_norm='lingua inglesa';
 SELECT id INTO STRICT fr FROM public.disciplinas_catalogo WHERE escola_id=batch_id(1) AND nome_norm='lingua francesa';
 SELECT id INTO STRICT published FROM public.curso_curriculos WHERE escola_id=batch_id(1) AND classe_id=batch_id(910) AND status='published';
 IF en IS DISTINCT FROM batch_id(927)
 OR NOT EXISTS(SELECT 1 FROM public.disciplinas_catalogo WHERE id=en AND aplica_modelo_avaliacao_id IS NULL)
 OR NOT EXISTS(SELECT 1 FROM public.disciplinas_catalogo WHERE id=batch_id(320) AND aplica_modelo_avaliacao_id=batch_id(925))
 OR (SELECT count(*) FROM public.curso_matriz WHERE curso_curriculo_id=published AND grupo_opcao_turma='lingua_estrangeira')<>2
 OR (SELECT count(*) FROM public.turma_disciplinas WHERE turma_id IN(batch_id(913),batch_id(914)))<>2
 OR NOT EXISTS(SELECT 1 FROM public.turma_disciplinas td JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id WHERE td.id=batch_id(917) AND cm.disciplina_id=en AND cm.curso_curriculo_id=published)
 OR NOT EXISTS(SELECT 1 FROM public.turma_disciplinas td JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id WHERE td.id=batch_id(918) AND cm.disciplina_id=fr AND cm.curso_curriculo_id=published)
 OR EXISTS(SELECT 1 FROM language_before_offers b WHERE NOT EXISTS(SELECT 1 FROM public.turma_disciplinas td WHERE td.id=b.id AND (to_jsonb(td)-ARRAY['curso_matriz_id','avaliacao_disciplina_id'])=(to_jsonb(b)-ARRAY['curso_matriz_id','avaliacao_disciplina_id'])))
 OR EXISTS(SELECT 1 FROM language_before_assessments b WHERE NOT EXISTS(SELECT 1 FROM public.avaliacoes a WHERE a.id=b.id AND to_jsonb(a)=to_jsonb(b)))
 OR EXISTS(SELECT 1 FROM language_before_slots b JOIN language_before_versions v ON v.id=b.versao_id AND v.status='publicada' WHERE NOT EXISTS(SELECT 1 FROM public.quadro_horarios q JOIN public.horario_versoes nv ON nv.id=q.versao_id AND nv.status='arquivada' WHERE q.id=b.id AND to_jsonb(q)=to_jsonb(b)))
 OR NOT EXISTS(SELECT 1 FROM public.quadro_horarios q JOIN public.horario_versoes v ON v.id=q.versao_id AND v.status='publicada' WHERE q.turma_id=batch_id(913) AND q.disciplina_id=en AND q.slot_id=batch_id(921))
 OR NOT EXISTS(SELECT 1 FROM public.quadro_horarios q JOIN public.horario_versoes v ON v.id=q.versao_id AND v.status='publicada' WHERE q.turma_id=batch_id(914) AND q.disciplina_id=fr AND q.slot_id=batch_id(922))
 OR NOT EXISTS(SELECT 1 FROM public.audit_logs WHERE action='LANGUAGE_CURRICULUM_TRANSITION' AND after->>'provisional'='true')
 THEN RAISE EXCEPTION 'LANGUAGE_TRANSITION_LOST_IDENTITY_OR_HISTORY'; END IF;
END $verify$;
ROLLBACK;
DO $acl$
BEGIN
 IF has_function_privilege('authenticated','public.curriculo_language_transition_v1(uuid,uuid,uuid,uuid,uuid,jsonb,boolean)','EXECUTE')
 OR has_function_privilege('anon','public.curriculo_language_transition_v1(uuid,uuid,uuid,uuid,uuid,jsonb,boolean)','EXECUTE')
 OR has_function_privilege('service_role','public.curriculo_language_transition_v1(uuid,uuid,uuid,uuid,uuid,jsonb,boolean)','EXECUTE')
 OR has_function_privilege('authenticated','internal.language_transition_assert_pair_v1(uuid,uuid,uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'LANGUAGE_TRANSITION_EXPOSED_PREMATURELY'; END IF;
END $acl$;
SELECT 'PASS: atomic class language transition, stable contracts, independent choices, canonical timetable history and rollback';
