-- Forward-only candidate. Neither replay history nor activate technical assessment policies.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $guard$
BEGIN
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('klasse_private.pedagogical_grade_entry_context(uuid,uuid,uuid,uuid,uuid,integer,boolean)')) IS DISTINCT FROM '3e02d250d571d2a6b5ff91395d2ce3af'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('klasse_private.pedagogical_grade_entry_read(uuid,text,jsonb)')) IS DISTINCT FROM 'f8cb36cd7ada54d610a4dccff27a4b9f'
 THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_GRID_CONTRACT_DRIFT'; END IF;
END;
$guard$;

-- Shared preflight, evaluated only inside the existing scoped reader/writer.
CREATE FUNCTION klasse_private.pedagogical_grade_grid_block_reason_v1(p_regime jsonb)
RETURNS text LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path TO ''
AS $gate$
  SELECT CASE
    WHEN p_regime IS NULL OR p_regime->>'subsistema'='por_confirmar' THEN 'regime_unresolved'
    WHEN p_regime->>'subsistema'='tecnico_profissional' AND p_regime->>'codigo_regime'='tecnico_regime_por_confirmar' THEN 'technical_curriculum_unresolved'
    WHEN p_regime->>'subsistema'='tecnico_profissional' OR p_regime->>'politica_academica'='pendente_homologacao_tecnica' THEN 'technical_grid_unavailable'
    WHEN p_regime->>'escala'='qualitativa' THEN 'qualitative_grid_unavailable'
    ELSE NULL END
