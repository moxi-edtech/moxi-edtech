-- Additive, read-only statistical contract. Do not replace the nominal report.
BEGIN;
CREATE FUNCTION public.klasse_mapa_aproveitamento_resumo_v1(
  p_escola uuid, p_year uuid, p_periodo uuid DEFAULT NULL, p_turma uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $map$
DECLARE
  v_year public.anos_letivos%ROWTYPE;
  v_term integer;
  v_dp boolean;
  v_rows jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false)
     OR p_escola IS NULL OR p_escola IS DISTINCT FROM public.current_tenant_escola_id()
  THEN RAISE EXCEPTION 'MAP_SCOPE_FORBIDDEN' USING ERRCODE='42501'; END IF;
  v_dp:=coalesce(klasse_private.is_pedagogical_principal(),false)
    AND coalesce(klasse_private.pedagogical_domain_restricted(p_escola),false);
  IF v_dp THEN
    IF NOT coalesce(klasse_private.has_academic_capability(p_escola,'reports.academic'),false)
    THEN RAISE EXCEPTION 'MAP_SCOPE_FORBIDDEN' USING ERRCODE='42501'; END IF;
  ELSIF NOT coalesce(public.user_has_role_in_school(p_escola, ARRAY['admin_escola','secretaria']),false)
  THEN RAISE EXCEPTION 'MAP_SCOPE_FORBIDDEN' USING ERRCODE='42501'; END IF;

  SELECT * INTO v_year FROM public.anos_letivos WHERE id=p_year AND escola_id=p_escola;
  IF NOT FOUND THEN RAISE EXCEPTION 'MAP_YEAR_INVALID' USING ERRCODE='22023'; END IF;
  IF p_periodo IS NOT NULL THEN
    SELECT p.numero INTO v_term FROM public.periodos_letivos p
    WHERE p.id=p_periodo AND p.escola_id=p_escola AND p.ano_letivo_id=v_year.id
      AND p.tipo::text='TRIMESTRE' AND p.offering_id IS NULL AND p.numero BETWEEN 1 AND 3;
    IF NOT FOUND THEN RAISE EXCEPTION 'MAP_PERIOD_INVALID' USING ERRCODE='22023'; END IF;
  END IF;
  IF p_turma IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.turmas t WHERE t.id=p_turma AND t.escola_id=p_escola
    AND t.session_id=v_year.id AND t.ano_letivo_id=v_year.id AND t.ano_letivo=v_year.ano
    AND coalesce(cc_security.allowed_turma(p_escola,t.id,t.ano_letivo),false)
  ) THEN RAISE EXCEPTION 'MAP_SCOPE_FORBIDDEN' USING ERRCODE='42501'; END IF;

  WITH turmas_scope AS MATERIALIZED (
    SELECT t.id,t.classe_id,t.curso_id,t.nome,t.turno
    FROM public.turmas t WHERE t.escola_id=p_escola AND t.session_id=v_year.id
      AND t.ano_letivo_id=v_year.id AND t.ano_letivo=v_year.ano
      AND (p_turma IS NULL OR t.id=p_turma)
      AND coalesce(cc_security.allowed_turma(p_escola,t.id,t.ano_letivo),false)
  ), matriculas_scope AS MATERIALIZED (
    SELECT m.id,m.turma_id,m.aluno_id,m.status,
      CASE a.sexo WHEN 'F' THEN 'F' WHEN 'M' THEN 'M' WHEN 'O' THEN 'O' ELSE 'ND' END AS sexo
    FROM public.matriculas m
    JOIN turmas_scope t ON t.id=m.turma_id
    JOIN public.alunos a ON a.id=m.aluno_id AND a.escola_id=p_escola
    WHERE m.escola_id=p_escola AND m.session_id=v_year.id AND m.ano_letivo=v_year.ano
      AND m.status IN ('ativo','concluido','desistente','anulado','transferido')
      AND coalesce(cc_security.allowed_aluno(p_escola,m.aluno_id),false)
  ), anual AS (
    SELECT m.id,min(lower(coalesce(h.resultado_final::text,h.status_final::text))) outcome
    FROM matriculas_scope m JOIN public.historico_anos h
      ON h.matricula_id=m.id AND h.aluno_id=m.aluno_id AND h.turma_id=m.turma_id
      AND h.escola_id=p_escola AND h.ano_letivo_id=v_year.id AND h.ano_letivo=v_year.ano
    WHERE p_periodo IS NULL AND h.snapshot_status='fechado' AND h.data_fechamento IS NOT NULL
      AND m.status IN ('ativo','concluido')
    GROUP BY m.id HAVING count(*)=1
  ), trimestre AS (
    -- The canonical view certifies individual discipline classifications, not
    -- a global quarterly pass/fail. Count coverage without inventing a verdict.
    SELECT DISTINCT m.id FROM matriculas_scope m JOIN public.vw_boletim_por_matricula b
      ON b.matricula_id=m.id AND b.aluno_id=m.aluno_id AND b.turma_id=m.turma_id
      AND b.escola_id=p_escola AND b.ano_letivo=v_year.ano AND b.trimestre=v_term
    WHERE p_periodo IS NOT NULL AND m.status IN ('ativo','concluido')
      AND b.conta_para_media_med IS TRUE AND b.status IS NULL AND b.has_missing IS FALSE
      AND b.needs_config IS FALSE AND b.nota_final IS NOT NULL AND b.total_notas>0
  ), base AS (
    SELECT t.id AS turma,t.classe_id AS classe,t.curso_id AS curso,m.sexo,m.status,
      coalesce(a.outcome IN ('aprovado','reprovado'),false) AS fechado,
      a.outcome AS resultado,q.id IS NOT NULL AS classificacao
    FROM turmas_scope t LEFT JOIN matriculas_scope m ON m.turma_id=t.id
    LEFT JOIN anual a ON a.id=m.id LEFT JOIN trimestre q ON q.id=m.id
  ), resumo AS (
    SELECT turma,classe,curso,sexo,
      CASE WHEN grouping(turma)=0 THEN 'turma' WHEN grouping(classe)=0 THEN 'classe'
           WHEN grouping(curso)=0 THEN 'curso' ELSE 'total' END AS nivel,
      CASE WHEN grouping(sexo)=1 THEN 'TOTAL' ELSE sexo END AS segmento,
      count(status) AS matriculados,
      count(*) FILTER(WHERE status='desistente') AS desistidos,
      count(*) FILTER(WHERE status='anulado') AS anulados,
      count(*) FILTER(WHERE status='transferido') AS transferidos,
      CASE WHEN p_periodo IS NULL THEN count(*) FILTER(WHERE fechado) END AS avaliados,
      CASE WHEN p_periodo IS NULL THEN count(*) FILTER(WHERE fechado AND resultado='aprovado') END AS positivos,
      CASE WHEN p_periodo IS NULL THEN count(*) FILTER(WHERE fechado AND resultado='reprovado') END AS negativos,
      CASE WHEN p_periodo IS NULL THEN count(*) FILTER(WHERE status IN ('ativo','concluido') AND NOT fechado) END AS por_avaliar,
      CASE WHEN p_periodo IS NOT NULL THEN count(*) FILTER(WHERE classificacao) END AS com_alguma_classificacao,
      CASE WHEN p_periodo IS NOT NULL THEN count(*) FILTER(WHERE status IN ('ativo','concluido') AND NOT classificacao) END AS sem_classificacao
    FROM base
    GROUP BY GROUPING SETS ((curso,classe,turma),(curso,classe),(curso),(),
      (curso,classe,turma,sexo),(curso,classe,sexo),(curso,sexo),(sexo))
    HAVING grouping(sexo)=1 OR sexo IS NOT NULL
  )
  SELECT coalesce(jsonb_agg(to_jsonb(r)-'sexo'||jsonb_build_object(
      'turma_nome', t.nome,'turno',t.turno,
      'curso_nome',c.nome,'classe_nome',cl.nome,
      'taxa_positivos', round(100.0*r.positivos/nullif(r.avaliados,0),2)
    ) ORDER BY r.nivel,r.curso,r.classe,r.turma,r.segmento),'[]'::jsonb)
  INTO v_rows FROM resumo r
  LEFT JOIN turmas_scope t ON t.id=r.turma
  LEFT JOIN public.cursos c ON c.id=r.curso AND c.escola_id=p_escola
  LEFT JOIN public.classes cl ON cl.id=r.classe AND cl.escola_id=p_escola;

  RETURN jsonb_build_object('escola_id',p_escola,'ano_letivo_id',p_year,'periodo_letivo_id',p_periodo,
    'base_resultados',CASE WHEN p_periodo IS NULL THEN 'fecho_anual' ELSE 'cobertura_trimestral' END,
    'base_matriculas','estado_actual','ambito',CASE WHEN p_turma IS NULL THEN 'turmas_visiveis' ELSE 'turma' END,
    'linhas',v_rows);
END $map$;
REVOKE ALL ON FUNCTION public.klasse_mapa_aproveitamento_resumo_v1(uuid,uuid,uuid,uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.klasse_mapa_aproveitamento_resumo_v1(uuid,uuid,uuid,uuid) TO authenticated;
COMMIT;
