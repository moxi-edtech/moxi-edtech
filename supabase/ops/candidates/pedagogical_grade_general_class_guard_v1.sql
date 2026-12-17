-- Incremental, no rollout toggle or replacement of the general grade writer.
BEGIN;
SET LOCAL lock_timeout='3s';
DO $preflight$
BEGIN
 IF md5(pg_get_functiondef('klasse_private.pedagogical_grade_entry_context(uuid,uuid,uuid,uuid,uuid,integer,boolean)'::regprocedure))
 IS DISTINCT FROM 'e10632d013745c922a5d806fb6d77df6'
 THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_CONTEXT_DRIFT'; END IF;
END
$preflight$;
CREATE OR REPLACE FUNCTION klasse_private.pedagogical_grade_entry_context(p_school uuid, p_year uuid, p_turma uuid, p_subject uuid, p_offering uuid, p_term integer, p_write boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE v record; v_period record; v_components jsonb; v_component jsonb; v_key text; v_code text; v_actual text; v_n integer; v_codes jsonb:='{}'; v_weights jsonb:='{}'; v_scale text; v_max integer; v_readonly boolean; v_model text; v_marked boolean; v_required text[]; v_regime jsonb;
BEGIN
 IF NOT coalesce(public.klasse_auth_session_live(),false) OR NOT klasse_private.has_academic_capability(p_school,'grades.write') OR p_year IS NULL OR p_turma IS NULL OR p_subject IS NULL OR p_offering IS NULL OR p_term IS NULL OR p_term NOT BETWEEN 1 AND 3
 THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_WRITE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_write THEN
  PERFORM 1 FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id
   JOIN public.turma_disciplinas td ON td.turma_id=t.id AND td.escola_id=t.escola_id
   JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
   JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
   WHERE t.escola_id=p_school AND t.id=p_turma AND y.id=p_year AND td.id=p_offering AND cm.disciplina_id=p_subject
   FOR SHARE OF t,y,td,cm,cc NOWAIT;
  IF NOT FOUND THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_SCOPE' USING ERRCODE='42501'; END IF;
 END IF;
 SELECT t.status_fecho,t.ano_letivo,td.avaliacao_modelo_snapshot AS snapshot,td.periodos_ativos
 INTO v FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id
  JOIN public.turma_disciplinas td ON td.turma_id=t.id AND td.escola_id=t.escola_id
  JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
   AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.ativo IS TRUE
  JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.ano_letivo_id=y.id AND cc.status='published'
 WHERE t.escola_id=p_school AND t.id=p_turma AND y.id=p_year AND t.ano_letivo_id=y.id AND t.ano_letivo=y.ano
 AND y.ativo IS TRUE AND y.arquivado_em IS NULL AND t.status_validacao='ativo' AND td.id=p_offering AND cm.disciplina_id=p_subject
 AND cc_security.allowed_turma(p_school,t.id,t.ano_letivo)
 AND NOT EXISTS(SELECT 1 FROM public.turma_disciplinas td2 JOIN public.curso_matriz cm2 ON cm2.id=td2.curso_matriz_id AND cm2.escola_id=td2.escola_id AND cm2.ativo IS TRUE AND cm2.curso_id=t.curso_id AND cm2.classe_id=t.classe_id
 JOIN public.curso_curriculos cc2 ON cc2.id=cm2.curso_curriculo_id AND cc2.escola_id=cm2.escola_id AND cc2.status='published' AND cc2.ano_letivo_id=y.id
 WHERE td2.escola_id=p_school AND td2.turma_id=t.id AND td2.id<>td.id AND cm2.disciplina_id=p_subject);
 IF NOT FOUND OR NOT klasse_private.has_academic_capability(p_school,'grades.write') THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_SCOPE' USING ERRCODE='42501'; END IF;
 -- Do not feed a technical/unresolved class into the general grade grid,
 -- even if its legacy snapshot happens to be quarterly.
 v_regime:=public.resolve_regime_academico(p_turma);
 IF v_regime IS NULL OR v_regime->>'politica_academica'='pendente_homologacao_tecnica'
 OR v_regime->>'subsistema' IN ('tecnico_profissional','por_confirmar')
 THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_MODEL_NOT_SUPPORTED' USING ERRCODE='23514'; END IF;
 IF cardinality(v.periodos_ativos)>0 AND NOT p_term=ANY(v.periodos_ativos) THEN RAISE EXCEPTION 'GRADE_DISCIPLINE_INACTIVE_TRIMESTER' USING ERRCODE='23514'; END IF;
 IF v.snapshot->>'tipo' IS DISTINCT FROM 'trimestral' OR v.snapshot->>'version' IS DISTINCT FROM '1' OR coalesce(v.snapshot->>'estado','') NOT IN ('resolvido','configuracao_legada')
 THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_MODEL_NOT_SUPPORTED' USING ERRCODE='23514'; END IF;
 SELECT p.id,p.data_inicio,p.data_fim,p.trava_notas_em,p.offering_id,p.source_template_id,p.source_item_id
 INTO STRICT v_period FROM public.periodos_letivos p WHERE p.escola_id=p_school AND p.ano_letivo_id=p_year AND p.tipo='TRIMESTRE' AND p.numero=p_term AND p.offering_id IS NULL;
 IF v_period.offering_id IS NOT NULL OR v_period.data_inicio IS NULL OR v_period.data_fim IS NULL OR v_period.data_inicio>v_period.data_fim OR (v.ano_letivo>=2026 AND (v_period.source_template_id IS NULL OR v_period.source_item_id IS NULL OR internal.med_class_profile_id(p_school,p_turma,p_year,v_period.id) IS NULL))
 THEN RAISE EXCEPTION 'OFFICIAL_CALENDAR_NOT_RECONCILED' USING ERRCODE='23514'; END IF;
 v_readonly:=v.status_fecho IS DISTINCT FROM 'ABERTO' OR public.academic_grade_window_state(v_period.data_inicio,v_period.data_fim,v_period.trava_notas_em,now()) IS DISTINCT FROM 'current';
 IF p_write AND v_readonly THEN RAISE EXCEPTION 'ACADEMIC_PERIOD_LOCKED' USING ERRCODE='23514'; END IF;
 -- Frozen period rules are authoritative; never use the term-1 fallback for a marked offer.
 v_marked:=coalesce(v.snapshot->'formula' ? 'raa_106_26_periods',false);
 IF v_marked THEN
  v_required:=internal.raa_general_period_components_v1(v.snapshot,p_term);
  IF coalesce(cardinality(v_required),0)=0 THEN RAISE EXCEPTION 'RAA_PERIOD_CONTRACT_INVALID' USING ERRCODE='23514'; END IF;
  v_components:=v.snapshot->'formula'->'raa_106_26_periods'->p_term::text;
  v_model:=CASE WHEN p_term=3 AND v.snapshot->'regras'->>'raa_profile'='exam_class' THEN 'deferred' ELSE 'period' END;
 ELSE
  v_components:=CASE WHEN jsonb_typeof(v.snapshot->'componentes')='array' THEN v.snapshot->'componentes' ELSE v.snapshot->'componentes'->'componentes' END;
  v_model:='legacy';
 END IF;
 IF jsonb_typeof(v_components) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_MODEL_NOT_SUPPORTED' USING ERRCODE='23514'; END IF;
 FOR v_component IN SELECT value FROM jsonb_array_elements(v_components) WHERE coalesce(value->>'ativo','true')<>'false' LOOP
  v_code:=upper(btrim(v_component->>'code')); v_key:=CASE WHEN v_code='PT' THEN 'NPT' ELSE v_code END;
  IF v_key IS NULL OR v_key NOT IN ('MAC','NPP','NPT') OR v_codes ? v_key OR jsonb_typeof(v_component->'peso') IS DISTINCT FROM 'number' OR (v_component->>'peso')::numeric<=0
  THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_MODEL_NOT_SUPPORTED' USING ERRCODE='23514'; END IF;
  IF v_key='NPT' THEN
   SELECT count(*),min(av.tipo) INTO v_n,v_actual FROM public.avaliacoes av WHERE av.escola_id=p_school AND av.turma_disciplina_id=p_offering AND av.ano_letivo=v.ano_letivo AND av.trimestre=p_term AND av.tipo IN ('PT','NPT');
   IF v_n>1 THEN RAISE EXCEPTION 'GRADE_COMPONENT_AMBIGUOUS' USING ERRCODE='23514'; END IF;
   v_code:=coalesce(v_actual,'NPT');
  END IF;
  v_codes:=v_codes||jsonb_build_object(v_key,v_code);v_weights:=v_weights||jsonb_build_object(v_key,(v_component->>'peso')::numeric);
 END LOOP;
 IF v_marked AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(v_codes) k) IS DISTINCT FROM (SELECT array_agg(c ORDER BY c) FROM unnest(v_required) c) THEN RAISE EXCEPTION 'RAA_PERIOD_CONTRACT_INVALID' USING ERRCODE='23514'; END IF;
 IF v_codes='{}'::jsonb THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_MODEL_NOT_SUPPORTED' USING ERRCODE='23514'; END IF;
 v_scale:=v_regime->>'escala';
 v_max:=CASE v_scale WHEN 'quantitativa_primario' THEN 10 WHEN 'quantitativa_secundario' THEN 20 ELSE NULL END;
 IF v_max IS NULL THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_MODEL_NOT_SUPPORTED' USING ERRCODE='23514'; END IF;
 RETURN jsonb_build_object('codes',v_codes,'peso_por_tipo',v_weights,'componentes_ativos',(SELECT jsonb_agg(k ORDER BY k) FROM jsonb_object_keys(v_codes) k),'nota_maxima',v_max,'nota_corte',v_max/2,'escala',v_scale,'media_modo',v_model,'read_only',v_readonly,'ano',v.ano_letivo,'period',v_period.id);
END $function$
;
COMMIT;
