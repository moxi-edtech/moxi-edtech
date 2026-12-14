-- Test-only reconstruction of the four installed function bodies (read-only
-- catalog extract, PG17). Other academic fixture relations remain synthetic.
-- Never execute this file against a hosted database.
\set ON_ERROR_STOP on
BEGIN;
UPDATE public.turma_disciplinas SET avaliacao_modelo_snapshot='{"version":1,"tipo":"trimestral","estado":"resolvido","modelo_id":null,"componentes":{"MAC":100}}'::jsonb WHERE id=batch_id(703);
CREATE OR REPLACE FUNCTION public.horario_guard_row_lock(p_escola_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed'
     OR NOT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('horarios:'||p_escola_id::text,0))
  THEN RAISE EXCEPTION 'HORARIO_RETRY: recarregue e tente novamente' USING ERRCODE='40001'; END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.curriculo_sync_published_offerings(p_escola_id uuid, p_curso_id uuid, p_ano_letivo_id uuid, p_classe_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE v_school uuid:=public.current_tenant_escola_id(); v_default_modelo uuid;
  v_updated integer:=0; v_inserted integer:=0; v_obsolete integer:=0; v_class record;
BEGIN
  IF v_school IS NULL OR p_escola_id IS DISTINCT FROM v_school OR NOT coalesce(
    public.curriculo_self_service_allowed_v1(v_school),false)
  THEN RAISE EXCEPTION 'ACADEMIC_CONTEXT_FORBIDDEN' USING ERRCODE='42501'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.escola_id=v_school AND y.id=p_ano_letivo_id AND y.ativo)
  THEN RAISE EXCEPTION 'CURRICULUM_YEAR_NOT_ACTIVE' USING ERRCODE='23514'; END IF;
  IF current_setting('transaction_isolation')<>'read committed' THEN
    RAISE EXCEPTION 'ACADEMIC_CONTEXT_RETRY' USING ERRCODE='40001'; END IF;
  -- Match the legacy and class-level publication locks. The teacher lock is
  -- acquired with try-lock to avoid inversion against assignment RPCs.
  PERFORM pg_advisory_xact_lock(hashtextextended(v_school::text||':'||p_curso_id::text||':'||p_ano_letivo_id::text,0));
  FOR v_class IN SELECT DISTINCT t.classe_id FROM public.turmas t WHERE t.escola_id=v_school
    AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
    AND (p_classe_id IS NULL OR t.classe_id=p_classe_id) AND t.classe_id IS NOT NULL ORDER BY t.classe_id
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(v_school::text||':'||p_curso_id::text||':'||p_ano_letivo_id::text||':'||v_class.classe_id::text,0));
  END LOOP;
  IF NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||v_school::text,0))
  THEN RAISE EXCEPTION 'ACADEMIC_CONTEXT_RETRY' USING ERRCODE='40001'; END IF;

  -- Lock the operational class identities before selecting their offerings.
  PERFORM 1 FROM public.turmas t WHERE t.escola_id=v_school AND t.curso_id=p_curso_id
    AND t.ano_letivo_id=p_ano_letivo_id AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
    ORDER BY t.id FOR UPDATE;
  IF EXISTS(SELECT 1 FROM public.turmas t WHERE t.escola_id=v_school AND t.curso_id=p_curso_id
      AND t.ano_letivo_id=p_ano_letivo_id AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
      AND t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND (t.session_id IS DISTINCT FROM p_ano_letivo_id OR t.classe_id IS NULL))
  THEN RAISE EXCEPTION 'CURRICULUM_CLASS_CONTEXT_INVALID' USING ERRCODE='23514'; END IF;

  PERFORM 1 FROM public.curso_curriculos cc WHERE cc.escola_id=v_school AND cc.curso_id=p_curso_id
    AND cc.ano_letivo_id=p_ano_letivo_id AND (p_classe_id IS NULL OR cc.classe_id IS NULL OR cc.classe_id=p_classe_id)
    ORDER BY cc.id FOR SHARE;
  PERFORM 1 FROM public.curso_matriz cm JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
    WHERE cc.escola_id=v_school AND cc.curso_id=p_curso_id AND cc.ano_letivo_id=p_ano_letivo_id
      AND (p_classe_id IS NULL OR cm.classe_id=p_classe_id) ORDER BY cm.id FOR SHARE OF cm;
  PERFORM 1 FROM public.turma_disciplinas td JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
    WHERE td.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
      AND (p_classe_id IS NULL OR t.classe_id=p_classe_id) ORDER BY td.id FOR UPDATE OF td;

  -- Validate even when no row would be inserted. An old offer that now
  -- conflicts with a group needs an explicit, evidence-aware review; never
  -- silently delete it or let a second alternative be introduced.
  PERFORM internal.curricular_cohort_matrix_ids_v1(t.escola_id,t.id,NULL)
    FROM public.turmas t WHERE t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND t.escola_id=v_school AND t.curso_id=p_curso_id
      AND t.ano_letivo_id=p_ano_letivo_id AND (p_classe_id IS NULL OR t.classe_id=p_classe_id);
  IF EXISTS(
    SELECT 1 FROM public.turmas t
    JOIN public.turma_disciplinas td ON td.escola_id=t.escola_id AND td.turma_id=t.id
    JOIN public.curso_matriz oldm ON oldm.id=td.curso_matriz_id AND oldm.escola_id=t.escola_id
    JOIN public.curso_matriz cm ON cm.escola_id=t.escola_id AND cm.curso_id=t.curso_id
      AND cm.classe_id=t.classe_id AND cm.disciplina_id=oldm.disciplina_id AND cm.ativo
      AND cm.grupo_opcao_turma IS NOT NULL
    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=t.escola_id
      AND cc.curso_id=t.curso_id AND cc.ano_letivo_id=t.ano_letivo_id AND cc.status='published'
      AND (cc.classe_id IS NULL OR cc.classe_id=t.classe_id)
    WHERE t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND t.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
      AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
      AND cm.disciplina_id::text IS DISTINCT FROM t.opcoes_curriculares_turma->>cm.grupo_opcao_turma
  ) THEN RAISE EXCEPTION 'CURRICULAR_COHORT_OFFERING_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;

  -- A single official matrix per class/subject is required. Never use latest
  -- arbitrary or prefer a draft. Historic rows remain in place.
  IF EXISTS(
    SELECT cm.classe_id,cm.disciplina_id FROM public.curso_matriz cm
    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.status='published'
      AND cc.ano_letivo_id=p_ano_letivo_id AND cc.curso_id=p_curso_id
      AND (cc.classe_id IS NULL OR cc.classe_id=cm.classe_id)
    WHERE cm.escola_id=v_school AND cm.curso_id=p_curso_id AND cm.ativo
      AND (p_classe_id IS NULL OR cm.classe_id=p_classe_id)
    GROUP BY cm.classe_id,cm.disciplina_id HAVING count(*)>1
  ) THEN RAISE EXCEPTION 'CURRICULUM_MATRIX_AMBIGUOUS' USING ERRCODE='23514'; END IF;

  -- Refuse a second identity for the same operational subject when there are
  -- multiple old rows or changed semantics. A review must resolve those
  -- explicitly; never silently reattach grades or alter a teacher's load.
  IF EXISTS(
    WITH desired AS (
      SELECT t.id turma_id,cm.id matriz_id,cm.disciplina_id
      FROM public.turmas t JOIN public.curso_matriz cm ON cm.escola_id=t.escola_id AND cm.curso_id=t.curso_id
        AND cm.classe_id=t.classe_id AND cm.ativo
        AND cm.id=ANY(internal.curricular_cohort_matrix_ids_v1(t.escola_id,t.id,NULL))
      JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.status='published'
        AND cc.ano_letivo_id=t.ano_letivo_id AND cc.curso_id=t.curso_id AND (cc.classe_id IS NULL OR cc.classe_id=t.classe_id)
      WHERE t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND t.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
        AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
    )
    SELECT 1 FROM desired d JOIN public.turma_disciplinas td ON td.escola_id=v_school AND td.turma_id=d.turma_id
    JOIN public.curso_matriz oldm ON oldm.id=td.curso_matriz_id AND oldm.escola_id=td.escola_id AND oldm.disciplina_id=d.disciplina_id
    JOIN public.curso_matriz newm ON newm.id=d.matriz_id AND newm.escola_id=v_school
    WHERE NOT EXISTS(SELECT 1 FROM public.turma_disciplinas current_td
      WHERE current_td.escola_id=v_school AND current_td.turma_id=d.turma_id AND current_td.curso_matriz_id=d.matriz_id)
    GROUP BY d.turma_id,d.matriz_id
    HAVING count(*)<>1 OR bool_or((to_jsonb(oldm)-ARRAY['id','curso_curriculo_id','created_at','ordem'])
      IS DISTINCT FROM (to_jsonb(newm)-ARRAY['id','curso_curriculo_id','created_at','ordem']))
  ) THEN RAISE EXCEPTION 'CURRICULUM_OFFERING_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;

  -- Existing official offering wins only if unique; we don't delete or merge
  -- archived rows. For exact equivalents preserve every field except matrix ID.
  WITH desired AS (
    SELECT t.id turma_id,cm.id matriz_id,cm.disciplina_id
    FROM public.turmas t JOIN public.curso_matriz cm ON cm.escola_id=t.escola_id AND cm.curso_id=t.curso_id
        AND cm.classe_id=t.classe_id AND cm.ativo
        AND cm.id=ANY(internal.curricular_cohort_matrix_ids_v1(t.escola_id,t.id,NULL))
    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.status='published'
      AND cc.ano_letivo_id=t.ano_letivo_id AND cc.curso_id=t.curso_id AND (cc.classe_id IS NULL OR cc.classe_id=t.classe_id)
    WHERE t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND t.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
      AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
  ), candidates AS (
    SELECT td.id,d.matriz_id FROM desired d JOIN public.turma_disciplinas td ON td.escola_id=v_school AND td.turma_id=d.turma_id
    JOIN public.curso_matriz om ON om.id=td.curso_matriz_id AND om.escola_id=td.escola_id AND om.disciplina_id=d.disciplina_id
    WHERE td.curso_matriz_id<>d.matriz_id AND NOT EXISTS(SELECT 1 FROM public.turma_disciplinas x
      WHERE x.escola_id=v_school AND x.turma_id=d.turma_id AND x.curso_matriz_id=d.matriz_id)
  )
  UPDATE public.turma_disciplinas td SET curso_matriz_id=c.matriz_id FROM candidates c
    WHERE td.id=c.id AND td.escola_id=v_school;
  GET DIAGNOSTICS v_updated=ROW_COUNT;

  SELECT id INTO v_default_modelo FROM public.modelos_avaliacao
    WHERE escola_id=v_school AND tipo='trimestral' AND is_default=true AND (curso_id=p_curso_id OR curso_id IS NULL) ORDER BY (curso_id IS NOT NULL) DESC,updated_at DESC,id LIMIT 1;
  INSERT INTO public.turma_disciplinas(escola_id,turma_id,curso_matriz_id,professor_id,carga_horaria_semanal,
    classificacao,entra_no_horario,periodos_ativos,avaliacao_mode,avaliacao_disciplina_id,modelo_avaliacao_id,conta_para_media_med)
  SELECT v_school,t.id,cm.id,NULL,cm.carga_horaria_semanal,cm.classificacao,cm.entra_no_horario,cm.periodos_ativos,
    coalesce(cm.avaliacao_mode,'inherit_school'),coalesce(cm.avaliacao_disciplina_id,cm.disciplina_id),
    coalesce(cm.avaliacao_modelo_id,v_default_modelo),cm.conta_para_media_med
  FROM public.turmas t JOIN public.curso_matriz cm ON cm.escola_id=t.escola_id AND cm.curso_id=t.curso_id
        AND cm.classe_id=t.classe_id AND cm.ativo
        AND cm.id=ANY(internal.curricular_cohort_matrix_ids_v1(t.escola_id,t.id,NULL))
  JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.status='published'
    AND cc.ano_letivo_id=t.ano_letivo_id AND cc.curso_id=t.curso_id AND (cc.classe_id IS NULL OR cc.classe_id=t.classe_id)
  WHERE t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND t.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
    AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
  ON CONFLICT(escola_id,turma_id,curso_matriz_id) DO NOTHING;
  GET DIAGNOSTICS v_inserted=ROW_COUNT;
  SELECT count(*)::integer INTO v_obsolete FROM public.turma_disciplinas td
    JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
    JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
    WHERE t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND td.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
      AND (p_classe_id IS NULL OR t.classe_id=p_classe_id) AND (cc.status<>'published' OR NOT cm.ativo);
  RETURN jsonb_build_object('updated',v_updated,'inserted',v_inserted,'archived_retained',v_obsolete);
