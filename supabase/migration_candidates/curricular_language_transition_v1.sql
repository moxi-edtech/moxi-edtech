-- REVIEW CANDIDATE ONLY. Initial generic foreign-language reconciliation per class.
-- Install after the dedicated curriculum writer + atomic edit candidates.
-- No production data mutation on installation. No replay or disabled trigger.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$
DECLARE r record;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='klasse_curriculum_writer'
   AND NOT rolcanlogin AND NOT rolbypassrls AND NOT rolsuper AND NOT rolcreaterole)
 OR pg_has_role('authenticated','klasse_curriculum_writer','MEMBER')
 OR pg_has_role('anon','klasse_curriculum_writer','MEMBER')
 OR pg_has_role('service_role','klasse_curriculum_writer','MEMBER')
 THEN RAISE EXCEPTION 'LANGUAGE_WRITER_BOUNDARY_REQUIRED'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('public.curriculo_publish_atomic_v2(uuid,uuid,uuid,integer,boolean,uuid)')
  AND proowner='klasse_curriculum_writer'::regrole AND prosecdef)
 OR NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('public.curriculo_ensure_editable_class(uuid,uuid,uuid,uuid)')
  AND proowner='klasse_curriculum_writer'::regrole AND prosecdef)
 OR NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('public.curriculo_atomic_edit_v1(uuid,uuid,uuid,uuid,uuid,uuid,integer,integer[],boolean,boolean,text,text,jsonb)')
  AND proowner='klasse_curriculum_writer'::regrole AND prosecdef)
 THEN RAISE EXCEPTION 'LANGUAGE_WRITER_DEPENDENCY_REQUIRED'; END IF;
 FOR r IN SELECT * FROM (VALUES
 ('internal.raa_offering_snapshot_guard_v1()','cbbc5f406a39945afd1578321d4a1651'),
 ('internal.raa_offering_model_contract_v1(uuid,uuid)','5a3bb8b42d300bc9fda2e3b8600271e9'),
 ('public.curriculo_set_turma_cohort_choice(uuid,uuid,uuid,jsonb)','bc0600268d1239be1e0b6d768e36f7a4'),
 ('public.ensure_horario_versao(uuid,uuid,uuid,text)','3c99fc63d2d06384098280eb82ab2407'),
 ('public.upsert_quadro_horarios_versao_atomic(uuid,uuid,uuid,jsonb,boolean)','d301b15f293f9e45e9a1ffbd4a82d5d1'),
 ('public.publish_horario_versao(uuid,uuid,uuid)','31e388f4641384f1a0c61a83417a1bca'),
 ('public.horario_guard_row_lock(uuid)','fb14eccee36899b828dcc59c25eefb90'),
 ('public.horario_assert_writer(uuid)','ec15a862ebb465aae4f42bcfc8bfac1c'),
 ('public.trg_validate_quadro_published_conflicts()','371bc80177c9771516b3272fd7375058'),
 ('internal.guard_teacher_timetable_publication()','5147f0cde254b1c0547ad9fabe4465f6'),
 ('public.trg_horario_publication_guard()','3733807964e49dd845aec0c80c92ef36'),
 ('public.create_audit_event(uuid,text,text,text,jsonb,jsonb,text,jsonb)','8b57ce760b55f805b6323f904e2dbeac')
 ) AS x(signature,body_hash)
 LOOP
  IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure(r.signature) AND md5(btrim(prosrc))=r.body_hash)
  THEN RAISE EXCEPTION 'LANGUAGE_WRITER_DEFINITION_DRIFT: %',r.signature; END IF;
 END LOOP;
 IF NOT EXISTS(SELECT 1 FROM pg_class WHERE oid='public.configuracoes_escola'::regclass AND relrowsecurity)
 THEN RAISE EXCEPTION 'LANGUAGE_CONFIG_REQUIRES_RLS'; END IF;
END $preflight$;

-- The unchanged canonical RAA resolver reads the school configuration row.
-- It uses SELECT * into %ROWTYPE, so table-level SELECT is required; retain
-- a restrictive tenant/session/capability ceiling, with no write privileges.
GRANT SELECT ON public.configuracoes_escola TO klasse_curriculum_writer;
CREATE POLICY language_writer_config_scope ON public.configuracoes_escola AS RESTRICTIVE FOR SELECT TO klasse_curriculum_writer
 USING(escola_id=(SELECT public.current_tenant_escola_id()) AND (SELECT public.klasse_auth_session_live()) AND public.curriculo_self_service_allowed_v1(escola_id));
CREATE POLICY language_writer_config_read ON public.configuracoes_escola FOR SELECT TO klasse_curriculum_writer USING(true);
GRANT EXECUTE ON FUNCTION internal.raa_offering_model_contract_v1(uuid,uuid) TO klasse_curriculum_writer;
DO $config_acl$
BEGIN
 IF has_table_privilege('klasse_curriculum_writer','public.configuracoes_escola','INSERT,UPDATE,DELETE,TRUNCATE')
 OR has_any_column_privilege('klasse_curriculum_writer','public.configuracoes_escola','INSERT,UPDATE')
 THEN RAISE EXCEPTION 'LANGUAGE_CONFIG_WRITE_FORBIDDEN'; END IF;
END $config_acl$;

