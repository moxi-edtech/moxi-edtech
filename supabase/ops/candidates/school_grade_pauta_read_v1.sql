-- Incremental read contract for the institutional grade-progress consultation.
-- No raw-table grants or policy changes. Apply before the #844 web consumer.
BEGIN;
CREATE FUNCTION klasse_private.school_grade_pauta_read_v1(
  p_school uuid,p_year uuid,p_turma uuid,p_subject uuid,p_offering uuid,p_term integer,p_all_terms boolean DEFAULT false
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $pauta$
DECLARE a jsonb; role_name text; year_number integer; period_id uuid; roster jsonb; marks jsonb; pupil_count integer; visible_count integer; distinct_pupils integer;
BEGIN
  IF auth.uid() IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM true
     OR p_school IS NULL OR p_school IS DISTINCT FROM public.current_tenant_escola_id()
  THEN RAISE EXCEPTION 'SCHOOL_GRADE_PAUTA_DENIED' USING ERRCODE='42501'; END IF;
  a:=public.klasse_institutional_membership_authority(p_school);role_name:=a->>'membership_role';
  IF a->>'user_id' IS DISTINCT FROM auth.uid()::text OR a->>'school_id' IS DISTINCT FROM p_school::text
     OR NOT coalesce(CASE WHEN role_name='diretor_pedagogico' THEN a->'capabilities' ? 'grades.read' AND klasse_private.pedagogical_grade_allowed(p_school,'grades.read')
       ELSE role_name IN ('admin_financeiro','admin','admin_escola','diretor','secretaria','admin_secretaria','admin_secretario','staff_admin') END,false)
  THEN RAISE EXCEPTION 'SCHOOL_GRADE_PAUTA_DENIED' USING ERRCODE='42501'; END IF;
  IF p_year IS NULL OR p_turma IS NULL OR p_subject IS NULL OR p_offering IS NULL OR p_term IS NULL OR p_term NOT BETWEEN 1 AND 3 OR p_all_terms IS NULL
  THEN RAISE EXCEPTION 'SCHOOL_GRADE_PAUTA_INVALID' USING ERRCODE='22023'; END IF;

  SELECT y.ano,p.id INTO STRICT year_number,period_id
    FROM public.anos_letivos y JOIN public.periodos_letivos p ON p.escola_id=y.escola_id AND p.ano_letivo_id=y.id
    WHERE y.escola_id=p_school AND y.id=p_year AND y.ativo AND y.arquivado_em IS NULL
      AND p.tipo::text='TRIMESTRE' AND p.offering_id IS NULL AND p.numero=p_term;
  IF p_all_terms AND EXISTS(SELECT 1 FROM public.periodos_letivos pe WHERE pe.escola_id=p_school AND pe.ano_letivo_id=p_year
      AND pe.tipo::text='TRIMESTRE' AND pe.offering_id IS NULL AND pe.numero BETWEEN 1 AND 3 GROUP BY pe.numero HAVING count(*)>1)
  THEN RAISE EXCEPTION 'SCHOOL_GRADE_PAUTA_PERIOD_UNRESOLVED' USING ERRCODE='23514'; END IF;
  IF NOT EXISTS(
    SELECT 1 FROM public.turmas t JOIN public.turma_disciplinas td ON td.escola_id=t.escola_id AND td.turma_id=t.id
    JOIN public.curso_matriz cm ON cm.escola_id=td.escola_id AND cm.id=td.curso_matriz_id AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
    JOIN public.curso_curriculos cc ON cc.escola_id=cm.escola_id AND cc.id=cm.curso_curriculo_id AND cc.ano_letivo_id=p_year
    WHERE t.escola_id=p_school AND t.id=p_turma AND t.session_id=p_year AND t.ano_letivo_id=p_year AND t.ano_letivo=year_number
      AND td.id=p_offering AND cm.disciplina_id=p_subject AND cc_security.allowed_turma(p_school,t.id,year_number)
      AND ((cm.ativo AND cc.status='published' AND (coalesce(cardinality(td.periodos_ativos),0)=0 OR p_term=ANY(td.periodos_ativos)))
           OR EXISTS(SELECT 1 FROM public.pauta_conclusoes pc WHERE pc.escola_id=p_school AND pc.turma_disciplina_id=td.id AND pc.periodo_letivo_id=period_id))
  ) THEN RAISE EXCEPTION 'SCHOOL_GRADE_PAUTA_DENIED' USING ERRCODE='42501'; END IF;
  -- A duplicate active offering is never silently substituted.
  IF 1 < (SELECT count(*) FROM public.turma_disciplinas td JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
      JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
      WHERE td.escola_id=p_school AND td.turma_id=p_turma AND cm.disciplina_id=p_subject AND cm.ativo AND cc.ano_letivo_id=p_year AND cc.status='published')
  THEN RAISE EXCEPTION 'SCHOOL_GRADE_PAUTA_AMBIGUOUS' USING ERRCODE='23514'; END IF;

  -- Same eligibility as school_grade_progress_core_v1; not a general student
  -- directory. The restricted raw RLS fence remains enabled.
  WITH eligible AS MATERIALIZED (
    SELECT m.id,m.aluno_id,m.numero_chamada,al.nome,
      CASE WHEN al.id IS NULL OR al.deleted_at IS NOT NULL THEN false ELSE cc_security.allowed_aluno(p_school,al.id) END visible
    FROM public.matriculas m LEFT JOIN public.alunos al ON al.id=m.aluno_id AND al.escola_id=m.escola_id
    WHERE m.escola_id=p_school AND m.turma_id=p_turma AND m.session_id=p_year AND m.ativo
      AND (NOT internal.matricula_curricular_enabled_v1() OR NOT EXISTS(
        SELECT 1 FROM internal.matricula_curricular_opcoes op WHERE op.matricula_id=m.id
      ) OR internal.matricula_curricular_eligible_v1(p_school,m.id,p_offering))
    ORDER BY m.id LIMIT 201
  )
  SELECT count(*)::int,count(*) FILTER(WHERE visible IS TRUE)::int,count(DISTINCT aluno_id)::int,
    coalesce(jsonb_agg(jsonb_build_object('id',id,'aluno_id',aluno_id,'numero_chamada',numero_chamada,
      'alunos',jsonb_build_object('id',aluno_id,'nome',nome)) ORDER BY numero_chamada NULLS LAST,id) FILTER(WHERE visible IS TRUE),'[]'::jsonb)
  INTO pupil_count,visible_count,distinct_pupils,roster FROM eligible;
  IF pupil_count<>visible_count THEN RAISE EXCEPTION 'SCHOOL_GRADE_PAUTA_SCOPE_INCOMPLETE' USING ERRCODE='42501'; END IF;
  IF pupil_count<>distinct_pupils THEN RAISE EXCEPTION 'SCHOOL_GRADE_PAUTA_AMBIGUOUS' USING ERRCODE='23514'; END IF;
  IF pupil_count>200 THEN RAISE EXCEPTION 'SCHOOL_GRADE_PAUTA_TOO_LARGE' USING ERRCODE='54000'; END IF;

  -- The progress reader counts a grade with the exact period/term. If its
  -- legacy year disagrees, do not silently drop a mark the summary counts.
  IF EXISTS(SELECT 1 FROM public.notas n JOIN public.avaliacoes av ON av.id=n.avaliacao_id AND av.escola_id=n.escola_id
    JOIN public.periodos_letivos pe ON pe.id=av.periodo_letivo_id AND pe.escola_id=av.escola_id AND pe.ano_letivo_id=p_year AND pe.tipo::text='TRIMESTRE' AND pe.offering_id IS NULL AND pe.numero=av.trimestre
    JOIN jsonb_array_elements(roster) r ON (r->>'id')::uuid=n.matricula_id
    WHERE n.escola_id=p_school AND av.turma_disciplina_id=p_offering AND av.ano_letivo IS DISTINCT FROM year_number
      AND (pe.id=period_id OR (p_all_terms AND pe.numero BETWEEN 1 AND 3)))
  THEN RAISE EXCEPTION 'SCHOOL_GRADE_PAUTA_YEAR_MISMATCH' USING ERRCODE='23514'; END IF;

  -- The selected term only; other canonical terms are needed for the download
  -- MFD/MT history, never other schools, classes, or curricular offerings.
  WITH bounded_marks AS (
    SELECT n.id,n.valor,n.is_isento,n.matricula_id,av.trimestre,av.turma_disciplina_id,av.tipo,av.nome,av.peso,av.ano_letivo
    FROM public.notas n JOIN public.avaliacoes av ON av.id=n.avaliacao_id AND av.escola_id=n.escola_id
    JOIN public.periodos_letivos pe ON pe.id=av.periodo_letivo_id AND pe.escola_id=av.escola_id AND pe.ano_letivo_id=p_year AND pe.tipo::text='TRIMESTRE' AND pe.offering_id IS NULL AND pe.numero=av.trimestre
    JOIN jsonb_array_elements(roster) r ON (r->>'id')::uuid=n.matricula_id
    WHERE n.escola_id=p_school AND av.turma_disciplina_id=p_offering AND av.ano_letivo=year_number
      AND (pe.id=period_id OR (p_all_terms AND pe.numero BETWEEN 1 AND 3))
    ORDER BY n.id LIMIT 10001
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',m.id,'valor',m.valor,'is_isento',m.is_isento,'matricula_id',m.matricula_id,
    'avaliacoes',jsonb_build_object('trimestre',m.trimestre,'turma_disciplina_id',m.turma_disciplina_id,'tipo',m.tipo,'nome',m.nome,'peso',m.peso,'ano_letivo',m.ano_letivo)) ORDER BY m.id),'[]'::jsonb)
  INTO marks FROM bounded_marks m;
  IF jsonb_array_length(marks)>10000 THEN RAISE EXCEPTION 'SCHOOL_GRADE_PAUTA_TOO_LARGE' USING ERRCODE='54000'; END IF;
  RETURN jsonb_build_object('ok',true,'roster_state',CASE WHEN pupil_count=0 THEN 'sem_alunos' ELSE 'ready' END,
    'matriculas',roster,'notas',marks,'turma_disciplina_id',p_offering,'ano_letivo_id',p_year,'trimestre',p_term);
EXCEPTION WHEN no_data_found OR too_many_rows THEN RAISE EXCEPTION 'SCHOOL_GRADE_PAUTA_PERIOD_UNRESOLVED' USING ERRCODE='23514';
END $pauta$;
REVOKE ALL ON FUNCTION klasse_private.school_grade_pauta_read_v1(uuid,uuid,uuid,uuid,uuid,integer,boolean) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.school_grade_pauta_read_v1(uuid,uuid,uuid,uuid,uuid,integer,boolean) TO authenticated;
CREATE FUNCTION public.school_grade_pauta_read_v1(
  p_school uuid,p_year uuid,p_turma uuid,p_subject uuid,p_offering uuid,p_term integer,p_all_terms boolean DEFAULT false
) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $wrapper$
 SELECT klasse_private.school_grade_pauta_read_v1(p_school,p_year,p_turma,p_subject,p_offering,p_term,p_all_terms)
$wrapper$;
REVOKE ALL ON FUNCTION public.school_grade_pauta_read_v1(uuid,uuid,uuid,uuid,uuid,integer,boolean) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.school_grade_pauta_read_v1(uuid,uuid,uuid,uuid,uuid,integer,boolean) TO authenticated;
COMMIT;
