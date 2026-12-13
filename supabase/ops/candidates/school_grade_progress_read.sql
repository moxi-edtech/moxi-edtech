-- Forward-only aggregate academic read. No replacement of the grade writer,
-- completion rows, official results, existing grants or RLS policies.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $guard$
BEGIN
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.concluir_pauta_trimestral(uuid,uuid,uuid)')) IS DISTINCT FROM 'ad7b3c46843a1bd7cbebfbdf39a3ee4c'
 OR to_regprocedure('public.school_grade_progress_v1(uuid,uuid,uuid,text,text,integer)') IS NOT NULL
 OR to_regprocedure('klasse_private.school_grade_progress_v1(uuid,uuid,uuid,text,text,integer)') IS NOT NULL
 OR to_regprocedure('public.school_grade_progress_v1(uuid,uuid,uuid,text,text,integer,uuid)') IS NOT NULL
 OR to_regprocedure('klasse_private.school_grade_progress_v1(uuid,uuid,uuid,text,text,integer,uuid)') IS NOT NULL
 OR to_regprocedure('internal.matricula_curricular_eligible_v1(uuid,uuid,uuid)') IS NULL
 OR to_regprocedure('klasse_private.pedagogical_grade_allowed(uuid,text)') IS NULL
 OR to_regprocedure('cc_security.allowed_turma(uuid,uuid,integer)') IS NULL
 OR to_regprocedure('cc_security.allowed_aluno(uuid,uuid)') IS NULL
 THEN RAISE EXCEPTION 'SCHOOL_GRADE_PROGRESS_BASELINE_CHANGED'; END IF;
END $guard$;
-- Internal model resolver follows the attested conclusion writer exactly.
CREATE FUNCTION klasse_private.school_grade_required_components(p_escola_id uuid,p_turma_disciplina_id uuid)
RETURNS text[] LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $model$
DECLARE v_ctx record; v_cfg jsonb; v_cfg_model text; v_comp jsonb; v_formula jsonb; v_model_components jsonb;
 v_model_type text; v_model_id uuid; v_override_id uuid; v_required text[];
BEGIN
 SELECT t.curso_id,t.classe_id,cm.avaliacao_mode,cm.avaliacao_modelo_id,cm.avaliacao_disciplina_id INTO v_ctx
 FROM public.turma_disciplinas td JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
 JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
 WHERE td.escola_id=p_escola_id AND td.id=p_turma_disciplina_id;
 IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT c.avaliacao_config, c.modelo_avaliacao
  INTO v_cfg, v_cfg_model
  FROM public.configuracoes_escola c WHERE c.escola_id = p_escola_id;

  v_comp := coalesce(v_cfg,'[]'::jsonb);
  IF jsonb_typeof(v_comp) = 'object' THEN v_comp := v_comp->'componentes'; END IF;
  IF jsonb_typeof(v_comp) IS DISTINCT FROM 'array' THEN v_comp := '[]'::jsonb; END IF;

  IF jsonb_array_length(v_comp) = 0 THEN
    SELECT m.id INTO v_model_id
      FROM public.modelos_avaliacao m
      WHERE m.escola_id = p_escola_id AND m.curso_id = v_ctx.curso_id AND m.tipo = 'trimestral' AND m.is_default
      ORDER BY m.updated_at DESC LIMIT 1;
    IF v_model_id IS NULL AND v_cfg_model IS NOT NULL THEN
      SELECT m.id INTO v_model_id
      FROM public.modelos_avaliacao m
      WHERE m.escola_id = p_escola_id
        AND m.curso_id IS NULL AND m.tipo = 'trimestral' AND (m.id::text = v_cfg_model OR m.nome = v_cfg_model)
      ORDER BY m.updated_at DESC LIMIT 1;
    END IF;
    IF v_model_id IS NULL THEN
      SELECT m.id INTO v_model_id
      FROM public.modelos_avaliacao m
      WHERE m.escola_id = p_escola_id AND m.curso_id IS NULL AND m.tipo = 'trimestral' AND m.is_default
      ORDER BY m.updated_at DESC LIMIT 1;
    END IF;
  END IF;

  IF v_ctx.avaliacao_mode = 'custom' AND v_ctx.avaliacao_modelo_id IS NOT NULL THEN
    SELECT m.id INTO v_override_id FROM public.modelos_avaliacao m
      WHERE m.id = v_ctx.avaliacao_modelo_id AND m.escola_id = p_escola_id;
  ELSIF v_ctx.avaliacao_mode = 'inherit_disciplina'
        AND v_ctx.avaliacao_disciplina_id IS NOT NULL THEN
    SELECT cm.avaliacao_modelo_id INTO v_override_id
    FROM public.curso_matriz cm
    WHERE cm.escola_id = p_escola_id AND cm.curso_id = v_ctx.curso_id
      AND cm.classe_id = v_ctx.classe_id
      AND cm.disciplina_id = v_ctx.avaliacao_disciplina_id AND cm.ativo
    LIMIT 1;
    IF NOT EXISTS (
      SELECT 1 FROM public.modelos_avaliacao m
      WHERE m.id = v_override_id AND m.escola_id = p_escola_id
    ) THEN v_override_id := NULL; END IF;
  END IF;

  IF v_override_id IS NOT NULL THEN v_model_id := v_override_id; END IF;

  IF v_model_id IS NOT NULL THEN
    SELECT m.componentes, m.formula, m.tipo INTO v_model_components,v_formula,v_model_type
    FROM public.modelos_avaliacao m WHERE m.id = v_model_id AND m.escola_id = p_escola_id;
    IF v_model_type <> 'trimestral' THEN
      RETURN NULL;
    END IF;
    v_comp := CASE
      WHEN jsonb_typeof(v_formula->'componentes') = 'array' THEN v_formula->'componentes'
      WHEN jsonb_typeof(v_formula->'components') = 'array' THEN v_formula->'components'
      WHEN jsonb_typeof(v_model_components) = 'array' THEN v_model_components
      WHEN jsonb_typeof(v_model_components->'componentes') = 'array' THEN v_model_components->'componentes'
      ELSE '[]'::jsonb
    END;
  END IF;

  SELECT array_agg(DISTINCT upper(trim(e->>'code')))
  INTO v_required
  FROM jsonb_array_elements(v_comp) e
  WHERE nullif(trim(e->>'code'),'') IS NOT NULL
    AND coalesce(e->>'ativo','true') <> 'false';


 RETURN v_required;
