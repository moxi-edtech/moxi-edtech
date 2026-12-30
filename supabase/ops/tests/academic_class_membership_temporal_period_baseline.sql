-- Phase 2b disposable-only schema additions and exact pre-existing
-- production definitions. Only legacy recorded period summary is executed.
-- Other legacy readers/closure are checked by fingerprints and ACLs; full
-- production dependencies are intentionally not simulated here.
ALTER TABLE public.matriculas ADD COLUMN status text NOT NULL DEFAULT 'ativo';
CREATE TABLE public.configuracoes_escola(escola_id uuid PRIMARY KEY,frequencia_min_percent integer NOT NULL);
ALTER TABLE public.frequencias ADD CONSTRAINT uq_frequencias_ssot_por_aula UNIQUE(escola_id,matricula_id,data,aula_id);
SET check_function_bodies=false;
CREATE OR REPLACE FUNCTION klasse_private.fechar_periodo_academico_core(p_escola_id uuid, p_turma_id uuid, p_periodo_letivo_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_actor_id uuid := auth.uid();
  v_escola_id uuid := public.current_tenant_escola_id();
  v_has_permission boolean;
BEGIN
  IF v_escola_id IS NULL OR p_escola_id IS DISTINCT FROM v_escola_id THEN
    RAISE EXCEPTION 'AUTH: escola_id inválido.';
  END IF;
  SELECT (public.user_has_role_in_school(v_escola_id, ARRAY['admin', 'admin_escola']) OR klasse_private.pedagogical_closure_scope(p_escola_id,NULL,ARRAY[p_turma_id],NULL))
  INTO v_has_permission;
  IF v_has_permission IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'AUTH: Permissão negada.';
  END IF;


  IF v_actor_id IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'ACADEMIC_SESSION_NOT_LIVE' USING ERRCODE='42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.turmas t
    JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id
    JOIN public.periodos_letivos p ON p.ano_letivo_id=y.id AND p.escola_id=t.escola_id
    WHERE t.id=p_turma_id AND t.escola_id=v_escola_id AND y.ativo AND y.arquivado_em IS NULL
      AND p.id=p_periodo_letivo_id AND p.tipo::text='TRIMESTRE' AND p.offering_id IS NULL
      AND p.data_inicio IS NOT NULL AND p.data_inicio<=p.data_fim
      AND (y.ano<2026 OR EXISTS(
        SELECT 1 FROM public.calendario_templates ct JOIN public.calendario_template_items ci ON ci.template_id=ct.id
        JOIN public.calendarios_oficiais_anos c ON c.ano_base=y.ano
        WHERE ct.id=p.source_template_id AND ci.id=p.source_item_id AND ct.ano_base=y.ano AND ct.calendario_canonico_ano=y.ano
          AND ct.is_oficial AND ct.estado='PUBLICADO' AND c.estado='PUBLICADO'
          AND p.source_version=c.versao_documento AND ct.versao_documento=c.versao_documento
          AND ci.tipo::text='PERIODO_LETIVO' AND ci.numero=p.numero AND ci.data_inicio=p.data_inicio
          AND ci.data_fim=p.data_fim AND ci.peso IS NOT DISTINCT FROM p.peso
          AND ct.data_inicio=c.data_inicio AND ct.data_fim=c.data_fim
          AND y.data_inicio=c.data_inicio AND y.data_fim=c.data_fim
      ))
      AND public.academic_grade_window_state(p.data_inicio,p.data_fim,p.trava_notas_em,now()) IN ('past','locked')
  ) THEN RAISE EXCEPTION 'ACADEMIC_CLOSURE_WINDOW_NOT_CLOSED' USING ERRCODE='23514'; END IF;


  -- Exclusive period fence, shared by every canonical attendance write.
  PERFORM pg_advisory_xact_lock(hashtextextended('attendance-period:'||v_escola_id::text||':'||p_turma_id::text||':'||p_periodo_letivo_id::text,0));
  INSERT INTO public.frequencia_status_periodo (
    escola_id, turma_id, periodo_letivo_id, aluno_id, matricula_id,
    aulas_previstas, presencas, faltas, atrasos, percentual_presenca,
    frequencia_min_percent, abaixo_minimo, updated_at
  )
  SELECT
    escola_id, turma_id, periodo_letivo_id, aluno_id, matricula_id,
    aulas_previstas, presencas, faltas, atrasos, percentual_presenca,
    frequencia_min_percent, abaixo_minimo, now()
  FROM public.frequencia_resumo_periodo(p_turma_id, p_periodo_letivo_id)
  ON CONFLICT (escola_id, turma_id, periodo_letivo_id, aluno_id)
  DO UPDATE SET
    aulas_previstas = EXCLUDED.aulas_previstas,
    presencas = EXCLUDED.presencas,
    faltas = EXCLUDED.faltas,
    atrasos = EXCLUDED.atrasos,
    percentual_presenca = EXCLUDED.percentual_presenca,
    frequencia_min_percent = EXCLUDED.frequencia_min_percent,
    abaixo_minimo = EXCLUDED.abaixo_minimo,
    updated_at = now();


  INSERT INTO public.audit_logs (escola_id, actor_id, action, entity, entity_id, portal, details)
  VALUES (
    v_escola_id,
    v_actor_id,
    'FECHAMENTO_PERIODO',
    'periodos_letivos',
    p_periodo_letivo_id::text,
    'admin',
    jsonb_build_object(
      'turma_id', p_turma_id,
      'periodo_letivo_id', p_periodo_letivo_id,
      'action_comment', 'Frequências consolidadas após o prazo efectivo de notas.'
    )
  );