END $function$;

CREATE OR REPLACE FUNCTION internal.raa_offering_snapshot_guard_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
END $function$;

CREATE OR REPLACE FUNCTION internal.capture_teacher_timetable_sync()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_escola uuid; v_turma uuid; v_matriz uuid; v_subject uuid;
  v_old uuid; v_new uuid; v_year uuid; v_initial record;
BEGIN
  IF TG_OP='DELETE' THEN
    v_escola:=OLD.escola_id; v_turma:=OLD.turma_id; v_old:=OLD.professor_id;
    IF TG_TABLE_NAME='turma_disciplinas' THEN v_matriz:=OLD.curso_matriz_id; ELSE v_subject:=OLD.disciplina_id; END IF;
  ELSE
    v_escola:=NEW.escola_id; v_turma:=NEW.turma_id; v_new:=NEW.professor_id;
    IF TG_OP='UPDATE' THEN
      v_old:=OLD.professor_id;
      IF (NEW.escola_id,NEW.turma_id) IS DISTINCT FROM (OLD.escola_id,OLD.turma_id)
         AND (v_old IS NOT NULL OR v_new IS NOT NULL)
      THEN RAISE EXCEPTION 'HORARIO_DOCENTE_IDENTIDADE' USING ERRCODE='23514'; END IF;
      IF TG_TABLE_NAME='turma_disciplinas' THEN
        IF NEW.curso_matriz_id IS DISTINCT FROM OLD.curso_matriz_id AND (v_old IS NOT NULL OR v_new IS NOT NULL) THEN
          -- Curriculum publication can rebind an identical subject in place.
          -- This is not a teacher change: preserve the timetable and all IDs.
          -- Lock the same resources as assignment/publication before accepting.
          PERFORM public.horario_assert_writer(NEW.escola_id);
          IF current_setting('transaction_isolation')<>'read committed'
             OR NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||NEW.escola_id::text,0))
          THEN RAISE EXCEPTION 'HORARIO_RETRY: recarregue e tente novamente' USING ERRCODE='40001'; END IF;
          PERFORM public.horario_guard_row_lock(NEW.escola_id);
          IF (to_jsonb(NEW)-'curso_matriz_id') IS DISTINCT FROM (to_jsonb(OLD)-'curso_matriz_id')
             OR NOT EXISTS(
               SELECT 1 FROM public.curso_matriz om
               JOIN public.curso_curriculos oc ON oc.id=om.curso_curriculo_id AND oc.escola_id=om.escola_id AND oc.status='archived'
               JOIN public.curso_matriz nm ON nm.id=NEW.curso_matriz_id AND nm.escola_id=om.escola_id AND nm.ativo
               JOIN public.curso_curriculos nc ON nc.id=nm.curso_curriculo_id AND nc.escola_id=nm.escola_id AND nc.status='published'
                 AND nc.ano_letivo_id=oc.ano_letivo_id AND nc.curso_id=oc.curso_id AND nc.classe_id IS NOT DISTINCT FROM oc.classe_id
               JOIN public.turmas t ON t.id=NEW.turma_id AND t.escola_id=NEW.escola_id AND t.curso_id=nm.curso_id
                 AND t.classe_id=nm.classe_id AND t.ano_letivo_id=nc.ano_letivo_id AND t.session_id=nc.ano_letivo_id
               JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ativo
               WHERE om.id=OLD.curso_matriz_id AND om.escola_id=NEW.escola_id
                 AND om.disciplina_id=nm.disciplina_id AND om.curso_id=nm.curso_id AND om.classe_id=nm.classe_id
                 AND (to_jsonb(om)-ARRAY['id','curso_curriculo_id','created_at','ordem'])=(to_jsonb(nm)-ARRAY['id','curso_curriculo_id','created_at','ordem'])
                 AND NOT EXISTS(SELECT 1 FROM public.turma_disciplinas td WHERE td.escola_id=NEW.escola_id AND td.turma_id=NEW.turma_id AND td.curso_matriz_id=nm.id AND td.id<>OLD.id)
                 AND NOT EXISTS(
                   SELECT 1 FROM public.curso_matriz alt
                   JOIN public.curso_curriculos ac ON ac.id=alt.curso_curriculo_id AND ac.escola_id=alt.escola_id
                     AND ac.ano_letivo_id=nc.ano_letivo_id AND ac.status='published'
                   WHERE alt.escola_id=nm.escola_id AND alt.curso_id=nm.curso_id AND alt.classe_id=nm.classe_id
                     AND alt.disciplina_id=nm.disciplina_id AND alt.ativo AND alt.id<>nm.id
                 )
               FOR SHARE OF om,oc,nm,nc,t,y
             )
          THEN RAISE EXCEPTION 'HORARIO_DOCENTE_IDENTIDADE' USING ERRCODE='23514'; END IF;
          RETURN NEW;
        END IF;
      ELSE
        IF NEW.disciplina_id IS DISTINCT FROM OLD.disciplina_id AND (v_old IS NOT NULL OR v_new IS NOT NULL)
        THEN RAISE EXCEPTION 'HORARIO_DOCENTE_IDENTIDADE' USING ERRCODE='23514'; END IF;
      END IF;
    END IF;
    IF TG_TABLE_NAME='turma_disciplinas' THEN v_matriz:=NEW.curso_matriz_id; ELSE v_subject:=NEW.disciplina_id; END IF;
  END IF;
  IF v_old IS NULL AND v_new IS NULL THEN
    IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
  END IF;
  -- Historical and unpublished curriculum data are never rewritten by sync.
  SELECT t.ano_letivo_id INTO v_year FROM public.turmas t
    JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ativo
    WHERE t.id=v_turma AND t.escola_id=v_escola AND t.session_id=y.id AND t.status_validacao='ativo';
  IF NOT FOUND THEN IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW; END IF;
  IF v_matriz IS NOT NULL THEN
    SELECT cm.disciplina_id INTO v_subject FROM public.curso_matriz cm
    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.ano_letivo_id=v_year AND cc.status='published'
    JOIN public.turmas t ON t.id=v_turma AND t.escola_id=cm.escola_id AND t.curso_id=cm.curso_id AND t.classe_id=cm.classe_id
    WHERE cm.id=v_matriz AND cm.escola_id=v_escola AND cm.ativo;
  END IF;
  IF v_subject IS NULL THEN IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW; END IF;
  -- DB operators doing offline maintenance must use the explicit service
  -- execution context if they intend this application workflow.
  IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND klasse_private.pedagogical_domain_restricted(v_escola) THEN
    IF v_old IS NOT NULL AND v_new IS DISTINCT FROM v_old THEN
      PERFORM klasse_private.assert_pedagogical_assignment_change(v_escola,v_turma,v_subject,
        CASE WHEN v_new IS NULL THEN 'teachers.remove' ELSE 'teachers.replace' END);
    END IF;
    IF NOT klasse_private.pedagogical_assignment_allowed(v_escola,v_turma,v_year)
      OR EXISTS(SELECT 1 FROM public.quadro_horarios q JOIN public.horario_versoes hv
       ON hv.id=q.versao_id AND hv.escola_id=q.escola_id AND hv.turma_id=q.turma_id
       WHERE q.escola_id=v_escola AND q.turma_id=v_turma AND q.disciplina_id=v_subject AND (hv.status='draft' OR (hv.status='publicada' AND NOT coalesce((public.klasse_institutional_membership_authority(v_escola)->'capabilities') ? 'schedules.sync_assignments',false))))
    THEN RAISE EXCEPTION 'PEDAGOGICAL_ASSIGNMENT_SYNC_REQUIRED' USING ERRCODE='42501'; END IF;
  ELSE
    PERFORM public.horario_assert_writer(v_escola);
  END IF;
  IF current_setting('transaction_isolation')<>'read committed'
     OR NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||v_escola::text,0))
  THEN RAISE EXCEPTION 'HORARIO_RETRY: recarregue e tente novamente' USING ERRCODE='40001'; END IF;
  PERFORM public.horario_guard_row_lock(v_escola);
  -- If there is no published period yet, the publication guard will derive
  -- the confirmed owner when the first timetable is published.
  IF EXISTS(SELECT 1 FROM public.quadro_horarios q
      JOIN public.horario_versoes hv ON hv.id=q.versao_id AND hv.escola_id=q.escola_id AND hv.turma_id=q.turma_id AND hv.status='publicada'
      WHERE q.escola_id=v_escola AND q.turma_id=v_turma AND q.disciplina_id=v_subject
        AND (q.professor_id IS DISTINCT FROM v_new OR v_old IS DISTINCT FROM v_new)) THEN
    SELECT * INTO v_initial FROM internal.teacher_timetable_owners(v_escola,v_turma,v_subject);
    INSERT INTO internal.teacher_timetable_sync_queue(transaction_id,escola_id,turma_id,disciplina_id,old_canonical,old_legacy,old_canonical_count,old_legacy_count)
    VALUES(txid_current(),v_escola,v_turma,v_subject,v_initial.canonical_owner,v_initial.legacy_owner,v_initial.canonical_count,v_initial.legacy_count)
    ON CONFLICT (transaction_id,escola_id,turma_id,disciplina_id) DO NOTHING;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $function$;