-- Pure comparison: only identity + mandatory group representation may differ.
-- All model, preset, load, periods and other operational attributes are kept.
CREATE FUNCTION internal.language_transition_matrix_equivalent_v1(p_old jsonb,p_new jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path='' AS $equiv$
 SELECT p_old IS NOT NULL AND p_new IS NOT NULL
 AND (p_old-ARRAY['id','curso_curriculo_id','created_at','ordem','disciplina_id','grupo_opcao_turma','classificacao','obrigatoria'])
  IS NOT DISTINCT FROM
     (p_new-ARRAY['id','curso_curriculo_id','created_at','ordem','disciplina_id','grupo_opcao_turma','classificacao','obrigatoria'])
 AND p_old->>'classificacao'='core' AND p_old->'obrigatoria'='true'::jsonb
 AND p_old->>'grupo_opcao_turma' IS NULL
 AND ((p_new->>'classificacao'='core' AND p_new->'obrigatoria'='true'::jsonb AND p_new->>'grupo_opcao_turma' IS NULL)
 OR (p_new->>'classificacao'='optativa' AND p_new->'obrigatoria'='false'::jsonb AND p_new->>'grupo_opcao_turma'='lingua_estrangeira'))
$equiv$;
REVOKE ALL ON FUNCTION internal.language_transition_matrix_equivalent_v1(jsonb,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION internal.language_transition_matrix_equivalent_v1(jsonb,jsonb) TO klasse_curriculum_writer;

-- Exact class coverage is checked against actual rows, not the subset visible
-- to the execution role's RLS. Existing note/attendance writers share-lock
-- matriculas; existing proof writers FK-lock the source matrix.
CREATE FUNCTION internal.language_transition_lock_scope_v1(p_school uuid,p_course uuid,p_class uuid,p_year uuid,p_expected uuid,p_choices jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $scope$
DECLARE n integer;
BEGIN
 IF public.safe_auth_uid() IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM true
 OR p_school IS NULL OR public.current_tenant_escola_id() IS DISTINCT FROM p_school
 OR public.curriculo_self_service_allowed_v1(p_school) IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'CURRICULO_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.curso_curriculos c JOIN public.anos_letivos y ON y.id=c.ano_letivo_id AND y.escola_id=c.escola_id AND y.ativo
  WHERE c.id=p_expected AND c.escola_id=p_school AND c.curso_id=p_course AND c.classe_id=p_class AND c.ano_letivo_id=p_year AND c.status='published')
 THEN RAISE EXCEPTION 'LANGUAGE_TRANSITION_SOURCE_CHANGED' USING ERRCODE='PT409'; END IF;
 IF EXISTS(SELECT 1 FROM public.turmas t WHERE t.escola_id=p_school AND t.curso_id=p_course AND t.classe_id=p_class AND t.ano_letivo_id=p_year
   AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
   AND NOT coalesce(cc_security.allowed_turma(p_school,t.id,t.ano_letivo),false))
 THEN RAISE EXCEPTION 'CURRICULO_FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.turmas t WHERE t.escola_id=p_school AND t.curso_id=p_course AND t.classe_id=p_class AND t.ano_letivo_id=p_year ORDER BY t.id FOR UPDATE NOWAIT;
 SELECT count(*) INTO n FROM public.turmas t WHERE t.escola_id=p_school AND t.curso_id=p_course AND t.classe_id=p_class AND t.ano_letivo_id=p_year
 AND t.status_validacao='ativo' AND t.status_fecho='ABERTO';
 IF n=0 OR n>100 OR n<>(SELECT count(*) FROM jsonb_object_keys(p_choices))
 OR EXISTS(SELECT 1 FROM public.turmas t WHERE t.escola_id=p_school AND t.curso_id=p_course AND t.classe_id=p_class AND t.ano_letivo_id=p_year
 AND t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND (NOT (p_choices ? t.id::text) OR t.session_id IS DISTINCT FROM p_year))
 THEN RAISE EXCEPTION 'LANGUAGE_TRANSITION_ALL_TURMAS_REQUIRED' USING ERRCODE='23514'; END IF;
 PERFORM 1 FROM public.curso_matriz cm WHERE cm.escola_id=p_school AND cm.curso_curriculo_id=p_expected ORDER BY cm.id FOR UPDATE NOWAIT;
 PERFORM 1 FROM public.matriculas m JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id
 WHERE t.escola_id=p_school AND t.curso_id=p_course AND t.classe_id=p_class AND t.ano_letivo_id=p_year
 AND t.status_validacao='ativo' AND t.status_fecho='ABERTO' ORDER BY m.id FOR UPDATE OF m NOWAIT;
 PERFORM 1 FROM public.turma_disciplinas td JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
 WHERE t.escola_id=p_school AND t.curso_id=p_course AND t.classe_id=p_class AND t.ano_letivo_id=p_year ORDER BY td.id FOR UPDATE OF td NOWAIT;
 RETURN n;
END $scope$;
REVOKE ALL ON FUNCTION internal.language_transition_lock_scope_v1(uuid,uuid,uuid,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION internal.language_transition_lock_scope_v1(uuid,uuid,uuid,uuid,uuid,jsonb) TO klasse_curriculum_writer;

-- aulas has no FK to turma_disciplinas in the effective schema. Take a
-- per-offering row lock, not a global table lock. Keep existing validation:
-- missing legacy references are not changed by this guard. No data writes.
CREATE FUNCTION internal.language_transition_lock_lesson_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $lesson$
BEGIN
 IF TG_OP='UPDATE' THEN
  PERFORM 1 FROM public.turma_disciplinas td
   WHERE (td.escola_id=OLD.escola_id AND td.id=OLD.turma_disciplina_id)
      OR (td.escola_id=NEW.escola_id AND td.id=NEW.turma_disciplina_id)
   ORDER BY td.id FOR KEY SHARE NOWAIT;
 ELSE
  PERFORM 1 FROM public.turma_disciplinas td WHERE td.escola_id=NEW.escola_id AND td.id=NEW.turma_disciplina_id FOR KEY SHARE NOWAIT;
 END IF;
 RETURN NEW;
END $lesson$;
REVOKE ALL ON FUNCTION internal.language_transition_lock_lesson_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER a_00_language_transition_lesson_lock BEFORE INSERT OR UPDATE ON public.aulas
 FOR EACH ROW EXECUTE FUNCTION internal.language_transition_lock_lesson_v1();

-- A nullable legacy catalogue override is equivalent to an explicit model
-- only when the canonical matrix resolver proves it is the same school
-- default. No catalogue DML, no approximate comparison of formula/weights.
CREATE FUNCTION internal.language_transition_catalogue_model_v1(p_school uuid,p_matrix uuid,p_subject uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $legacy$
DECLARE m public.curso_matriz%ROWTYPE; a public.disciplinas_catalogo%ROWTYPE;
 b public.disciplinas_catalogo%ROWTYPE; v_contract jsonb; v_model uuid;
BEGIN
 IF public.safe_auth_uid() IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM true
 OR p_school IS NULL OR public.current_tenant_escola_id() IS DISTINCT FROM p_school
 OR public.curriculo_self_service_allowed_v1(p_school) IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'CURRICULO_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT * INTO STRICT m FROM public.curso_matriz WHERE id=p_matrix AND escola_id=p_school AND ativo;
 SELECT * INTO STRICT a FROM public.disciplinas_catalogo WHERE id=m.disciplina_id AND escola_id=p_school FOR SHARE;
 SELECT * INTO STRICT b FROM public.disciplinas_catalogo WHERE id=p_subject AND escola_id=p_school FOR SHARE;
 IF m.avaliacao_mode IS DISTINCT FROM 'inherit_school' OR m.avaliacao_disciplina_id IS NOT NULL
 OR m.avaliacao_modelo_id IS NOT NULL OR m.modelo_excecao_id IS NOT NULL
 OR a.nome_norm NOT IN ('lingua estrangeira','lingua estrangeira ii')
 OR b.nome_norm NOT IN ('lingua inglesa','lingua francesa')
 OR (a.area,a.is_core,a.is_avaliavel,a.carga_horaria_semana,a.herda_de_disciplina_id)
 IS DISTINCT FROM (b.area,b.is_core,b.is_avaliavel,b.carga_horaria_semana,b.herda_de_disciplina_id)
 THEN RETURN false; END IF;
 v_contract:=internal.raa_offering_model_contract_v1(p_school,m.id);
 IF v_contract->>'tipo' IS DISTINCT FROM 'trimestral'
 OR v_contract->>'estado' NOT IN ('resolvido','configuracao_legada')
 THEN RETURN false; END IF;
 IF a.aplica_modelo_avaliacao_id IS NOT DISTINCT FROM b.aplica_modelo_avaliacao_id
 THEN
  RETURN a.aplica_modelo_avaliacao_id IS NULL OR a.aplica_modelo_avaliacao_id::text=v_contract->>'modelo_id';
 END IF;
 IF a.aplica_modelo_avaliacao_id IS NOT NULL AND b.aplica_modelo_avaliacao_id IS NOT NULL THEN RETURN false; END IF;
 v_model:=coalesce(a.aplica_modelo_avaliacao_id,b.aplica_modelo_avaliacao_id);
 IF v_contract->>'estado' IS DISTINCT FROM 'resolvido'
 OR v_contract->>'origem' IS DISTINCT FROM 'escola'
 OR v_contract->>'modelo_id' IS DISTINCT FROM v_model::text THEN RETURN false; END IF;
 PERFORM 1 FROM public.modelos_avaliacao ma WHERE ma.id=v_model AND ma.escola_id=p_school
  AND ma.curso_id IS NULL AND ma.tipo='trimestral' AND ma.is_default FOR SHARE;
 RETURN FOUND;
END $legacy$;
REVOKE ALL ON FUNCTION internal.language_transition_catalogue_model_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION internal.language_transition_catalogue_model_v1(uuid,uuid,uuid) TO klasse_curriculum_writer;

-- Private, fixed, read-only evidence gate. It deliberately sees evidence hidden
-- by end-user grade RLS; never returns individual records. Only the dedicated
-- writer can call it. No client JWT flag, no write privilege to evidence tables.
CREATE FUNCTION internal.language_transition_assert_pair_v1(p_school uuid,p_offer uuid,p_target uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $pair$
DECLARE o public.turma_disciplinas%ROWTYPE; om public.curso_matriz%ROWTYPE; nm public.curso_matriz%ROWTYPE;
 oc public.curso_curriculos%ROWTYPE; nc public.curso_curriculos%ROWTYPE; t public.turmas%ROWTYPE;
 od public.disciplinas_catalogo%ROWTYPE; nd public.disciplinas_catalogo%ROWTYPE; dual boolean;
BEGIN
 IF public.safe_auth_uid() IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM true
 OR p_school IS NULL OR public.current_tenant_escola_id() IS DISTINCT FROM p_school
 OR public.curriculo_self_service_allowed_v1(p_school) IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'CURRICULO_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT * INTO STRICT o FROM public.turma_disciplinas WHERE id=p_offer AND escola_id=p_school;
 SELECT * INTO STRICT om FROM public.curso_matriz WHERE id=o.curso_matriz_id AND escola_id=p_school;
 SELECT * INTO STRICT nm FROM public.curso_matriz WHERE id=p_target AND escola_id=p_school;
 SELECT * INTO STRICT oc FROM public.curso_curriculos WHERE id=om.curso_curriculo_id AND escola_id=p_school;
 SELECT * INTO STRICT nc FROM public.curso_curriculos WHERE id=nm.curso_curriculo_id AND escola_id=p_school;
 SELECT * INTO STRICT t FROM public.turmas WHERE id=o.turma_id AND escola_id=p_school;
 SELECT * INTO STRICT od FROM public.disciplinas_catalogo WHERE id=om.disciplina_id AND escola_id=p_school;
 SELECT * INTO STRICT nd FROM public.disciplinas_catalogo WHERE id=nm.disciplina_id AND escola_id=p_school;
 IF NOT coalesce(cc_security.allowed_turma(p_school,t.id,t.ano_letivo),false)
 THEN RAISE EXCEPTION 'CURRICULO_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF oc.status<>'published' OR nc.status<>'draft' OR oc.id=nc.id OR nc.version<=oc.version
 OR (oc.curso_id,oc.classe_id,oc.ano_letivo_id) IS DISTINCT FROM (nc.curso_id,nc.classe_id,nc.ano_letivo_id)
 OR (t.curso_id,t.classe_id,t.ano_letivo_id,t.session_id) IS DISTINCT FROM (oc.curso_id,oc.classe_id,oc.ano_letivo_id,oc.ano_letivo_id)
 OR t.status_validacao<>'ativo' OR t.status_fecho<>'ABERTO'
 OR NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=t.ano_letivo_id AND y.escola_id=p_school AND y.ativo)
 OR NOT om.ativo OR NOT nm.ativo OR om.avaliacao_mode<>'inherit_school'
 OR om.avaliacao_disciplina_id IS NOT NULL OR om.avaliacao_modelo_id IS NOT NULL OR om.modelo_excecao_id IS NOT NULL
 OR od.nome_norm NOT IN ('lingua estrangeira','lingua estrangeira ii')
 OR nd.nome_norm NOT IN ('lingua inglesa','lingua francesa')
 OR internal.language_transition_matrix_equivalent_v1(to_jsonb(om),to_jsonb(nm)) IS DISTINCT FROM true
 OR internal.language_transition_catalogue_model_v1(p_school,om.id,nm.disciplina_id) IS DISTINCT FROM true
 OR o.avaliacao_disciplina_id IS DISTINCT FROM om.disciplina_id
 THEN RAISE EXCEPTION 'LANGUAGE_CONTRACT_OR_IDENTITY_MISMATCH' USING ERRCODE='23514'; END IF;
 SELECT EXISTS(SELECT 1 FROM public.curso_matriz x JOIN public.disciplinas_catalogo d ON d.id=x.disciplina_id AND d.escola_id=x.escola_id
 WHERE x.escola_id=p_school AND x.curso_curriculo_id=oc.id AND x.ativo AND d.nome_norm='lingua estrangeira ii') INTO dual;
 IF (dual AND (nm.grupo_opcao_turma IS NOT NULL OR
      (od.nome_norm='lingua estrangeira' AND nd.nome_norm<>'lingua inglesa') OR
      (od.nome_norm='lingua estrangeira ii' AND nd.nome_norm<>'lingua francesa')))
 OR (NOT dual AND (od.nome_norm<>'lingua estrangeira' OR nm.grupo_opcao_turma IS DISTINCT FROM 'lingua_estrangeira'))
 THEN RAISE EXCEPTION 'LANGUAGE_COMPONENT_MISMATCH' USING ERRCODE='23514'; END IF;
 IF internal.raa_offering_model_contract_v1(p_school,om.id) IS DISTINCT FROM internal.raa_offering_model_contract_v1(p_school,nm.id)
 OR (o.modelo_avaliacao_id IS NOT NULL AND o.modelo_avaliacao_id::text IS DISTINCT FROM internal.raa_offering_model_contract_v1(p_school,om.id)->>'modelo_id')
 OR (o.avaliacao_modelo_snapshot IS NOT NULL AND
   (o.avaliacao_modelo_snapshot->>'tipo' IS DISTINCT FROM 'trimestral'
    OR o.avaliacao_modelo_snapshot IS DISTINCT FROM internal.raa_offering_model_contract_v1(p_school,om.id)))
 THEN RAISE EXCEPTION 'LANGUAGE_ASSESSMENT_CONTRACT_MISMATCH' USING ERRCODE='23514'; END IF;
 -- Assessments may exist, but lock their identities before checking evidence.
 PERFORM 1 FROM public.avaliacoes a WHERE a.escola_id=p_school AND a.turma_disciplina_id=o.id ORDER BY a.id FOR UPDATE NOWAIT;
 IF o.professor_id IS NOT NULL
 OR EXISTS(SELECT 1 FROM public.turma_disciplinas_professores x WHERE x.escola_id=p_school AND x.turma_id=t.id AND x.disciplina_id IN (om.disciplina_id,nm.disciplina_id))
 OR EXISTS(SELECT 1 FROM public.turma_disciplinas x JOIN public.curso_matriz m ON m.id=x.curso_matriz_id AND m.escola_id=x.escola_id
   WHERE x.escola_id=p_school AND x.turma_id=t.id AND x.id<>o.id AND m.disciplina_id IN (om.disciplina_id,nm.disciplina_id))
 OR EXISTS(SELECT 1 FROM public.notas n JOIN public.avaliacoes a ON a.id=n.avaliacao_id AND a.escola_id=n.escola_id WHERE a.escola_id=p_school AND a.turma_disciplina_id=o.id)
 OR EXISTS(SELECT 1 FROM public.aulas x WHERE x.escola_id=p_school AND x.turma_disciplina_id=o.id)
 OR EXISTS(SELECT 1 FROM public.frequencias x WHERE x.escola_id=p_school AND x.curso_oferta_id=o.id)
 OR EXISTS(SELECT 1 FROM public.frequencias x JOIN public.aulas a ON a.id=x.aula_id AND a.escola_id=x.escola_id WHERE x.escola_id=p_school AND a.turma_disciplina_id=o.id)
 OR EXISTS(SELECT 1 FROM public.planos_aula x WHERE x.escola_id=p_school AND x.turma_disciplina_id=o.id)
 OR EXISTS(SELECT 1 FROM public.provas_pedagogicas x WHERE x.escola_id=p_school AND x.curso_matriz_id=om.id)
 OR EXISTS(SELECT 1 FROM public.calendario_avaliacoes x WHERE x.escola_id=p_school AND x.turma_disciplina_id=o.id)
 OR EXISTS(SELECT 1 FROM public.exame_resultados x WHERE x.escola_id=p_school AND x.turma_disciplina_id=o.id)
 OR EXISTS(SELECT 1 FROM public.pauta_conclusoes x WHERE x.escola_id=p_school AND x.turma_disciplina_id=o.id)
 OR EXISTS(SELECT 1 FROM public.melhoria_nota_pedidos x WHERE x.escola_id=p_school AND x.turma_disciplina_id=o.id)
 OR EXISTS(SELECT 1 FROM public.reapreciacao_pedidos x WHERE x.escola_id=p_school AND x.turma_disciplina_id=o.id)
 OR EXISTS(SELECT 1 FROM public.dependencias_academicas_transicao x WHERE x.escola_id=p_school AND x.turma_disciplina_origem_id=o.id)
 OR EXISTS(SELECT 1 FROM public.excecoes_pauta x WHERE x.escola_id=p_school AND x.turma_id=t.id AND (x.disciplina_id=om.disciplina_id OR x.disciplina_catalogo_id=om.disciplina_id))
 OR EXISTS(SELECT 1 FROM internal.matricula_curricular_opcoes x WHERE x.escola_id=p_school AND x.turma_id=t.id)
 OR EXISTS(SELECT 1 FROM public.quadro_horarios h JOIN public.horario_versoes v ON v.id=h.versao_id AND v.escola_id=h.escola_id AND v.turma_id=h.turma_id
   WHERE h.escola_id=p_school AND h.turma_id=t.id AND h.disciplina_id=om.disciplina_id AND v.status IN ('draft','publicada') AND h.professor_id IS NOT NULL)
 THEN RAISE EXCEPTION 'LANGUAGE_ACADEMIC_EVIDENCE_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
 RETURN true;
END $pair$;
REVOKE ALL ON FUNCTION internal.language_transition_assert_pair_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION internal.language_transition_assert_pair_v1(uuid,uuid,uuid) TO klasse_curriculum_writer;

-- Preserve the installed snapshot guard, with one narrowly fenced exception
-- to its matrix identity comparison; never permit snapshot/model mutation.
CREATE OR REPLACE FUNCTION internal.raa_offering_snapshot_guard_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $snapshot$
BEGIN
 IF OLD.avaliacao_modelo_snapshot IS NOT NULL AND (NEW.escola_id,NEW.turma_id) IS DISTINCT FROM (OLD.escola_id,OLD.turma_id)
 THEN RAISE EXCEPTION 'RAA_OFFERING_MODEL_IMMUTABLE' USING ERRCODE='23514'; END IF;
 IF OLD.avaliacao_modelo_snapshot IS NOT NULL AND NEW.curso_matriz_id IS DISTINCT FROM OLD.curso_matriz_id
 AND NOT EXISTS(SELECT 1 FROM public.curso_matriz om JOIN public.curso_matriz nm ON nm.id=NEW.curso_matriz_id AND nm.escola_id=om.escola_id
 WHERE om.id=OLD.curso_matriz_id AND om.escola_id=OLD.escola_id
 AND (to_jsonb(om)-ARRAY['id','curso_curriculo_id','created_at','ordem']) IS NOT DISTINCT FROM (to_jsonb(nm)-ARRAY['id','curso_curriculo_id','created_at','ordem']))
 THEN
  IF current_user<>'klasse_curriculum_writer'
   OR (to_jsonb(NEW)-'curso_matriz_id') IS DISTINCT FROM (to_jsonb(OLD)-'curso_matriz_id')
  THEN RAISE EXCEPTION 'RAA_OFFERING_MODEL_IMMUTABLE' USING ERRCODE='23514'; END IF;
  IF internal.language_transition_assert_pair_v1(OLD.escola_id,OLD.id,NEW.curso_matriz_id) IS DISTINCT FROM true
  THEN RAISE EXCEPTION 'RAA_OFFERING_MODEL_IMMUTABLE' USING ERRCODE='23514'; END IF;
 END IF;
 IF NEW.avaliacao_modelo_snapshot IS DISTINCT FROM OLD.avaliacao_modelo_snapshot
 OR (OLD.avaliacao_modelo_snapshot IS NOT NULL AND NEW.modelo_avaliacao_id IS DISTINCT FROM OLD.modelo_avaliacao_id) THEN
  IF current_user NOT IN ('anon','authenticated','service_role')
   AND (OLD.avaliacao_modelo_snapshot IS NULL OR OLD.avaliacao_modelo_snapshot->>'estado' IN ('pendente_modelo','pendente_vinculo'))
   AND NEW.avaliacao_modelo_snapshot->>'tipo'='estagio' AND NEW.avaliacao_modelo_snapshot->>'estado'='resolvido'
   AND NEW.modelo_avaliacao_id::text=NEW.avaliacao_modelo_snapshot->>'modelo_id'
   AND (NEW.escola_id,NEW.turma_id,NEW.curso_matriz_id,NEW.id) IS NOT DISTINCT FROM (OLD.escola_id,OLD.turma_id,OLD.curso_matriz_id,OLD.id)
   AND NOT EXISTS(SELECT 1 FROM public.avaliacoes a WHERE a.escola_id=OLD.escola_id AND a.turma_disciplina_id=OLD.id)
  THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'RAA_OFFERING_MODEL_IMMUTABLE' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $snapshot$;

-- Narrow private read of a timetable. Called under the canonical school
-- timetable advisory lock, after checking tenant, capability and turma scope.
CREATE FUNCTION internal.language_transition_schedule_read_v1(p_school uuid,p_turma uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $schedule$
DECLARE y integer;
BEGIN
 SELECT t.ano_letivo INTO y FROM public.turmas t WHERE t.id=p_turma AND t.escola_id=p_school
 AND t.status_validacao='ativo' AND t.status_fecho='ABERTO';
 IF y IS NULL OR public.safe_auth_uid() IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM true
 OR public.current_tenant_escola_id() IS DISTINCT FROM p_school
 OR public.curriculo_self_service_allowed_v1(p_school) IS DISTINCT FROM true
 OR NOT coalesce(cc_security.allowed_turma(p_school,p_turma,y),false)
 THEN RAISE EXCEPTION 'CURRICULO_FORBIDDEN' USING ERRCODE='42501'; END IF;
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id',v.id,'status',v.status,'items',coalesce((
  SELECT jsonb_agg(jsonb_build_object('slot_id',q.slot_id,'disciplina_id',q.disciplina_id,'sala_id',q.sala_id,'professor_id',q.professor_id)
   ORDER BY q.slot_id,q.disciplina_id,q.id)
  FROM public.quadro_horarios q WHERE q.escola_id=p_school AND q.turma_id=p_turma AND q.versao_id=v.id),'[]'::jsonb))
  ORDER BY v.id) FROM public.horario_versoes v WHERE v.escola_id=p_school AND v.turma_id=p_turma),'[]'::jsonb);
