-- DRAFT CANDIDATE ONLY. Requires approved official subject/component manifest.
-- Exact installed raw resolver digest 2026-12-14; the public RLS/scope wrapper
-- and all existing permissions remain untouched. No independent exam writer.
BEGIN;
DO $patch$
DECLARE d text; old_fragment text; new_fragment text;
BEGIN
 SELECT pg_get_functiondef('internal.klasse_raw_resolve_estado_resultado_academico_base(uuid,uuid)'::regprocedure) INTO d;
 IF md5(d) IS DISTINCT FROM 'dc3a74d282c3b275a33c0ab1f84f1a8d'
 THEN RAISE EXCEPTION 'RAA_FINAL_RESOLVER_BASELINE_CHANGED'; END IF;
 old_fragment:='  v_peso_exame numeric;';
 new_fragment:=$s$  v_peso_exame numeric;
  v_raa_snapshot jsonb;
  v_raa_marked boolean := false;
  v_raa_target text;
  v_raa_class integer;
  v_raa_sessions integer;
  v_raa_expected_codes text[];
  v_raa_actual_codes text[];
  v_raa_profile text;$s$;
 IF strpos(d,old_fragment)=0 THEN RAISE EXCEPTION 'RAA_FINAL_PATCH_MISSING'; END IF;
 d:=replace(d,old_fragment,new_fragment);
 old_fragment:='  -- Recurso/extraordinário substitutivo também resolve dependências de';
 new_fragment:=$s$  SELECT td.avaliacao_modelo_snapshot INTO v_raa_snapshot FROM public.turma_disciplinas td
   WHERE td.id=v_turma_disciplina_id AND td.escola_id=v_escola_id AND td.turma_id=v_turma_id;
  v_raa_marked:=coalesce(v_raa_snapshot->'formula' ? 'raa_106_26_periods',false);
  IF v_raa_marked THEN
   v_raa_profile:=v_raa_snapshot->'regras'->>'raa_profile';
   v_raa_class:=nullif(v_regime->>'classe_num','')::integer;
   v_raa_target:=CASE WHEN v_raa_profile='transition' THEN 'not_required' ELSE v_raa_snapshot->'regras'->>'raa_exam_target' END;
   IF (SELECT count(*) FROM public.turma_disciplinas td JOIN public.curso_matriz cm
       ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
       WHERE td.escola_id=v_escola_id AND td.turma_id=v_turma_id
       AND coalesce(td.avaliacao_disciplina_id,cm.avaliacao_disciplina_id,cm.disciplina_id)=p_disciplina_id)<>1
    OR coalesce(v_raa_snapshot->'regras'->>'raa_annex_sha256','') !~ '^[0-9a-f]{64}$'
    OR (v_raa_profile='transition' AND (coalesce(v_regime->>'eh_classe_exame','')<>'false' OR v_raa_class NOT IN (5,7,8,10,11)))
    OR (v_raa_profile='exam_class' AND (coalesce(v_regime->>'eh_classe_exame','')<>'true' OR v_raa_class NOT IN (6,9,12)))
    OR coalesce(v_raa_profile,'') NOT IN ('transition','exam_class')
    OR v_raa_class IS NULL
    OR (v_raa_profile='exam_class' AND (coalesce(v_raa_target,'') NOT IN ('required','not_required')
        OR coalesce(v_raa_snapshot->'regras'->>'raa_exam_scope_sha256','') !~ '^[0-9a-f]{64}$'))
   THEN RETURN jsonb_build_object('status','pendente_formula','positivo',NULL,'cor',NULL,'nota',NULL,'regime',v_regime,'motivo','raa_exam_scope_not_certified'); END IF;
   IF v_raa_target='required' THEN
    IF jsonb_typeof(v_raa_snapshot->'regras'->'raa_exam_component_codes') IS DISTINCT FROM 'array'
    THEN RETURN jsonb_build_object('status','pendente_formula','positivo',NULL,'cor',NULL,'nota',NULL,'regime',v_regime,'motivo','raa_exam_components_not_certified'); END IF;
    SELECT array_agg(x ORDER BY x) INTO v_raa_expected_codes FROM jsonb_array_elements_text(v_raa_snapshot->'regras'->'raa_exam_component_codes') x;
    IF coalesce(cardinality(v_raa_expected_codes),0)=0 OR array_position(v_raa_expected_codes,NULL) IS NOT NULL
       OR (SELECT count(DISTINCT x) FROM unnest(v_raa_expected_codes) x)<>cardinality(v_raa_expected_codes)
    THEN RETURN jsonb_build_object('status','pendente_formula','positivo',NULL,'cor',NULL,'nota',NULL,'regime',v_regime,'motivo','raa_exam_components_not_certified'); END IF;
   END IF;
  END IF;
  -- Recurso/extraordinário substitutivo também resolve dependências de$s$;
 IF strpos(d,old_fragment)=0 THEN RAISE EXCEPTION 'RAA_FINAL_PATCH_MISSING'; END IF;
 d:=replace(d,old_fragment,new_fragment);
 old_fragment:=$s$  IF COALESCE((v_regime->>'eh_classe_exame')::boolean, false) THEN
    SELECT es.id, es.tipo$s$;
 new_fragment:=$s$  IF COALESCE((v_regime->>'eh_classe_exame')::boolean, false) AND (NOT v_raa_marked OR v_raa_target='required') THEN
    IF v_raa_marked THEN
     -- A session must have an exact regular target for this enrolment and
     -- offering. Multiple published target sessions require explicit ratification.
     SELECT count(*) INTO v_raa_sessions FROM public.exame_sessoes es
     WHERE es.escola_id=v_escola_id AND es.turma_id=v_turma_id AND es.ano_letivo_id=v_ano_letivo_id
      AND es.tipo='exame_nacional' AND es.estado IN ('publicada','encerrada')
      AND es.dependencia_id IS NULL AND es.pap_matricula_id IS NULL
      AND EXISTS(SELECT 1 FROM public.exame_resultados er WHERE er.escola_id=v_escola_id
       AND er.exame_sessao_id=es.id AND er.matricula_id=p_matricula_id AND er.turma_disciplina_id=v_turma_disciplina_id
       AND er.dependencia_id IS NULL AND coalesce(er.alvo_pap,false)=false);
     IF v_raa_sessions<>1 THEN RETURN jsonb_build_object('status','pendente_formula','positivo',NULL,'cor',NULL,'nota',NULL,
      'regime',v_regime,'motivo',CASE WHEN v_raa_sessions=0 THEN 'exame_sem_sessao' ELSE 'raa_exam_session_ambiguous' END); END IF;
    END IF;
    SELECT es.id, es.tipo$s$;
 IF strpos(d,old_fragment)=0 THEN RAISE EXCEPTION 'RAA_FINAL_PATCH_MISSING'; END IF;
 d:=replace(d,old_fragment,new_fragment);
 old_fragment:=$s$      AND es.tipo = 'exame_nacional'
    ORDER BY CASE es.tipo$s$;
 new_fragment:=$s$      AND es.tipo = 'exame_nacional'
      AND (NOT v_raa_marked OR (es.dependencia_id IS NULL AND es.pap_matricula_id IS NULL
        AND EXISTS(SELECT 1 FROM public.exame_resultados er WHERE er.escola_id=v_escola_id
         AND er.exame_sessao_id=es.id AND er.matricula_id=p_matricula_id AND er.turma_disciplina_id=v_turma_disciplina_id
         AND er.dependencia_id IS NULL AND coalesce(er.alvo_pap,false)=false)))
    ORDER BY CASE es.tipo$s$;
 IF strpos(d,old_fragment)=0 THEN RAISE EXCEPTION 'RAA_FINAL_PATCH_MISSING'; END IF;
 d:=replace(d,old_fragment,new_fragment);
 old_fragment:=$s$    IF v_exame_tipo IN ('recurso', 'extraordinario') THEN
      v_nota_final := v_exame_nota;$s$;
 new_fragment:=$s$    IF v_raa_marked THEN
     SELECT array_agg(ec.codigo ORDER BY ec.codigo) INTO v_raa_actual_codes FROM public.exame_componentes ec
      WHERE ec.escola_id=v_escola_id AND ec.exame_sessao_id=v_exame_sessao_id;
     IF v_raa_actual_codes IS DISTINCT FROM v_raa_expected_codes
      OR EXISTS(SELECT 1 FROM public.exame_componentes ec WHERE ec.escola_id=v_escola_id AND ec.exame_sessao_id=v_exame_sessao_id
       AND (ec.peso IS NULL OR ec.peso<=0 OR ec.nota_max IS DISTINCT FROM CASE WHEN v_raa_class=6 THEN 10 ELSE 20 END))
      OR (SELECT count(DISTINCT ec.peso) FROM public.exame_componentes ec WHERE ec.escola_id=v_escola_id AND ec.exame_sessao_id=v_exame_sessao_id)<>1
     THEN RETURN jsonb_build_object('status','pendente_formula','positivo',NULL,'cor',NULL,'nota',NULL,'regime',v_regime,'motivo','raa_exam_component_contract_mismatch'); END IF;
     v_nota_final:=internal.raa_general_exam_final_from_percurso_v1(v_raa_class,v_nota,v_raa_target,v_exame_nota,v_exame_componentes,v_exame_componentes_completos);
     IF v_nota_final IS NULL THEN RETURN jsonb_build_object('status','pendente_formula','positivo',NULL,'cor',NULL,'nota',NULL,'regime',v_regime,'motivo','raa_exam_result_incomplete'); END IF;
    ELSIF v_exame_tipo IN ('recurso', 'extraordinario') THEN
      v_nota_final := v_exame_nota;$s$;
 IF strpos(d,old_fragment)=0 THEN RAISE EXCEPTION 'RAA_FINAL_PATCH_MISSING'; END IF;
 d:=replace(d,old_fragment,new_fragment);
 -- Existing legacy substitution and result semantics are retained; only marked
 -- official numerical classifications use integer rounding.
 old_fragment:='    v_nota_final := round(v_nota_final, 1);';
 new_fragment:='    v_nota_final := round(v_nota_final, CASE WHEN v_raa_marked THEN 0 ELSE 1 END);';
 IF strpos(d,old_fragment)=0 THEN RAISE EXCEPTION 'RAA_FINAL_PATCH_MISSING'; END IF;
 d:=replace(d,old_fragment,new_fragment);
 old_fragment:='    v_nota_final := round(v_exame_nota, 1);';
 new_fragment:='    v_nota_final := round(v_exame_nota, CASE WHEN v_raa_marked THEN 0 ELSE 1 END);';
 IF strpos(d,old_fragment)=0 THEN RAISE EXCEPTION 'RAA_FINAL_PATCH_MISSING'; END IF;
 d:=replace(d,old_fragment,new_fragment);
 EXECUTE d;
END $patch$;
COMMIT;