-- In the synthetic fixture the original language transition path is not
-- installed in this job. Fail closed if it is unexpectedly invoked.
CREATE OR REPLACE FUNCTION internal.language_transition_assert_pair_v1(uuid,uuid,uuid)
 RETURNS boolean LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'UNEXPECTED_LANGUAGE_TRANSITION' USING ERRCODE='23514'; END $$;
-- The teacher authorization path is not exercised by an isolated proof.
-- An unexpected legacy call fails closed rather than faking authorization.
CREATE OR REPLACE FUNCTION public.horario_assert_writer(uuid) RETURNS void
 LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'UNEXPECTED_LEGACY_HORARIO_WRITER' USING ERRCODE='42501'; END $$;
DROP TRIGGER IF EXISTS raa_offering_snapshot_guard_v1 ON public.turma_disciplinas;
CREATE TRIGGER raa_offering_snapshot_guard_v1 BEFORE UPDATE ON public.turma_disciplinas
 FOR EACH ROW EXECUTE FUNCTION internal.raa_offering_snapshot_guard_v1();
DROP TRIGGER IF EXISTS trg_00_teacher_timetable_td ON public.turma_disciplinas;
CREATE TRIGGER trg_00_teacher_timetable_td BEFORE UPDATE OF curso_matriz_id,professor_id,escola_id,turma_id ON public.turma_disciplinas
 FOR EACH ROW EXECUTE FUNCTION internal.capture_teacher_timetable_sync();
COMMIT;