$gate$;
REVOKE ALL ON FUNCTION klasse_private.pedagogical_grade_grid_block_reason_v1(jsonb) FROM PUBLIC,anon,authenticated,service_role;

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
 IF klasse_private.pedagogical_grade_grid_block_reason_v1(v_regime) IS NOT NULL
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
END $function$;
CREATE OR REPLACE FUNCTION klasse_private.pedagogical_grade_entry_read(p_school uuid, p_mode text, p_filters jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE v_matricula uuid; v_year uuid; v_turma uuid; v_subject uuid; v_offering uuid; v_term integer; v_offset integer; v_ctx jsonb; v_items jsonb; v_periods jsonb; v_more boolean; v_block_reason text;
BEGIN
 IF NOT klasse_private.has_academic_capability(p_school,'grades.write') THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_WRITE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p_filters) IS DISTINCT FROM 'object' OR EXISTS(SELECT 1 FROM jsonb_each(p_filters) f WHERE f.key NOT IN ('year','turma','subject','offering','term','offset','matricula') OR CASE WHEN f.key IN ('term','offset') THEN jsonb_typeof(f.value)<>'number' ELSE jsonb_typeof(f.value)<>'string' END)
 THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_FILTER_INVALID' USING ERRCODE='22023'; END IF;
 v_year:=(p_filters->>'year')::uuid;v_turma:=(p_filters->>'turma')::uuid;v_subject:=(p_filters->>'subject')::uuid;v_offering:=(p_filters->>'offering')::uuid;
 v_term:=(p_filters->>'term')::integer;v_offset:=coalesce((p_filters->>'offset')::integer,0);
 v_matricula:=(p_filters->>'matricula')::uuid;
 IF v_matricula IS NOT NULL AND (p_mode IS DISTINCT FROM 'entry_roster' OR v_offset<>0)
 THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_FILTER_INVALID' USING ERRCODE='22023'; END IF;
 IF v_offset NOT BETWEEN 0 AND 10000 OR NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.escola_id=p_school AND y.id=v_year AND y.ativo AND y.arquivado_em IS NULL)
 THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_SCOPE' USING ERRCODE='42501'; END IF;
 IF p_mode='entry_classes' THEN
  WITH r AS (SELECT t.id,t.nome,t.turno,c.nome AS curso_nome,row_number() OVER(ORDER BY t.nome,t.id) rn FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id LEFT JOIN public.cursos c ON c.id=t.curso_id AND c.escola_id=t.escola_id WHERE t.escola_id=p_school AND t.session_id=v_year AND t.ano_letivo_id=y.id AND t.ano_letivo=y.ano AND t.status_validacao='ativo' AND cc_security.allowed_turma(p_school,t.id,t.ano_letivo) ORDER BY t.nome,t.id LIMIT 101 OFFSET v_offset)
  SELECT coalesce(jsonb_agg(to_jsonb(r)-'rn' ORDER BY rn) FILTER(WHERE rn<=v_offset+100),'[]'::jsonb),count(*)>100 INTO v_items,v_more FROM r;
  RETURN jsonb_build_object('items',v_items,'has_more',v_more,'ano_letivo_id',v_year);
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id WHERE t.escola_id=p_school AND t.id=v_turma AND t.session_id=v_year AND t.ano_letivo_id=y.id AND t.ano_letivo=y.ano AND t.status_validacao='ativo' AND cc_security.allowed_turma(p_school,t.id,t.ano_letivo))
 THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_SCOPE' USING ERRCODE='42501'; END IF;
 IF p_mode='entry_subjects' THEN
  v_block_reason:=klasse_private.pedagogical_grade_grid_block_reason_v1(public.resolve_regime_academico(v_turma));
  IF v_block_reason IS NOT NULL THEN
    RETURN jsonb_build_object('items','[]'::jsonb,'periodos','[]'::jsonb,'entry_unavailable',v_block_reason);
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',td.id,'disciplina',jsonb_build_object('id',d.id,'nome',d.nome),'meta',jsonb_build_object('periodos_ativos',td.periodos_ativos)) ORDER BY d.nome,td.id),'[]'::jsonb) INTO v_items
  FROM public.turmas t JOIN public.turma_disciplinas td ON td.turma_id=t.id AND td.escola_id=t.escola_id
   JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.ativo AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
   JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.ano_letivo_id=v_year AND cc.status='published'
   JOIN public.disciplinas_catalogo d ON d.id=cm.disciplina_id AND d.escola_id=cm.escola_id
  WHERE t.id=v_turma AND t.escola_id=p_school AND t.session_id=v_year;
  IF jsonb_array_length(v_items)>200 OR EXISTS(SELECT 1 FROM jsonb_array_elements(v_items) e GROUP BY e->'disciplina'->>'id' HAVING count(*)>1) THEN RAISE EXCEPTION 'GRADE_DISCIPLINE_AMBIGUOUS' USING ERRCODE='23514'; END IF;
  SELECT jsonb_agg(jsonb_build_object('id',p.id,'numero',p.numero) ORDER BY p.numero) INTO v_periods FROM public.periodos_letivos p WHERE p.escola_id=p_school AND p.ano_letivo_id=v_year AND p.tipo='TRIMESTRE' AND p.offering_id IS NULL;
  IF jsonb_array_length(v_periods) IS DISTINCT FROM 3 THEN RAISE EXCEPTION 'GRADE_PERIOD_UNRESOLVED' USING ERRCODE='23514'; END IF;
  RETURN jsonb_build_object('items',v_items,'periodos',v_periods);
 END IF;
 IF p_mode IS DISTINCT FROM 'entry_roster' THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_FILTER_INVALID' USING ERRCODE='22023'; END IF;
 v_ctx:=klasse_private.pedagogical_grade_entry_context(p_school,v_year,v_turma,v_subject,v_offering,v_term,false);
 IF EXISTS(SELECT 1 FROM public.matriculas m WHERE m.escola_id=p_school AND m.turma_id=v_turma AND m.session_id=v_year AND m.ativo GROUP BY m.aluno_id HAVING count(*)>1) THEN RAISE EXCEPTION 'GRADE_ENROLLMENT_AMBIGUOUS' USING ERRCODE='23514'; END IF;
 WITH roster AS (
  SELECT m.id,m.aluno_id,al.nome,m.numero_chamada
  FROM public.matriculas m JOIN public.alunos al ON al.id=m.aluno_id AND al.escola_id=m.escola_id
  WHERE m.escola_id=p_school AND m.turma_id=v_turma AND m.session_id=v_year AND m.ativo IS TRUE AND al.deleted_at IS NULL
    AND (v_matricula IS NULL OR m.id=v_matricula)
    AND cc_security.allowed_aluno(p_school,al.id) AND internal.matricula_curricular_eligible_v1(p_school,m.id,v_offering)
  ORDER BY m.numero_chamada NULLS LAST,m.id LIMIT 51 OFFSET v_offset
 ), projected AS (
  SELECT r.*,row_number() OVER(ORDER BY r.numero_chamada NULLS LAST,r.id) rn,
   marks.versions,coalesce(marks.is_isento,false) is_isento
  FROM roster r CROSS JOIN LATERAL (
   SELECT jsonb_object_agg(c.key,CASE WHEN n.id IS NULL THEN 'null'::jsonb ELSE jsonb_build_object('id',n.id,'updated_at',n.updated_at,'valor',n.valor,'is_isento',n.is_isento) END) versions,
    bool_or(n.is_isento) is_isento
   FROM jsonb_each_text(v_ctx->'codes') c
   LEFT JOIN public.avaliacoes av ON av.escola_id=p_school AND av.turma_disciplina_id=v_offering AND av.ano_letivo=(v_ctx->>'ano')::integer AND av.trimestre=v_term AND av.tipo=c.value
   LEFT JOIN public.notas n ON n.escola_id=p_school AND n.matricula_id=r.id AND n.avaliacao_id=av.id
  ) marks
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('aluno_id',r.aluno_id,'matricula_id',r.id,'nome',r.nome,'numero_chamada',r.numero_chamada,
 'mac',r.versions->'MAC'->'valor','npp',r.versions->'NPP'->'valor','npt',r.versions->'NPT'->'valor','is_isento',r.is_isento,'versions',r.versions) ORDER BY rn) FILTER(WHERE rn<=50),'[]'::jsonb),count(*)>50 INTO v_items,v_more FROM projected r;
 RETURN jsonb_build_object('items',v_items,'has_more',v_more,'meta',v_ctx-ARRAY['ano','period']);
END $function$;
COMMIT;