END;
$function$;
REVOKE ALL ON FUNCTION klasse_private.fechar_periodo_academico_core(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION klasse_private.fechar_periodo_academico_core(uuid,uuid,uuid) TO authenticated;
CREATE OR REPLACE FUNCTION public.frequencia_resumo_periodo(p_turma_id uuid, p_periodo_letivo_id uuid)
 RETURNS TABLE(escola_id uuid, turma_id uuid, periodo_letivo_id uuid, aluno_id uuid, matricula_id uuid, aulas_previstas integer, presencas integer, faltas integer, atrasos integer, percentual_presenca numeric, frequencia_min_percent integer, abaixo_minimo boolean)
 LANGUAGE sql
 SET search_path TO 'public'
AS $function$
  with periodo as (
    select id, escola_id, data_inicio, data_fim
    from public.periodos_letivos
    where id = p_periodo_letivo_id
  ),
  config as (
    select escola_id, frequencia_min_percent
    from public.configuracoes_escola
  ),
  matriculas_base as (
    select id, aluno_id, turma_id, escola_id
    from public.matriculas
    where turma_id = p_turma_id
      and status in ('ativo','ativa','active')
  ),
  freq as (
    select f.escola_id, f.matricula_id, f.data, f.status
    from public.frequencias f
    join periodo p on p.escola_id = f.escola_id
    where f.data between p.data_inicio and p.data_fim
  )
  select
    m.escola_id,
    m.turma_id,
    p.id as periodo_letivo_id,
    m.aluno_id,
    m.id as matricula_id,
    count(f.data) as aulas_previstas,
    count(*) filter (where f.status = 'presente') as presencas,
    count(*) filter (where f.status = 'falta') as faltas,
    count(*) filter (where f.status = 'atraso') as atrasos,
    case
      when count(f.data) = 0 then 0
      else round((count(*) filter (where f.status = 'presente')::numeric / count(f.data)::numeric) * 100, 2)
    end as percentual_presenca,
    coalesce(cfg.frequencia_min_percent, 75) as frequencia_min_percent,
    case
      when count(f.data) = 0 then false
      else round((count(*) filter (where f.status = 'presente')::numeric / count(f.data)::numeric) * 100, 2)
        < coalesce(cfg.frequencia_min_percent, 75)
    end as abaixo_minimo
  from matriculas_base m
  join periodo p on p.escola_id = m.escola_id
  left join freq f on f.matricula_id = m.id and f.escola_id = m.escola_id
  left join config cfg on cfg.escola_id = m.escola_id
  group by m.escola_id, m.turma_id, p.id, m.aluno_id, m.id, cfg.frequencia_min_percent;
$function$;
GRANT EXECUTE ON FUNCTION public.frequencia_resumo_periodo(uuid,uuid) TO anon;
GRANT EXECUTE ON FUNCTION public.frequencia_resumo_periodo(uuid,uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.frequencia_resumo_periodo(uuid,uuid) TO service_role;
CREATE OR REPLACE FUNCTION public.klasse_class_attendance(p_class_id uuid, p_start_date date DEFAULT (CURRENT_DATE - 30), p_end_date date DEFAULT CURRENT_DATE)
 RETURNS TABLE(aluno_id uuid, aluno_nome text, presencas bigint, faltas bigint, atrasos bigint, total_registos bigint, percentual_presenca numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH tenant AS (
    SELECT public.klasse_integration_escola_id(ARRAY[
      'admin','staff_admin','admin_escola','admin_secretaria','secretaria',
      'secretaria_financeiro','admin_financeiro','professor'
    ]) AS escola_id
  ), enrolled AS (
    SELECT m.id, m.aluno_id, m.escola_id
    FROM tenant x
    JOIN public.turmas t ON t.id = p_class_id AND t.escola_id = x.escola_id
    JOIN public.matriculas m ON m.turma_id = t.id AND m.escola_id = x.escola_id
    WHERE x.escola_id IS NOT NULL AND m.status IN ('ativo','ativa')
  )
  SELECT e.aluno_id, COALESCE(NULLIF(a.nome_completo, ''), a.nome),
         COUNT(f.id) FILTER (WHERE f.status = 'presente'),
         COUNT(f.id) FILTER (WHERE f.status = 'falta'),
         COUNT(f.id) FILTER (WHERE f.status = 'atraso'),
         COUNT(f.id),
         CASE WHEN COUNT(f.id) = 0 THEN 0
              ELSE ROUND(100 * COUNT(f.id) FILTER (WHERE f.status = 'presente')::numeric / COUNT(f.id), 2)
         END
  FROM enrolled e
  JOIN public.alunos a ON a.id = e.aluno_id AND a.escola_id = e.escola_id
  LEFT JOIN public.frequencias f ON f.matricula_id = e.id AND f.escola_id = e.escola_id
    AND f.data BETWEEN LEAST(p_start_date, p_end_date) AND GREATEST(p_start_date, p_end_date)
  GROUP BY e.aluno_id, COALESCE(NULLIF(a.nome_completo, ''), a.nome)
  ORDER BY 2
$function$;
REVOKE ALL ON FUNCTION public.klasse_class_attendance(uuid,date,date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.klasse_class_attendance(uuid,date,date) TO service_role;
GRANT EXECUTE ON FUNCTION public.klasse_class_attendance(uuid,date,date) TO authenticated;
CREATE OR REPLACE FUNCTION public.raa_faltas_atuais(p_escola_id uuid, p_matricula_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE m public.matriculas%ROWTYPE; counts jsonb;
BEGIN
 SELECT * INTO m FROM public.matriculas WHERE escola_id=p_escola_id AND id=p_matricula_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'ACADEMIC_SOURCE_NOT_FOUND' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id AND eu.user_id=auth.uid()
   AND eu.papel::text IN ('admin','admin_escola','diretor','staff_admin','secretaria','admin_secretaria','secretaria_financeiro','admin_financeiro','professor'))
   AND NOT public.portal_user_can_access_aluno(m.aluno_id)
   AND NOT (auth.uid() IS NULL AND coalesce(current_setting('role',true),'')='service_role') THEN
   RAISE EXCEPTION 'ACADEMIC_FORBIDDEN' USING ERRCODE='42501';
 END IF;
 SELECT coalesce(jsonb_object_agg(x.turma_disciplina_id::text,x.faltas),'{}'::jsonb) INTO counts FROM (
   SELECT td.id AS turma_disciplina_id,jsonb_build_array(
     count(*) FILTER(WHERE p.numero=1),count(*) FILTER(WHERE p.numero=2),count(*) FILTER(WHERE p.numero=3)) AS faltas
   FROM public.frequencias f JOIN public.aulas a ON a.id=f.aula_id AND a.escola_id=p_escola_id
   JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id AND td.escola_id=p_escola_id AND td.turma_id=m.turma_id
   JOIN public.periodos_letivos p ON p.id=f.periodo_letivo_id AND p.escola_id=p_escola_id AND p.ano_letivo_id=m.session_id AND p.tipo='TRIMESTRE' AND p.numero BETWEEN 1 AND 3
   WHERE f.escola_id=p_escola_id AND f.matricula_id=m.id AND f.status='falta'
     AND NOT EXISTS(SELECT 1 FROM public.aluno_falta_justificacoes j WHERE j.escola_id=p_escola_id AND j.matricula_id=m.id AND j.frequencia_id=f.id AND j.status='approved')
   GROUP BY td.id
 ) x;
 RETURN jsonb_build_object('faltas_por_turma_disciplina',counts);
END;
$function$;
REVOKE ALL ON FUNCTION public.raa_faltas_atuais(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.raa_faltas_atuais(uuid,uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.raa_faltas_atuais(uuid,uuid) TO authenticated;
CREATE OR REPLACE FUNCTION public.refresh_frequencia_status_periodo_deprecated(p_turma_id uuid, p_periodo_letivo_id uuid)
 RETURNS void
 LANGUAGE sql
 SET search_path TO 'public'
AS $function$
  insert into public.frequencia_status_periodo (
    escola_id,
    turma_id,
    periodo_letivo_id,
    aluno_id,
    matricula_id,
    aulas_previstas,
    presencas,
    faltas,
    atrasos,
    percentual_presenca,
    frequencia_min_percent,
    abaixo_minimo,
    updated_at
  )
  select
    escola_id,
    turma_id,
    periodo_letivo_id,
    aluno_id,
    matricula_id,
    aulas_previstas,
    presencas,
    faltas,
    atrasos,
    percentual_presenca,
    frequencia_min_percent,
    abaixo_minimo,
    now()
  from public.frequencia_resumo_periodo(p_turma_id, p_periodo_letivo_id)
  on conflict (escola_id, turma_id, periodo_letivo_id, aluno_id)
  do update set
    aulas_previstas = excluded.aulas_previstas,
    presencas = excluded.presencas,
    faltas = excluded.faltas,
    atrasos = excluded.atrasos,
    percentual_presenca = excluded.percentual_presenca,
    frequencia_min_percent = excluded.frequencia_min_percent,
    abaixo_minimo = excluded.abaixo_minimo,
    updated_at = now();
$function$;
GRANT EXECUTE ON FUNCTION public.refresh_frequencia_status_periodo_deprecated(uuid,uuid) TO anon;
GRANT EXECUTE ON FUNCTION public.refresh_frequencia_status_periodo_deprecated(uuid,uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_frequencia_status_periodo_deprecated(uuid,uuid) TO service_role;
CREATE OR REPLACE FUNCTION public.fechar_periodo_academico(p_escola_id uuid, p_turma_id uuid, p_periodo_letivo_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
 IF klasse_private.has_academic_capability(p_escola_id,'academic.close') THEN
  PERFORM klasse_private.pedagogical_close_period(p_escola_id,p_turma_id,p_periodo_letivo_id);
 ELSE
  PERFORM klasse_private.fechar_periodo_academico_core(p_escola_id,p_turma_id,p_periodo_letivo_id);
 END IF;
END $function$;
GRANT EXECUTE ON FUNCTION public.fechar_periodo_academico(uuid,uuid,uuid) TO anon;
GRANT EXECUTE ON FUNCTION public.fechar_periodo_academico(uuid,uuid,uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fechar_periodo_academico(uuid,uuid,uuid) TO service_role;
CREATE OR REPLACE FUNCTION klasse_private.pedagogical_close_period(p_escola_id uuid, p_turma_id uuid, p_periodo_letivo_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
 IF NOT klasse_private.pedagogical_closure_scope(p_escola_id,NULL,ARRAY[p_turma_id],NULL) THEN
  RAISE EXCEPTION 'PEDAGOGICAL_CLOSURE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 -- Freeze year/class identity before the canonical period and MED/window checks.
 PERFORM 1 FROM public.anos_letivos y JOIN public.turmas t ON t.session_id=y.id AND t.escola_id=y.escola_id
 WHERE t.id=p_turma_id AND t.escola_id=p_escola_id FOR SHARE OF y;
 PERFORM 1 FROM public.turmas t WHERE t.id=p_turma_id AND t.escola_id=p_escola_id FOR UPDATE;
 IF NOT klasse_private.pedagogical_closure_scope(p_escola_id,NULL,ARRAY[p_turma_id],NULL) THEN
  RAISE EXCEPTION 'PEDAGOGICAL_CLOSURE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM klasse_private.fechar_periodo_academico_core(p_escola_id,p_turma_id,p_periodo_letivo_id);
END $function$;
REVOKE ALL ON FUNCTION klasse_private.pedagogical_close_period(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION klasse_private.pedagogical_close_period(uuid,uuid,uuid) TO authenticated;
SET check_function_bodies=true;