END $schedule$;
REVOKE ALL ON FUNCTION internal.language_transition_schedule_read_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION internal.language_transition_schedule_read_v1(uuid,uuid) TO klasse_curriculum_writer;
GRANT EXECUTE ON FUNCTION public.curriculo_set_turma_cohort_choice(uuid,uuid,uuid,jsonb),
 public.ensure_horario_versao(uuid,uuid,uuid,text),public.upsert_quadro_horarios_versao_atomic(uuid,uuid,uuid,jsonb,boolean),
 public.horario_assert_writer(uuid),public.horario_guard_row_lock(uuid),
 public.create_audit_event(uuid,text,text,text,jsonb,jsonb,text,jsonb) TO klasse_curriculum_writer;

-- Pure payload rewrite. The caller verifies all IDs/slots against the
-- canonical version after publication. No changed time, room or teacher.
CREATE FUNCTION internal.language_transition_schedule_items_v1(p_items jsonb,p_map jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path='' AS $items$
 SELECT coalesce(jsonb_agg(CASE WHEN p_map ? (x.item->>'disciplina_id')
  THEN jsonb_set(x.item,'{disciplina_id}',p_map->(x.item->>'disciplina_id'),false)
  ELSE x.item END ORDER BY x.ord),'[]'::jsonb)
 FROM jsonb_array_elements(p_items) WITH ORDINALITY x(item,ord)
$items$;
REVOKE ALL ON FUNCTION internal.language_transition_schedule_items_v1(jsonb,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION internal.language_transition_schedule_items_v1(jsonb,jsonb) TO klasse_curriculum_writer;

-- Whole-class initial transition, with explicit choices for *every* live turma.
-- For a dual-component official curriculum the first version fixes English I /
-- French II; other arrangements need a separate reviewed component-aware editor.
-- The manifest is never silently regenerated from a global default.
CREATE FUNCTION public.curriculo_language_transition_v1(p_school uuid,p_course uuid,p_class uuid,p_year uuid,
 p_expected uuid,p_choices jsonb,p_provisional boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $transition$
DECLARE v_draft uuid; v_version integer; v_pre jsonb; v_pub record;
 v_generic public.curso_matriz%ROWTYPE; v_second public.curso_matriz%ROWTYPE;
 v_catalog public.disciplinas_catalogo%ROWTYPE; v_dest public.disciplinas_catalogo%ROWTYPE;
 v_old_id uuid; v_new_id uuid; v_en uuid; v_fr uuid; v_en_matrix uuid; v_fr_matrix uuid;
 v_target uuid; v_id uuid; v_lang text; v_t record; v_offer public.turma_disciplinas%ROWTYPE;
 v_before_offer jsonb; v_after_offer jsonb; v_before_assess jsonb; v_schedules jsonb:='{}'::jsonb;
 v_map jsonb; v_maps jsonb:='{}'::jsonb; v_records jsonb:='[]'::jsonb;
 v_old_versions jsonb; v_new_versions jsonb; v_h jsonb; v_items jsonb; v_result jsonb; v_new_version uuid;
 v_total integer; v_dual boolean; v_count integer; v_republished integer:=0; v_remapped integer:=0; v_drafts integer:=0;
BEGIN
 IF public.safe_auth_uid() IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM true
 OR p_school IS NULL OR public.current_tenant_escola_id() IS DISTINCT FROM p_school
 OR public.curriculo_self_service_allowed_v1(p_school) IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'CURRICULO_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_course IS NULL OR p_class IS NULL OR p_year IS NULL OR p_expected IS NULL OR p_provisional IS DISTINCT FROM true
 OR jsonb_typeof(p_choices) IS DISTINCT FROM 'object'
 THEN RAISE EXCEPTION 'LANGUAGE_TRANSITION_INVALID' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_each_text(p_choices) x WHERE x.key !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR x.value IS NULL OR x.value NOT IN ('en','fr'))
 THEN RAISE EXCEPTION 'LANGUAGE_TRANSITION_INVALID' USING ERRCODE='22023'; END IF;
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION 'ACADEMIC_CONTEXT_RETRY' USING ERRCODE='PT409'; END IF;
 PERFORM public.horario_assert_writer(p_school);
 -- Same canonical lock and acquisition order; do not queue a conflicting HTTP request.
 IF NOT pg_try_advisory_xact_lock(hashtextextended(p_school::text||':'||p_course::text||':'||p_year::text,0))
 THEN RAISE EXCEPTION 'ACADEMIC_CONTEXT_RETRY' USING ERRCODE='PT409'; END IF;
 IF NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||p_school::text,0))
 THEN RAISE EXCEPTION 'ACADEMIC_CONTEXT_RETRY' USING ERRCODE='PT409'; END IF;
 PERFORM public.horario_guard_row_lock(p_school);
 IF NOT EXISTS(SELECT 1 FROM public.anos_letivos WHERE id=p_year AND escola_id=p_school AND ativo)
 OR NOT EXISTS(SELECT 1 FROM public.curso_curriculos WHERE id=p_expected AND escola_id=p_school AND curso_id=p_course AND classe_id=p_class AND ano_letivo_id=p_year AND status='published')
 OR EXISTS(SELECT 1 FROM public.curso_curriculos WHERE escola_id=p_school AND curso_id=p_course AND classe_id=p_class AND ano_letivo_id=p_year AND status='draft')
 OR EXISTS(SELECT 1 FROM public.curso_matriz WHERE escola_id=p_school AND curso_curriculo_id=p_expected AND ativo AND grupo_opcao_turma IS NOT NULL)
 THEN RAISE EXCEPTION 'LANGUAGE_TRANSITION_SOURCE_CHANGED' USING ERRCODE='PT409'; END IF;
 v_total:=internal.language_transition_lock_scope_v1(p_school,p_course,p_class,p_year,p_expected,p_choices);
 SELECT count(*) INTO v_count FROM public.turmas t WHERE t.escola_id=p_school AND t.curso_id=p_course AND t.classe_id=p_class AND t.ano_letivo_id=p_year AND t.status_validacao='ativo' AND t.status_fecho='ABERTO';
 IF v_count<>v_total THEN RAISE EXCEPTION 'LANGUAGE_TRANSITION_SCOPE_NOT_VISIBLE' USING ERRCODE='42501'; END IF;
 SELECT m.* INTO STRICT v_generic FROM public.curso_matriz m JOIN public.disciplinas_catalogo d ON d.id=m.disciplina_id AND d.escola_id=m.escola_id
 WHERE m.escola_id=p_school AND m.curso_curriculo_id=p_expected AND m.ativo AND d.nome_norm='lingua estrangeira';
 SELECT m.* INTO v_second FROM public.curso_matriz m JOIN public.disciplinas_catalogo d ON d.id=m.disciplina_id AND d.escola_id=m.escola_id
 WHERE m.escola_id=p_school AND m.curso_curriculo_id=p_expected AND m.ativo AND d.nome_norm='lingua estrangeira ii';
 v_dual:=FOUND;
 IF (SELECT count(*) FROM public.curso_matriz m JOIN public.disciplinas_catalogo d ON d.id=m.disciplina_id AND d.escola_id=m.escola_id
     WHERE m.escola_id=p_school AND m.curso_curriculo_id=p_expected AND m.ativo AND d.nome_norm='lingua estrangeira ii')>(CASE WHEN v_dual THEN 1 ELSE 0 END)
 THEN RAISE EXCEPTION 'LANGUAGE_COMPONENT_MISMATCH' USING ERRCODE='23514'; END IF;
 IF v_dual AND EXISTS(SELECT 1 FROM jsonb_each_text(p_choices) x WHERE x.value<>'en')
 THEN RAISE EXCEPTION 'LANGUAGE_DUAL_COMPONENT_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
 IF EXISTS(SELECT 1 FROM public.curso_matriz m JOIN public.disciplinas_catalogo d ON d.id=m.disciplina_id AND d.escola_id=m.escola_id
 WHERE m.escola_id=p_school AND m.curso_curriculo_id=p_expected AND m.ativo AND d.nome_norm IN ('lingua inglesa','lingua francesa'))
 OR EXISTS(SELECT 1 FROM public.curso_matriz m WHERE m.escola_id=p_school AND m.curso_curriculo_id=p_expected
 AND m.ativo AND m.avaliacao_disciplina_id IN (v_generic.disciplina_id,v_second.disciplina_id))
 THEN RAISE EXCEPTION 'LANGUAGE_TRANSITION_DEPENDENCY_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
 -- The existing catalogue identity may be reused only if its metadata agrees.
 -- Never overwrite shared catalogue rows, including the school-test catalogue.
 FOR v_lang IN SELECT unnest(ARRAY['en','fr']) LOOP
  SELECT * INTO STRICT v_catalog FROM public.disciplinas_catalogo
   WHERE escola_id=p_school AND id=CASE WHEN v_dual AND v_lang='fr' THEN v_second.disciplina_id ELSE v_generic.disciplina_id END FOR SHARE;
  SELECT * INTO v_dest FROM public.disciplinas_catalogo WHERE escola_id=p_school
   AND nome_norm=CASE WHEN v_lang='en' THEN 'lingua inglesa' ELSE 'lingua francesa' END FOR SHARE;
  IF NOT FOUND THEN
   INSERT INTO public.disciplinas_catalogo(escola_id,nome,area,is_core,is_avaliavel,carga_horaria_semana,aplica_modelo_avaliacao_id,herda_de_disciplina_id)
   VALUES(p_school,CASE WHEN v_lang='en' THEN 'Língua Inglesa' ELSE 'Língua Francesa' END,v_catalog.area,v_catalog.is_core,v_catalog.is_avaliavel,v_catalog.carga_horaria_semana,v_catalog.aplica_modelo_avaliacao_id,v_catalog.herda_de_disciplina_id)
   ON CONFLICT(escola_id,nome_norm) DO NOTHING RETURNING * INTO v_dest;
   IF NOT FOUND THEN RAISE EXCEPTION 'LANGUAGE_CATALOGUE_RETRY' USING ERRCODE='PT409'; END IF;
  END IF;
  IF internal.language_transition_catalogue_model_v1(p_school,
   CASE WHEN v_dual AND v_lang='fr' THEN v_second.id ELSE v_generic.id END,v_dest.id) IS DISTINCT FROM true
  THEN RAISE EXCEPTION 'LANGUAGE_CATALOGUE_CONTRACT_MISMATCH' USING ERRCODE='23514'; END IF;
  IF v_lang='en' THEN v_en:=v_dest.id; ELSE v_fr:=v_dest.id; END IF;
 END LOOP;
 v_pre:=public.curriculo_ensure_editable_class(p_school,p_course,p_class,p_year);
 IF (v_pre->>'createdDraft')::boolean IS DISTINCT FROM true THEN RAISE EXCEPTION 'LANGUAGE_TRANSITION_SOURCE_CHANGED' USING ERRCODE='PT409'; END IF;
 v_draft:=(v_pre->>'draftCurriculoId')::uuid;
 SELECT version INTO STRICT v_version FROM public.curso_curriculos WHERE id=v_draft AND escola_id=p_school AND status='draft';
 DELETE FROM public.curso_matriz WHERE escola_id=p_school AND curso_curriculo_id=v_draft AND disciplina_id IN (v_generic.disciplina_id,v_second.disciplina_id);
 GET DIAGNOSTICS v_count=ROW_COUNT;
 IF v_count<>(CASE WHEN v_dual THEN 2 ELSE 1 END) THEN RAISE EXCEPTION 'LANGUAGE_TRANSITION_SOURCE_CHANGED' USING ERRCODE='PT409'; END IF;
 FOR v_lang IN SELECT unnest(ARRAY['en','fr']) LOOP
  v_old_id:=CASE WHEN v_dual AND v_lang='fr' THEN v_second.id ELSE v_generic.id END;
  v_target:=CASE WHEN v_lang='en' THEN v_en ELSE v_fr END;
  INSERT INTO public.curso_matriz(escola_id,curso_id,classe_id,disciplina_id,curso_curriculo_id,carga_horaria,obrigatoria,ordem,ativo,
   carga_horaria_semanal,classificacao,periodos_ativos,entra_no_horario,avaliacao_mode,avaliacao_modelo_id,avaliacao_disciplina_id,
   status_completude,status_horario,status_avaliacao,conta_para_media_med,preset_subject_id,modelo_excecao_id,grupo_opcao_turma)
  SELECT escola_id,curso_id,classe_id,v_target,v_draft,carga_horaria,obrigatoria,ordem,ativo,
   carga_horaria_semanal,classificacao,periodos_ativos,entra_no_horario,avaliacao_mode,avaliacao_modelo_id,avaliacao_disciplina_id,
   status_completude,status_horario,status_avaliacao,conta_para_media_med,preset_subject_id,modelo_excecao_id,NULL
  FROM public.curso_matriz WHERE escola_id=p_school AND id=v_old_id RETURNING id INTO v_id;
  IF v_id IS NULL THEN RAISE EXCEPTION 'LANGUAGE_TRANSITION_SOURCE_CHANGED' USING ERRCODE='PT409'; END IF;
  IF v_lang='en' THEN v_en_matrix:=v_id; ELSE v_fr_matrix:=v_id; END IF;
 END LOOP;
 IF NOT v_dual THEN
  v_result:=public.curriculo_assign_cohort_group(p_school,p_course,p_class,p_year,v_draft,'lingua_estrangeira',ARRAY[v_en,v_fr]);
  IF v_result->>'ok' IS DISTINCT FROM 'true' OR (v_result->>'draftCurriculoId')::uuid IS DISTINCT FROM v_draft
  THEN RAISE EXCEPTION 'LANGUAGE_TRANSITION_GROUP_FAILED' USING ERRCODE='23514'; END IF;
 END IF;
 -- Lock all affected offering rows before capturing contracts and evidence.
 PERFORM 1 FROM public.turma_disciplinas td JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
  WHERE t.escola_id=p_school AND t.curso_id=p_course AND t.classe_id=p_class AND t.ano_letivo_id=p_year ORDER BY td.id FOR UPDATE OF td;
 FOR v_t IN SELECT t.id FROM public.turmas t WHERE t.escola_id=p_school AND t.curso_id=p_course AND t.classe_id=p_class AND t.ano_letivo_id=p_year
   AND t.status_validacao='ativo' AND t.status_fecho='ABERTO' ORDER BY t.id
 LOOP
  v_lang:=p_choices->>v_t.id::text;
  v_map:=jsonb_build_object(v_generic.disciplina_id::text,CASE WHEN v_lang='en' THEN v_en ELSE v_fr END);
  IF v_dual THEN v_map:=v_map||jsonb_build_object(v_second.disciplina_id::text,v_fr); END IF;
  v_maps:=v_maps||jsonb_build_object(v_t.id::text,v_map);
  v_schedules:=v_schedules||jsonb_build_object(v_t.id::text,internal.language_transition_schedule_read_v1(p_school,v_t.id));
  IF NOT v_dual THEN
   v_result:=public.curriculo_set_turma_cohort_choice(p_school,v_t.id,v_draft,jsonb_build_object('lingua_estrangeira',CASE WHEN v_lang='en' THEN v_en ELSE v_fr END));
   IF v_result->>'ok' IS DISTINCT FROM 'true' OR (v_result->>'curriculum_id')::uuid IS DISTINCT FROM v_draft OR v_result->>'requires_review' IS DISTINCT FROM 'false'
   THEN RAISE EXCEPTION 'LANGUAGE_TRANSITION_CHOICE_FAILED' USING ERRCODE='23514'; END IF;
  END IF;
  FOR v_old_id IN SELECT unnest(CASE WHEN v_dual THEN ARRAY[v_generic.id,v_second.id] ELSE ARRAY[v_generic.id] END) LOOP
   SELECT * INTO STRICT v_offer FROM public.turma_disciplinas WHERE escola_id=p_school AND turma_id=v_t.id AND curso_matriz_id=v_old_id;
   v_new_id:=CASE WHEN v_old_id=v_second.id OR v_lang='fr' THEN v_fr_matrix ELSE v_en_matrix END;
   PERFORM internal.language_transition_assert_pair_v1(p_school,v_offer.id,v_new_id);
   v_before_offer:=to_jsonb(v_offer)-ARRAY['curso_matriz_id','avaliacao_disciplina_id'];
   SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.id),'[]'::jsonb) INTO v_before_assess FROM public.avaliacoes a WHERE a.escola_id=p_school AND a.turma_disciplina_id=v_offer.id;
   UPDATE public.turma_disciplinas SET curso_matriz_id=v_new_id WHERE escola_id=p_school AND id=v_offer.id AND curso_matriz_id=v_old_id;
   GET DIAGNOSTICS v_count=ROW_COUNT;
   IF v_count<>1 THEN RAISE EXCEPTION 'LANGUAGE_TRANSITION_SOURCE_CHANGED' USING ERRCODE='PT409'; END IF;
   SELECT to_jsonb(td)-ARRAY['curso_matriz_id','avaliacao_disciplina_id'] INTO STRICT v_after_offer FROM public.turma_disciplinas td WHERE td.escola_id=p_school AND td.id=v_offer.id;
   IF v_after_offer IS DISTINCT FROM v_before_offer THEN RAISE EXCEPTION 'LANGUAGE_OFFERING_CONTRACT_CHANGED' USING ERRCODE='23514'; END IF;
   v_records:=v_records||jsonb_build_array(jsonb_build_object('offer',v_offer.id,'old_matrix',v_old_id,'new_matrix',v_new_id,'before',v_before_offer,'assessments',v_before_assess));
   v_remapped:=v_remapped+1;
  END LOOP;
 END LOOP;
 SELECT * INTO STRICT v_pub FROM public.curriculo_publish_atomic_v2(p_school,p_course,p_year,v_version,false,p_class);
 IF v_pub.ok IS DISTINCT FROM true OR v_pub.published_curriculo_id IS DISTINCT FROM v_draft
 THEN RAISE EXCEPTION 'LANGUAGE_TRANSITION_PUBLICATION_REJECTED' USING ERRCODE='23514'; END IF;
 -- Republish only changed official versions, update existing drafts through
 -- their canonical writer, never mutate a published/archived slot in place.
 FOR v_t IN SELECT t.id FROM public.turmas t WHERE t.escola_id=p_school AND t.curso_id=p_course AND t.classe_id=p_class AND t.ano_letivo_id=p_year AND t.status_validacao='ativo' AND t.status_fecho='ABERTO' ORDER BY t.id LOOP
  v_map:=v_maps->v_t.id::text; v_old_versions:=v_schedules->v_t.id::text;
  FOR v_h IN SELECT value FROM jsonb_array_elements(v_old_versions) LOOP
   IF v_h->>'status' NOT IN ('draft','publicada') THEN CONTINUE; END IF;
   v_items:=internal.language_transition_schedule_items_v1(v_h->'items',v_map);
   IF v_items IS NOT DISTINCT FROM v_h->'items' THEN CONTINUE; END IF;
   IF v_h->>'status'='publicada' THEN
    v_new_version:=public.ensure_horario_versao(p_school,v_t.id,NULL,'draft');
   ELSE
    v_new_version:=public.ensure_horario_versao(p_school,v_t.id,(v_h->>'id')::uuid,'draft');
   END IF;
   v_result:=public.upsert_quadro_horarios_versao_atomic(p_school,v_t.id,v_new_version,v_items,v_h->>'status'='publicada');
   IF v_result->>'ok' IS DISTINCT FROM 'true' OR (v_result->>'versao_id')::uuid IS DISTINCT FROM v_new_version
   OR (v_result->>'inserted')::integer IS DISTINCT FROM jsonb_array_length(v_items)
   OR (v_h->>'status'='publicada' AND (v_result->>'published_id')::uuid IS DISTINCT FROM v_new_version)
   THEN RAISE EXCEPTION 'LANGUAGE_TIMETABLE_PUBLICATION_INCOMPLETE' USING ERRCODE='23514'; END IF;
   v_new_versions:=internal.language_transition_schedule_read_v1(p_school,v_t.id);
   IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v_new_versions) h
      WHERE h->>'id'=v_new_version::text AND h->'items'=v_items AND h->>'status'=v_h->>'status')
   OR (v_h->>'status'='publicada' AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v_new_versions) h
      WHERE h->>'id'=v_h->>'id' AND h->>'status'='arquivada' AND h->'items'=v_h->'items'))
   THEN RAISE EXCEPTION 'LANGUAGE_TIMETABLE_HISTORY_OR_PAYLOAD_CHANGED' USING ERRCODE='23514'; END IF;
   IF v_h->>'status'='publicada' THEN v_republished:=v_republished+1; ELSE v_drafts:=v_drafts+1; END IF;
  END LOOP;
 END LOOP;
 -- Old offers/assessments survive even if canonical publication creates
 -- previously missing assessments. Check all previous rows byte-for-byte.
 FOR v_h IN SELECT value FROM jsonb_array_elements(v_records) LOOP
  IF NOT EXISTS(SELECT 1 FROM public.turma_disciplinas td WHERE td.escola_id=p_school AND td.id=(v_h->>'offer')::uuid
   AND td.curso_matriz_id=(v_h->>'new_matrix')::uuid AND (to_jsonb(td)-ARRAY['curso_matriz_id','avaliacao_disciplina_id'])=v_h->'before')
  OR EXISTS(SELECT 1 FROM jsonb_array_elements(v_h->'assessments') old
    WHERE NOT EXISTS(SELECT 1 FROM public.avaliacoes a WHERE a.escola_id=p_school AND a.id=(old->>'id')::uuid AND to_jsonb(a)=old))
  THEN RAISE EXCEPTION 'LANGUAGE_ACADEMIC_EVIDENCE_CHANGED' USING ERRCODE='23514'; END IF;
 END LOOP;
 PERFORM public.create_audit_event(p_school,'LANGUAGE_CURRICULUM_TRANSITION','curso_curriculos',v_draft::text,
   jsonb_build_object('curriculum',p_expected),jsonb_build_object('curriculum',v_draft,'choices',p_choices,'provisional',p_provisional,'dual_components',v_dual),
   'admin_escola',jsonb_build_object('remapped_offers',v_remapped,'published_timetables',v_republished,'updated_drafts',v_drafts));
 RETURN jsonb_build_object('ok',true,'curriculum_id',v_draft,'previous_curriculum_id',p_expected,'remapped_offers',v_remapped,
  'published_timetables',v_republished,'updated_drafts',v_drafts,'provisional',p_provisional);