END $model$;
REVOKE ALL ON FUNCTION klasse_private.school_grade_required_components(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Narrow private projection of aggregate counts only. The raw student privacy
-- fence stays in place. No student names, grades, identifiers or financial data.
CREATE FUNCTION klasse_private.school_grade_progress_v1(p_school uuid,p_year uuid,p_period uuid,p_q text,p_state text,p_offset integer,p_teacher uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $read$
DECLARE a jsonb; role_name text; term integer; year_number integer; result jsonb;
BEGIN
 IF auth.uid() IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM true
 OR p_school IS DISTINCT FROM public.current_tenant_escola_id()
 THEN RAISE EXCEPTION 'SCHOOL_GRADE_PROGRESS_DENIED' USING ERRCODE='42501'; END IF;
 a:=public.klasse_institutional_membership_authority(p_school); role_name:=a->>'membership_role';
 IF a->>'user_id' IS DISTINCT FROM auth.uid()::text OR a->>'school_id' IS DISTINCT FROM p_school::text
 OR NOT coalesce(CASE WHEN role_name='diretor_pedagogico' THEN a->'capabilities' ? 'grades.read' AND klasse_private.pedagogical_grade_allowed(p_school,'grades.read')
 ELSE role_name IN ('admin_financeiro','admin','admin_escola','diretor','secretaria','admin_secretaria','admin_secretario','staff_admin') END,false)
 THEN RAISE EXCEPTION 'SCHOOL_GRADE_PROGRESS_DENIED' USING ERRCODE='42501'; END IF;
 IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 OR p_q IS NULL OR length(p_q)>100
 OR p_state IS NULL OR p_state NOT IN ('todos','concluida','por_concluir','notas_pendentes','sem_alunos','indisponivel')
 THEN RAISE EXCEPTION 'SCHOOL_GRADE_PROGRESS_INVALID' USING ERRCODE='22023'; END IF;
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.concluir_pauta_trimestral(uuid,uuid,uuid)')) IS DISTINCT FROM 'ad7b3c46843a1bd7cbebfbdf39a3ee4c'
 THEN RAISE EXCEPTION 'SCHOOL_GRADE_PROGRESS_CONTRACT_CHANGED' USING ERRCODE='55000'; END IF;
 SELECT y.ano,p.numero INTO year_number,term
 FROM public.anos_letivos y JOIN public.periodos_letivos p ON p.ano_letivo_id=y.id AND p.escola_id=y.escola_id
 WHERE y.id=p_year AND y.escola_id=p_school AND y.ativo AND y.arquivado_em IS NULL
 AND p.id=p_period AND p.tipo::text='TRIMESTRE' AND p.offering_id IS NULL AND p.numero BETWEEN 1 AND 3;
 IF NOT FOUND OR (SELECT count(*) FROM public.periodos_letivos p WHERE p.escola_id=p_school AND p.ano_letivo_id=p_year AND p.tipo::text='TRIMESTRE' AND p.offering_id IS NULL AND p.numero=term)<>1
 THEN RAISE EXCEPTION 'SCHOOL_GRADE_PERIOD_DENIED' USING ERRCODE='42501'; END IF;
 WITH offerings AS MATERIALIZED (
  SELECT td.id,td.turma_id,t.nome AS turma_nome,t.turno,cm.disciplina_id,dc.nome AS disciplina_nome,td.professor_id,pr.nome AS professor_nome,
   pc.id AS conclusao_id,pc.concluido_em,pc.total_alunos AS alunos_concluidos,pc.total_componentes AS componentes_concluidos,
   CASE WHEN pc.id IS NULL THEN klasse_private.school_grade_required_components(p_school,td.id) END AS required,
   (t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND NOT EXISTS(
    SELECT 1 FROM public.pautas_oficiais po WHERE po.escola_id=p_school AND po.turma_id=t.id AND po.periodo_letivo_id=p_period AND po.status='SUCCESS')) AS open_class,
   NOT EXISTS(SELECT 1 FROM public.turma_disciplinas other JOIN public.curso_matriz om ON om.id=other.curso_matriz_id AND om.escola_id=other.escola_id
     JOIN public.curso_curriculos oc ON oc.id=om.curso_curriculo_id AND oc.escola_id=om.escola_id
     WHERE other.escola_id=p_school AND other.turma_id=t.id AND other.id<>td.id AND om.disciplina_id=cm.disciplina_id AND om.ativo
       AND oc.ano_letivo_id=p_year AND oc.status='published') AS unique_offering
  FROM public.turma_disciplinas td
  JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id AND t.session_id=p_year AND t.ano_letivo_id=p_year AND t.ano_letivo=year_number
  JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
  JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.ano_letivo_id=p_year
  LEFT JOIN public.disciplinas_catalogo dc ON dc.id=cm.disciplina_id AND dc.escola_id=p_school
  LEFT JOIN public.professores pr ON pr.id=td.professor_id AND pr.escola_id=p_school
  LEFT JOIN public.pauta_conclusoes pc ON pc.escola_id=p_school AND pc.turma_disciplina_id=td.id AND pc.periodo_letivo_id=p_period
  WHERE td.escola_id=p_school AND (p_teacher IS NULL OR td.professor_id=p_teacher) AND cc_security.allowed_turma(p_school,t.id,year_number)
    AND (pc.id IS NOT NULL OR (cm.ativo AND cc.status='published'))
    AND (pc.id IS NOT NULL OR coalesce(array_length(td.periodos_ativos,1),0)=0 OR term=ANY(td.periodos_ativos))
    AND (p_q='' OR strpos(lower(concat_ws(' ',t.nome,t.turno,dc.nome,pr.nome)),lower(p_q))>0)
 ), roster AS MATERIALIZED (
  SELECT o.id,m.id AS matricula_id,m.aluno_id,cc_security.allowed_aluno(p_school,m.aluno_id) AS visible
  FROM offerings o JOIN public.matriculas m ON m.escola_id=p_school AND m.turma_id=o.turma_id AND m.session_id=p_year
  WHERE o.conclusao_id IS NULL AND o.open_class AND o.unique_offering AND m.ativo IS TRUE
    AND internal.matricula_curricular_eligible_v1(p_school,m.id,o.id)
 ), roster_counts AS (
  SELECT id,count(*) AS total,count(DISTINCT aluno_id) AS students,bool_and(visible IS TRUE) AS all_visible FROM roster GROUP BY id
 ), component_counts AS (
  SELECT o.id,required.tipo,count(r.matricula_id) AS total,
   count(r.matricula_id) FILTER(WHERE EXISTS(SELECT 1 FROM public.notas n
     JOIN public.avaliacoes av ON av.id=n.avaliacao_id AND av.escola_id=n.escola_id
     WHERE n.escola_id=p_school AND n.matricula_id=r.matricula_id AND av.turma_disciplina_id=o.id
      AND av.periodo_letivo_id=p_period AND av.trimestre=term
      AND (upper(trim(av.tipo))=required.tipo OR (required.tipo IN ('NPT','PT') AND upper(trim(av.tipo)) IN ('NPT','PT')))
      AND n.valor IS NOT NULL)) AS recorded
  FROM offerings o CROSS JOIN LATERAL unnest(o.required) required(tipo)
  JOIN roster r ON r.id=o.id
  GROUP BY o.id,required.tipo
 ), totals AS (
  SELECT id,sum(total-recorded)::bigint AS missing,sum(total)::bigint AS expected,
   jsonb_agg(jsonb_build_object('tipo',tipo,'total',total,'registadas',recorded,'pendentes',total-recorded) ORDER BY tipo) AS components
  FROM component_counts GROUP BY id
 ), rows AS MATERIALIZED (
  SELECT o.id,o.turma_id,o.turma_nome,o.turno,o.disciplina_id,o.disciplina_nome,o.professor_id,o.professor_nome,o.concluido_em,
   CASE WHEN o.conclusao_id IS NOT NULL THEN 'concluida'
    WHEN o.open_class IS DISTINCT FROM true OR NOT o.unique_offering OR o.required IS NULL OR cardinality(o.required)=0 OR (r.total IS NOT NULL AND (r.total<>r.students OR NOT r.all_visible)) THEN 'indisponivel'
    WHEN coalesce(r.total,0)=0 THEN 'sem_alunos' WHEN x.missing=0 THEN 'por_concluir' ELSE 'notas_pendentes' END AS estado,
   CASE WHEN o.conclusao_id IS NOT NULL THEN NULL
    WHEN o.open_class IS DISTINCT FROM true THEN 'Registo encerrado, turma inactiva ou pauta oficial emitida; sem recálculo.'
    WHEN NOT o.unique_offering THEN 'Oferta curricular ambígua.'
    WHEN o.required IS NULL OR cardinality(o.required)=0 THEN 'Modelo trimestral por configurar.'
    WHEN r.total IS NOT NULL AND (r.total<>r.students OR NOT r.all_visible) THEN 'Lista curricular por reconciliar ou fora do escopo.'
    ELSE NULL END AS motivo,
   CASE WHEN o.conclusao_id IS NOT NULL THEN o.alunos_concluidos::bigint WHEN r.all_visible AND r.total=r.students THEN r.total END AS alunos,
   CASE WHEN o.conclusao_id IS NOT NULL THEN o.alunos_concluidos::bigint*o.componentes_concluidos WHEN o.open_class AND r.all_visible AND r.total=r.students THEN x.expected END AS expected,
   CASE WHEN o.conclusao_id IS NOT NULL THEN NULL WHEN o.open_class AND r.all_visible AND r.total=r.students THEN x.missing END AS missing,
   CASE WHEN o.open_class AND r.all_visible AND r.total=r.students THEN x.components END AS componentes
  FROM offerings o LEFT JOIN roster_counts r ON r.id=o.id LEFT JOIN totals x ON x.id=o.id
 ), filtered AS MATERIALIZED (
  SELECT * FROM rows WHERE p_state='todos' OR estado=p_state
 ), page AS (
  SELECT * FROM filtered ORDER BY turma_nome NULLS LAST,disciplina_nome NULLS LAST,id LIMIT 50 OFFSET p_offset
 )
 SELECT jsonb_build_object('ok',true,'trimestre',term,'ano',year_number,'total',(SELECT count(*) FROM filtered),
   'summary',(SELECT jsonb_build_object('concluida',count(*) FILTER(WHERE estado='concluida'),'por_concluir',count(*) FILTER(WHERE estado='por_concluir'),
     'notas_pendentes',count(*) FILTER(WHERE estado='notas_pendentes'),'sem_alunos',count(*) FILTER(WHERE estado='sem_alunos'),'indisponivel',count(*) FILTER(WHERE estado='indisponivel')) FROM rows),
   'items',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY turma_nome NULLS LAST,disciplina_nome NULLS LAST,id) FROM page p),'[]'::jsonb))
 INTO result;
 RETURN result;
END $read$;
REVOKE ALL ON FUNCTION klasse_private.school_grade_progress_v1(uuid,uuid,uuid,text,text,integer,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.school_grade_progress_v1(uuid,uuid,uuid,text,text,integer,uuid) TO authenticated;
CREATE FUNCTION public.school_grade_progress_v1(p_school uuid,p_year uuid,p_period uuid,p_q text DEFAULT '',p_state text DEFAULT 'todos',p_offset integer DEFAULT 0,p_teacher uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_private.school_grade_progress_v1(p_school,p_year,p_period,p_q,p_state,p_offset,p_teacher)
$$;
REVOKE ALL ON FUNCTION public.school_grade_progress_v1(uuid,uuid,uuid,text,text,integer,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.school_grade_progress_v1(uuid,uuid,uuid,text,text,integer,uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