EXCEPTION
 WHEN lock_not_available THEN
  -- A NOWAIT/lock timeout from the guarded operation is a domain conflict.
  -- The exception block rolls back every change made by this transition.
  RAISE EXCEPTION 'ACADEMIC_CONTEXT_RETRY' USING ERRCODE='PT409',
   HINT='Recarregue o currículo e tente novamente.';
 WHEN serialization_failure THEN
  -- Only translate the explicit concurrency sentinels raised by existing
  -- canonical writers. Preserve genuine PostgreSQL serialization failures.
  IF SQLERRM IN ('ACADEMIC_CONTEXT_RETRY','CURRICULO_CHANGED',
     'CURRICULUM_YEAR_NOT_ACTIVE','TEACHER_ASSIGNMENT_RETRY',
     'HORARIO_RETRY','HORARIO_RETRY: recarregue e tente novamente')
  THEN
   RAISE EXCEPTION '%',SQLERRM USING ERRCODE='PT409',
    HINT='Recarregue o currículo e tente novamente.';
  END IF;
  RAISE;
END $transition$;
REVOKE ALL ON FUNCTION public.curriculo_language_transition_v1(uuid,uuid,uuid,uuid,uuid,jsonb,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT CREATE ON SCHEMA public TO klasse_curriculum_writer;
ALTER FUNCTION public.curriculo_language_transition_v1(uuid,uuid,uuid,uuid,uuid,jsonb,boolean) OWNER TO klasse_curriculum_writer;
REVOKE CREATE ON SCHEMA public FROM klasse_curriculum_writer;
-- Keep disabled for app roles until full effective-schema/HTTP/concurrency CI.
-- A later reviewed activation can grant only this entrypoint to authenticated.
COMMIT;
