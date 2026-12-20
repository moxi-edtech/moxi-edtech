-- Disposable scope/writer fixture. Frequency calculation, MV contents and grade
-- windows are doubles; existing school_setup_resolution tests cover their rules.
ALTER TABLE public.matriculas ADD COLUMN ano_letivo integer DEFAULT 2026;
ALTER TABLE public.audit_logs ADD COLUMN portal text;
ALTER TABLE public.profiles ADD COLUMN nome text DEFAULT 'Professor sintético',ADD COLUMN telefone text DEFAULT 'TELEFONE PRIVADO';
CREATE FUNCTION public.user_has_role_in_school(uuid,text[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT EXISTS(SELECT 1 FROM public.escola_users e WHERE e.escola_id=$1 AND e.user_id=auth.uid() AND e.papel=ANY($2)) $$;
ALTER TABLE public.periodos_letivos ADD COLUMN offering_id uuid,ADD COLUMN data_inicio date DEFAULT DATE '2026-09-01',ADD COLUMN data_fim date DEFAULT DATE '2026-12-01',ADD COLUMN source_template_id uuid,ADD COLUMN source_item_id uuid,ADD COLUMN source_version text,ADD COLUMN peso numeric,ADD COLUMN trava_notas_em timestamptz;
CREATE TABLE public.calendario_templates(id uuid,ano_base integer,calendario_canonico_ano integer,is_oficial boolean,estado text,versao_documento text,data_inicio date,data_fim date);
CREATE TABLE public.calendario_template_items(id uuid,template_id uuid,tipo text,numero integer,data_inicio date,data_fim date,peso numeric);
CREATE TABLE public.calendarios_oficiais_anos(ano_base integer,estado text,versao_documento text,data_inicio date,data_fim date);
CREATE FUNCTION public.academic_grade_window_state(date,date,timestamptz,timestamptz) RETURNS text LANGUAGE sql STABLE AS $$ SELECT coalesce(current_setting('test.window',true),'locked') $$;
CREATE TABLE public.frequencia_status_periodo(escola_id uuid,turma_id uuid,periodo_letivo_id uuid,aluno_id uuid,matricula_id uuid,aulas_previstas integer,presencas integer,faltas integer,atrasos integer,percentual_presenca numeric,frequencia_min_percent numeric,abaixo_minimo boolean,updated_at timestamptz,UNIQUE(escola_id,turma_id,periodo_letivo_id,aluno_id));
CREATE FUNCTION public.frequencia_resumo_periodo(uuid,uuid) RETURNS SETOF public.frequencia_status_periodo LANGUAGE sql STABLE AS $$
 SELECT m.escola_id,m.turma_id,$2,m.aluno_id,m.id,10,9,1,0,90::numeric,75::numeric,false,now()
 FROM public.matriculas m WHERE m.turma_id=$1 AND m.ativo AND m.status IN ('ativo','ativa','active')
$$;
GRANT SELECT,INSERT,UPDATE ON public.frequencia_status_periodo TO authenticated;
ALTER TABLE public.frequencia_status_periodo ENABLE ROW LEVEL SECURITY;
CREATE POLICY fixture_legacy_frequency ON public.frequencia_status_periodo TO authenticated USING(public.user_has_role_in_school(escola_id,ARRAY['admin','admin_escola'])) WITH CHECK(public.user_has_role_in_school(escola_id,ARRAY['admin','admin_escola']));
CREATE SCHEMA internal;
CREATE TABLE internal.mv_professor_pendencias(escola_id uuid,turma_id uuid,trimestre integer,turma_disciplina_id uuid,disciplina_nome text,profile_id uuid,tipo text,total_alunos integer,notas_lancadas integer,pendentes integer);
ALTER TABLE public.alunos ADD COLUMN numero_processo_legado text;
ALTER TABLE public.turma_disciplinas ADD COLUMN conta_para_media_med boolean DEFAULT true;
CREATE TABLE public.avaliacoes(id uuid,turma_disciplina_id uuid,trimestre integer,tipo text);
CREATE TABLE public.notas(id uuid,avaliacao_id uuid,matricula_id uuid,valor numeric,is_isento boolean);
CREATE OR REPLACE FUNCTION public.fechar_periodo_academico(p_escola_id uuid, p_turma_id uuid, p_periodo_letivo_id uuid)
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
  SELECT public.user_has_role_in_school(v_escola_id, ARRAY['admin', 'admin_escola'])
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
$function$
;
CREATE OR REPLACE FUNCTION public.finalizar_matricula_blindada(p_escola_id uuid, p_matricula_id uuid, p_motivo text DEFAULT NULL::text, p_is_override_manual boolean DEFAULT false, p_status_override text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_escola_id uuid := public.current_tenant_escola_id();
  v_actor_id uuid := auth.uid();
  v_matricula record;
  v_has_role boolean := false;
  v_is_admin boolean := false;
  v_status_calculado text;
  v_origem text;
  v_grade jsonb;
BEGIN
  IF v_escola_id IS NULL OR p_escola_id IS DISTINCT FROM v_escola_id THEN
    RAISE EXCEPTION 'AUTH: escola_id inválido.';
  END IF;

  SELECT public.user_has_role_in_school(v_escola_id, ARRAY['secretaria', 'admin', 'admin_escola', 'staff_admin']) INTO v_has_role;
  IF NOT v_has_role THEN
    RAISE EXCEPTION 'AUTH: Permissão negada.';
  END IF;

  SELECT * INTO v_matricula
  FROM public.matriculas
  WHERE id = p_matricula_id
    AND escola_id = v_escola_id
  FOR UPDATE;

  IF v_matricula.id IS NULL THEN
    RAISE EXCEPTION 'DATA: Matrícula não encontrada.';
  END IF;

  IF public.canonicalize_matricula_status_text(v_matricula.status) NOT IN ('ativo', 'pendente') THEN
    RAISE EXCEPTION 'LOGIC: Esta matrícula já foi finalizada ou não está em andamento.';
  END IF;

  IF p_is_override_manual THEN
    SELECT public.user_has_role_in_school(v_escola_id, ARRAY['admin', 'admin_escola', 'staff_admin']) INTO v_is_admin;
    IF NOT v_is_admin THEN
      RAISE EXCEPTION 'AUTH: Apenas admin/direção pode aplicar override manual.';
    END IF;

    IF p_status_override IS NULL THEN
      RAISE EXCEPTION 'LOGIC: status_override é obrigatório quando override manual está activo.';
    END IF;

    v_status_calculado := public.canonicalize_matricula_status_text(p_status_override);
    IF v_status_calculado NOT IN ('transferido', 'anulado') THEN
      RAISE EXCEPTION 'LOGIC: Override inválido. Use transferido ou anulado. Reprovacao por faltas exige decisao academica documentada.';
    END IF;
    v_origem := 'override_admin';
  ELSE

    IF v_matricula.ano_letivo>=2026 AND internal.med_class_profile_id(v_escola_id,v_matricula.turma_id,v_matricula.session_id,NULL) IS NULL THEN
      RAISE EXCEPTION 'ACADEMIC_MED_PROFILE_NOT_RECONCILED' USING ERRCODE='23514';
    END IF;
    v_grade := public.gradeengine_calcular_situacao(p_matricula_id);

    IF COALESCE(v_grade->>'situacao_final', '') = 'incompleto' THEN
      RETURN jsonb_build_object(
        'ok', false,
        'status', 'incompleto',
        'message', 'Não é possível finalizar. Existem disciplinas sem notas lançadas ou pautas abertas.',
        'motivos', COALESCE(v_grade->'motivos', '[]'::jsonb)
      );
    END IF;

    IF v_grade->>'situacao_final' = 'aprovado' THEN
      v_status_calculado := 'concluido';
    ELSIF v_grade->>'situacao_final' IN ('reprovado','reprovado_por_faltas') THEN
      v_status_calculado := 'concluido';
    ELSE
      RAISE EXCEPTION 'LOGIC: Situação final desconhecida retornada pelo GradeEngine.';
    END IF;

    v_origem := 'gradeengine';
  END IF;

  IF v_origem='gradeengine' AND EXISTS (
    SELECT 1 FROM public.historico_anos h
    WHERE h.escola_id=v_escola_id AND h.matricula_id=p_matricula_id
      AND h.resultado_final IS DISTINCT FROM
        CASE WHEN v_grade->>'situacao_final'='reprovado_por_faltas'
          THEN 'reprovado' ELSE v_grade->>'situacao_final' END
  ) THEN
    RAISE EXCEPTION 'ACADEMIC_RESULT_CONFLICT: historico diverge do GradeEngine' USING ERRCODE='23514';
  END IF;
  UPDATE public.matriculas
  SET status = v_status_calculado,
      ativo = false,
      motivo_fecho = NULLIF(trim(p_motivo), ''),
      data_fecho = now(),
      status_fecho_origem = v_origem,
      updated_at = now()
  WHERE id = p_matricula_id
    AND escola_id = v_escola_id
    AND public.canonicalize_matricula_status_text(status) IN ('ativo', 'pendente');

  IF NOT FOUND THEN
    RAISE EXCEPTION 'LOGIC: Conflito de concorrência ao finalizar matrícula.';
  END IF;

  INSERT INTO public.audit_logs (escola_id, actor_id, action, entity, entity_id, portal, details)
  VALUES (
    v_escola_id,
    v_actor_id,
    'MATRICULA_FINALIZADA_BLINDADA',
    'matriculas',
    p_matricula_id::text,
    'secretaria',
    jsonb_build_object(
      'status', v_status_calculado,
      'resultado_academico', CASE WHEN v_origem='gradeengine' THEN
        CASE WHEN v_grade->>'situacao_final'='reprovado_por_faltas'
          THEN 'reprovado' ELSE v_grade->>'situacao_final' END ELSE NULL END,
      'motivos_academicos', CASE WHEN v_origem='gradeengine'
        THEN v_grade->'motivos' ELSE NULL END,
      'origem', v_origem,
      'motivo', NULLIF(trim(p_motivo), '')
    )
  );

  IF v_status_calculado = 'concluido' THEN
    PERFORM public.gerar_historico_anual(p_matricula_id);

    -- A decisão calculada pelo GradeEngine é a autoridade académica.
    -- O status da matrícula continua apenas a fechar o vínculo administrativo.
    IF v_origem = 'gradeengine' THEN
      UPDATE public.historico_anos
         SET resultado_final = CASE WHEN v_grade->>'situacao_final'='reprovado_por_faltas'
               THEN 'reprovado' ELSE v_grade->>'situacao_final' END,
             status_final = CASE WHEN v_grade->>'situacao_final'='reprovado_por_faltas'
               THEN 'reprovado' ELSE v_grade->>'situacao_final' END
       WHERE escola_id = v_escola_id
         AND matricula_id = p_matricula_id
         AND snapshot_status = 'aberto';
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'status', v_status_calculado,
    'resultado_academico', CASE WHEN v_origem='gradeengine' THEN
        CASE WHEN v_grade->>'situacao_final'='reprovado_por_faltas'
          THEN 'reprovado' ELSE v_grade->>'situacao_final' END ELSE NULL END,
      'motivos_academicos', CASE WHEN v_origem='gradeengine'
        THEN v_grade->'motivos' ELSE NULL END,
    'status_fecho_origem', v_origem
  );
END;
$function$
;
CREATE OR REPLACE FUNCTION public.gerar_historico_anual(p_matricula_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_matricula record;
  v_historico_ano_id uuid;
  boletim_row record;
  v_escola_id uuid := public.current_tenant_escola_id();
  v_has_permission boolean;
  v_snapshot_lock record;
  v_existing record;
  v_resultado text;
  v_grade jsonb;
BEGIN
  IF v_escola_id IS NULL THEN
    RAISE EXCEPTION 'AUTH: escola_id não resolvido.';
  END IF;

  SELECT * INTO v_matricula FROM public.matriculas WHERE id = p_matricula_id AND escola_id = v_escola_id;
  IF v_matricula.id IS NULL THEN
    RAISE EXCEPTION 'Matrícula com ID % não encontrada.', p_matricula_id;
  END IF;

  IF public.canonicalize_matricula_status_text(v_matricula.status)
     <> 'concluido' OR v_matricula.ativo IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'LIFECYCLE_HISTORY_NOT_FINAL: matrícula sem fecho académico confirmado' USING ERRCODE='23514';
  END IF;

  SELECT public.user_has_role_in_school(v_escola_id, ARRAY['secretaria', 'admin', 'admin_escola'])
  INTO v_has_permission;
  IF NOT v_has_permission THEN
    RAISE EXCEPTION 'AUTH: Permissão negada.';
  END IF;

  SELECT hsl.* INTO v_snapshot_lock
  FROM public.historico_snapshot_locks hsl
  WHERE hsl.escola_id = v_escola_id
    AND hsl.matricula_id = p_matricula_id
  ORDER BY hsl.updated_at DESC
  LIMIT 1;

  IF v_snapshot_lock.id IS NOT NULL AND v_snapshot_lock.status = 'fechado' THEN
    RAISE EXCEPTION 'LEGAL_LOCK: Histórico legal já congelado para esta matrícula. Reabertura auditada obrigatória.';
  END IF;

  SELECT h.* INTO v_existing FROM public.historico_anos h
  WHERE h.escola_id=v_escola_id AND h.aluno_id=v_matricula.aluno_id
    AND h.ano_letivo=v_matricula.ano_letivo FOR UPDATE;
  IF v_existing.id IS NOT NULL THEN
    IF v_existing.matricula_id IS DISTINCT FROM p_matricula_id
       OR v_existing.snapshot_status='fechado' THEN
      RAISE EXCEPTION 'ACADEMIC_HISTORY_CONFLICT: historico ja vinculado ou congelado' USING ERRCODE='23514';
    END IF;
    v_resultado := v_existing.resultado_final;
  END IF;
  IF v_resultado NOT IN ('aprovado','reprovado','concluido') OR v_resultado IS NULL THEN
    v_grade := public.gradeengine_calcular_situacao(p_matricula_id);
    v_resultado := CASE
      WHEN v_grade->>'situacao_final'='reprovado_por_faltas' THEN 'reprovado'
      ELSE v_grade->>'situacao_final' END;
    IF v_resultado NOT IN ('aprovado','reprovado') OR v_resultado IS NULL THEN
      RAISE EXCEPTION 'ACADEMIC_RESULT_REQUIRED: pauta/decisao verificada obrigatoria' USING ERRCODE='23514';
    END IF;
  END IF;
  INSERT INTO public.historico_anos (escola_id, aluno_id, ano_letivo, ano_letivo_id, turma_id, matricula_id, resultado_final, status_final, snapshot_status)
  VALUES (
    v_matricula.escola_id,
    v_matricula.aluno_id,
    v_matricula.ano_letivo,
    v_matricula.session_id,
    v_matricula.turma_id,
    p_matricula_id,
    v_resultado,
    v_resultado,
    'aberto'
  )
  ON CONFLICT (escola_id, aluno_id, ano_letivo) DO UPDATE SET
    turma_id = EXCLUDED.turma_id,
    matricula_id = EXCLUDED.matricula_id,
    ano_letivo_id = EXCLUDED.ano_letivo_id,
    resultado_final = EXCLUDED.resultado_final,
    status_final = EXCLUDED.status_final
  RETURNING id INTO v_historico_ano_id;

  FOR boletim_row IN
    SELECT *
    FROM public.vw_boletim_por_matricula
    WHERE matricula_id = p_matricula_id
  LOOP
    INSERT INTO public.historico_disciplinas (
      historico_ano_id,
      disciplina_id,
      disciplina_nome,
      nota_final,
      status_final,
      notas_detalhe
    )
    VALUES (
      v_historico_ano_id,
      boletim_row.disciplina_id,
      boletim_row.disciplina_nome,
      boletim_row.nota_final,
      CASE
        WHEN boletim_row.nota_final IS NULL THEN NULL -- ausência de nota não equivale a reprovação na disciplina
        WHEN boletim_row.nota_final >= 9.5 THEN 'aprovado'
        ELSE 'reprovado'
      END,
      boletim_row.notas_por_tipo
    )
    ON CONFLICT (historico_ano_id, disciplina_id) DO UPDATE SET
      disciplina_nome = EXCLUDED.disciplina_nome,
      nota_final = EXCLUDED.nota_final,
      status_final = EXCLUDED.status_final,
      notas_detalhe = EXCLUDED.notas_detalhe;
  END LOOP;

  INSERT INTO public.audit_logs (escola_id, actor_id, action, entity, entity_id, portal, details)
  VALUES (
    v_matricula.escola_id,
    auth.uid(),
    'HISTORICO_ANUAL_GERADO',
    'historico_anos',
    v_historico_ano_id::text,
    'system',
    jsonb_build_object(
      'matricula_id', p_matricula_id,
      'status_final_matricula', v_matricula.status,
      'snapshot_status', 'aberto'
    )
  );

  RETURN v_historico_ano_id;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.historico_set_snapshot_state(p_escola_id uuid, p_matricula_ids uuid[], p_ano_letivo_id uuid, p_novo_estado text, p_motivo text, p_run_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_actor_id uuid := auth.uid();
  v_escola_id uuid := public.current_tenant_escola_id();
  v_has_permission boolean;
  v_row record;
  v_updated int := 0;
  v_new_status text := lower(trim(p_novo_estado));
  v_current_lock record;
BEGIN
  IF v_escola_id IS NULL OR p_escola_id IS DISTINCT FROM v_escola_id THEN
    RAISE EXCEPTION 'AUTH: escola_id inválido.';
  END IF;

  SELECT public.user_has_role_in_school(v_escola_id, ARRAY['admin', 'admin_escola', 'staff_admin', 'diretor', 'secretaria', 'admin_secretaria', 'admin_secretario', 'admin_financeiro'])
    INTO v_has_permission;
  IF NOT v_has_permission THEN
    RAISE EXCEPTION 'AUTH: Permissão negada para alterar estado de snapshot histórico.';
  END IF;

  IF v_new_status NOT IN ('aberto', 'fechado', 'reaberto') THEN
    RAISE EXCEPTION 'LOGIC: estado inválido (%). Use aberto|fechado|reaberto.', p_novo_estado;
  END IF;

  IF v_new_status = 'reaberto' AND (p_motivo IS NULL OR btrim(p_motivo) = '') THEN
    RAISE EXCEPTION 'LOGIC: motivo é obrigatório para reabertura.';
  END IF;

  -- A verified documentary legal lock cannot be reopened or closed by
  -- financial aliases or ordinary secretariat staff through a direct RPC.
  IF EXISTS (
    SELECT 1 FROM public.matriculas m
    WHERE m.escola_id=p_escola_id
      AND m.id=ANY(p_matricula_ids)
      AND m.status_fecho_origem='override_admin'
  ) AND NOT EXISTS (
    SELECT 1 FROM public.escola_users eu
    WHERE eu.escola_id=p_escola_id AND eu.user_id=v_actor_id
      AND eu.papel IN ('secretaria','admin_secretaria','admin_secretario','admin_financeiro','admin','admin_escola','staff_admin','diretor')
  ) THEN
    RAISE EXCEPTION 'HISTORICAL_SNAPSHOT_AUTH_FORBIDDEN: decisão histórica exige direção'
      USING ERRCODE='42501';
  END IF;

  -- Even a director cannot call the generic snapshot RPC to close an
  -- unratified override_admin decision. Enforce this in PostgreSQL, not only
  -- in the Balcão API. Fail closed if grades were recorded meanwhile.
  IF v_new_status='fechado' AND EXISTS (
    SELECT 1 FROM public.matriculas m
    JOIN public.historico_anos h
      ON h.escola_id=m.escola_id AND h.matricula_id=m.id
      AND h.aluno_id=m.aluno_id AND h.ano_letivo=m.ano_letivo
      AND h.ano_letivo_id=p_ano_letivo_id
    WHERE m.escola_id=p_escola_id AND m.id=ANY(p_matricula_ids)
      AND m.status_fecho_origem='override_admin'
      AND (
        h.resultado_final NOT IN ('aprovado','reprovado','concluido')
        OR (EXISTS (
          SELECT 1 FROM public.notas n
          WHERE n.escola_id=m.escola_id AND n.matricula_id=m.id
        ) AND NOT public.curtume_2025_notas_conferidas_validas(m.escola_id,m.id))
        OR NOT EXISTS (
          SELECT 1 FROM public.audit_logs a
          WHERE a.escola_id=m.escola_id AND a.entity_id=m.id::text
            AND a.actor_id IS NOT NULL
            AND a.action='MATRICULA_ORIGEM_RESULTADO_ACADEMICO_REGISTADO'
            AND a.details->>'historico_ano_id'=h.id::text
            AND a.details->>'resultado_final'=h.resultado_final
            AND a.details->>'fonte'='declaracao_administrativa_escola'
            AND a.details->>'ratificacao'='true'
            AND a.details->>'papel_autorizado'
              IN ('secretaria','admin_secretaria','admin_secretario','admin_financeiro','admin','admin_escola','staff_admin','diretor')
            AND length(btrim(coalesce(a.details->>'referencia_documental','')))>=8
            AND length(btrim(coalesce(a.details->>'motivo','')))>=12
        )
      )
  ) THEN
    RAISE EXCEPTION 'HISTORICAL_RATIFICATION_REQUIRED: fecho exige decisão documental ratificada e sem notas divergentes'
      USING ERRCODE='23514';
  END IF;

  FOR v_row IN
    SELECT m.id AS matricula_id, m.aluno_id
    FROM public.matriculas m
    WHERE m.escola_id = v_escola_id
      AND m.id = ANY(p_matricula_ids)
  LOOP
    SELECT * INTO v_current_lock
    FROM public.historico_snapshot_locks hsl
    WHERE hsl.escola_id = v_escola_id
      AND hsl.ano_letivo_id = p_ano_letivo_id
      AND hsl.matricula_id = v_row.matricula_id
    FOR UPDATE;

    INSERT INTO public.historico_snapshot_locks (
      escola_id,
      ano_letivo_id,
      matricula_id,
      status,
      lock_run_id,
      lock_job_id,
      lock_step,
      lock_reason,
      locked_at,
      reopened_at,
      reopened_by,
      reopened_reason,
      allow_reopen
    )
    VALUES (
      v_escola_id,
      p_ano_letivo_id,
      v_row.matricula_id,
      v_new_status,
      p_run_id,
      p_run_id,
      CASE WHEN v_new_status = 'fechado' THEN 'GENERATING_HISTORY' ELSE NULL END,
      CASE WHEN v_new_status = 'fechado' THEN p_motivo ELSE NULL END,
      CASE WHEN v_new_status = 'fechado' THEN now() ELSE v_current_lock.locked_at END,
      CASE WHEN v_new_status = 'reaberto' THEN now() ELSE NULL END,
      CASE WHEN v_new_status = 'reaberto' THEN v_actor_id ELSE NULL END,
      CASE WHEN v_new_status = 'reaberto' THEN p_motivo ELSE NULL END,
      CASE WHEN v_new_status = 'reaberto' THEN true ELSE false END
    )
    ON CONFLICT (escola_id, ano_letivo_id, matricula_id)
    DO UPDATE SET
      status = EXCLUDED.status,
      lock_run_id = EXCLUDED.lock_run_id,
      lock_job_id = EXCLUDED.lock_job_id,
      lock_step = EXCLUDED.lock_step,
      lock_reason = COALESCE(EXCLUDED.lock_reason, public.historico_snapshot_locks.lock_reason),
      locked_at = COALESCE(EXCLUDED.locked_at, public.historico_snapshot_locks.locked_at),
      reopened_at = EXCLUDED.reopened_at,
      reopened_by = EXCLUDED.reopened_by,
      reopened_reason = EXCLUDED.reopened_reason,
      allow_reopen = EXCLUDED.allow_reopen,
      updated_at = now();

    UPDATE public.historico_anos ha
      SET snapshot_status = v_new_status,
          snapshot_lock_run_id = p_run_id,
          snapshot_locked_at = CASE WHEN v_new_status = 'fechado' THEN now() ELSE ha.snapshot_locked_at END,
          snapshot_reopened_at = CASE WHEN v_new_status = 'reaberto' THEN now() ELSE ha.snapshot_reopened_at END,
          snapshot_reopened_by = CASE WHEN v_new_status = 'reaberto' THEN v_actor_id ELSE ha.snapshot_reopened_by END,
          snapshot_reopen_reason = CASE WHEN v_new_status = 'reaberto' THEN p_motivo ELSE ha.snapshot_reopen_reason END
    WHERE ha.escola_id = v_escola_id
      AND ha.ano_letivo_id = p_ano_letivo_id
      AND ha.matricula_id = v_row.matricula_id;

    INSERT INTO public.audit_logs (escola_id, actor_id, action, entity, entity_id, portal, details)
    VALUES (
      v_escola_id,
      v_actor_id,
      CASE WHEN v_new_status = 'reaberto' THEN 'HISTORICO_SNAPSHOT_REABERTO' ELSE 'HISTORICO_SNAPSHOT_ESTADO_ALTERADO' END,
      'historico_snapshot_locks',
      v_row.matricula_id::text,
      'secretaria',
      jsonb_build_object(
        'ano_letivo_id', p_ano_letivo_id,
        'matricula_id', v_row.matricula_id,
        'novo_estado', v_new_status,
        'run_id', p_run_id,
        'motivo', p_motivo
      )
    );

    v_updated := v_updated + 1;
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'updated', v_updated, 'novo_estado', v_new_status);
END;
$function$
;
CREATE OR REPLACE FUNCTION public.cutover_ano_letivo_v3(p_escola_id uuid, p_from_session_id uuid, p_to_session_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_tenant_escola_id uuid := public.current_tenant_escola_id();
  v_actor_id uuid := auth.uid();
  v_has_permission boolean;
  v_from_ano int;
  v_to_ano int;
  v_pautas_pendentes int := 0;
  v_matriculas_sem_final int := 0;
  v_snapshot_pendentes int := 0;
  v_curriculos_pendentes int := 0;
  v_target_missing int := 0;
  v_processed_turmas int := 0;
  v_summary jsonb := '[]'::jsonb;
  v_row record;
  v_run_id uuid := gen_random_uuid();
  v_result record;
BEGIN
  -- Reuse the session authority when the school-staff security migration is installed.
  -- Do not allow SECURITY DEFINER to bypass its restrictive table policies.
  IF pg_catalog.to_regprocedure('public.klasse_auth_session_live()') IS NOT NULL THEN
    IF public.klasse_auth_session_live() IS DISTINCT FROM TRUE THEN
      RAISE EXCEPTION 'ACADEMIC_SESSION_NOT_LIVE' USING ERRCODE='42501';
    END IF;
  END IF;
  IF v_actor_id IS NULL OR v_tenant_escola_id IS NULL OR p_escola_id IS DISTINCT FROM v_tenant_escola_id THEN
    RAISE EXCEPTION 'AUTH: escola_id invalido.';
  END IF;

  SELECT public.user_has_role_in_school(v_tenant_escola_id, ARRAY['admin', 'admin_escola', 'staff_admin', 'admin_financeiro', 'diretor', 'super_admin'])
    INTO v_has_permission;
  IF v_has_permission IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'AUTH: permissao negada.';
  END IF;

  IF p_from_session_id = p_to_session_id THEN
    RAISE EXCEPTION 'VALIDATION: sessoes de origem e destino devem ser diferentes.';
  END IF;

  -- Serialize the official writers per school, before any year-row locks.
  PERFORM 1 FROM public.escolas WHERE id=p_escola_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ACADEMIC_SCHOOL_NOT_FOUND' USING ERRCODE='23503'; END IF;

  SELECT ano
    INTO v_from_ano
  FROM public.anos_letivos
  WHERE id = p_from_session_id
    AND escola_id = p_escola_id
  FOR UPDATE;

  SELECT ano
    INTO v_to_ano
  FROM public.anos_letivos
  WHERE id = p_to_session_id
    AND escola_id = p_escola_id
  FOR UPDATE;

  IF v_from_ano IS NULL OR v_to_ano IS NULL THEN
    RAISE EXCEPTION 'VALIDATION: ano letivo de origem/destino invalido.';
  END IF;

  IF v_to_ano <= v_from_ano THEN
    RAISE EXCEPTION 'VALIDATION: ano letivo destino deve ser posterior ao ano origem.';
  END IF;

  IF v_to_ano<>v_from_ano+1 OR NOT EXISTS (
    SELECT 1 FROM public.anos_letivos WHERE escola_id=p_escola_id AND id=p_from_session_id AND ativo IS TRUE
  ) OR NOT EXISTS (
    SELECT 1 FROM public.anos_letivos WHERE escola_id=p_escola_id AND id=p_to_session_id
      AND ativo IS FALSE AND arquivado_em IS NULL
  ) THEN RAISE EXCEPTION 'ACADEMIC_YEAR_INVALID_TRANSITION' USING ERRCODE='23514'; END IF;
  IF v_to_ano>=2026 AND (internal.med_year_readiness(p_escola_id,p_to_session_id)->>'ok')::boolean IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'MED_YEAR_NOT_READY' USING ERRCODE='23514';
  END IF;

  SELECT count(*)
    INTO v_pautas_pendentes
  FROM public.turmas t
  WHERE t.escola_id = p_escola_id
    AND t.session_id = p_from_session_id
    AND NOT EXISTS (
      SELECT 1
      FROM public.pautas_oficiais po
      WHERE po.escola_id = p_escola_id
        AND po.turma_id = t.id
        AND po.tipo = 'anual'
        AND po.status = 'SUCCESS'
        AND EXISTS (
          SELECT 1
          FROM public.periodos_letivos pl
          WHERE pl.id = po.periodo_letivo_id
            AND pl.escola_id = p_escola_id
            AND pl.ano_letivo_id = p_from_session_id
        )
    );

  SELECT count(*)
    INTO v_matriculas_sem_final
  FROM public.matriculas m
  WHERE m.escola_id = p_escola_id
    AND m.session_id = p_from_session_id
    AND lower(coalesce(m.status, '')) NOT IN (
      'concluido',
      'reprovado',
      'reprovada',
      'reprovado_por_faltas',
      'transferido',
      'inativo',
      'desistente',
      'trancado'
    );

  SELECT count(*)
    INTO v_snapshot_pendentes
  FROM public.matriculas m
  WHERE m.escola_id = p_escola_id
    AND m.session_id = p_from_session_id
    AND NOT EXISTS (
      SELECT 1
      FROM public.historico_snapshot_locks hsl
      WHERE hsl.escola_id = p_escola_id
        AND hsl.ano_letivo_id = p_from_session_id
        AND hsl.matricula_id = m.id
        AND hsl.status = 'fechado'
    );

  WITH target_classes AS (
    SELECT DISTINCT t.curso_id, t.classe_id
    FROM public.turmas t
    WHERE t.escola_id = p_escola_id
      AND t.session_id = p_to_session_id
  ), published AS (
    SELECT DISTINCT cc.curso_id, cc.classe_id
    FROM public.curso_curriculos cc
    WHERE cc.escola_id = p_escola_id
      AND cc.ano_letivo_id = p_to_session_id
      AND cc.status = 'published'
      AND cc.classe_id IS NOT NULL
  )
  SELECT count(*)
    INTO v_curriculos_pendentes
  FROM target_classes tc
  WHERE NOT EXISTS (
    SELECT 1
    FROM published p
    WHERE p.curso_id = tc.curso_id
      AND p.classe_id = tc.classe_id
  );

  WITH concluded_source AS (
    SELECT DISTINCT t.id, t.curso_id, t.turno, t.letra, t.classe_num
    FROM public.turmas t
    JOIN public.matriculas m
      ON m.turma_id = t.id
     AND m.escola_id = p_escola_id
     AND m.session_id = p_from_session_id
     AND lower(coalesce(m.status, '')) IN ('concluido','concluida','aprovado','aprovada')
    WHERE t.escola_id = p_escola_id
      AND t.session_id = p_from_session_id
      AND EXISTS (
        SELECT 1
        FROM public.classes c_next
        WHERE c_next.escola_id = p_escola_id
          AND c_next.curso_id = t.curso_id
          AND c_next.numero = public.turma_classe_numero(t.id) + 1
      )
  )
  SELECT count(*)
    INTO v_target_missing
  FROM concluded_source s
  WHERE NOT EXISTS (
    SELECT 1
    FROM public.turmas t_dest
    WHERE t_dest.escola_id = p_escola_id
      AND t_dest.session_id = p_to_session_id
      AND t_dest.curso_id = s.curso_id
      AND public.turma_classe_numero(t_dest.id) = public.turma_classe_numero(s.id) + 1
      AND t_dest.turno IS NOT DISTINCT FROM s.turno
      AND t_dest.letra IS NOT DISTINCT FROM s.letra
  );

  IF v_pautas_pendentes > 0
     OR v_matriculas_sem_final > 0
     OR v_snapshot_pendentes > 0
     OR v_curriculos_pendentes > 0
     OR v_target_missing > 0 THEN
    RAISE EXCEPTION 'PREREQUISITE_FAILED: pautas=%, matriculas_sem_final=%, snapshots=%, curriculos_destino=%, turmas_destino=%',
      v_pautas_pendentes,
      v_matriculas_sem_final,
      v_snapshot_pendentes,
      v_curriculos_pendentes,
      v_target_missing;
  END IF;

  FOR v_row IN
    SELECT
      t_old.id AS origem_turma_id,
      t_dest.id AS destino_turma_id
    FROM public.turmas t_old
    JOIN public.turmas t_dest
      ON t_dest.escola_id = p_escola_id
     AND t_dest.session_id = p_to_session_id
     AND t_dest.curso_id = t_old.curso_id
     AND public.turma_classe_numero(t_dest.id) = public.turma_classe_numero(t_old.id) + 1
     AND t_dest.turno IS NOT DISTINCT FROM t_old.turno
     AND t_dest.letra IS NOT DISTINCT FROM t_old.letra
    WHERE t_old.escola_id = p_escola_id
      AND t_old.session_id = p_from_session_id
  LOOP
    SELECT *
      INTO v_result
    FROM public.rematricula_em_massa(p_escola_id, v_row.origem_turma_id, v_row.destino_turma_id);

    IF jsonb_typeof(v_result.errors) IS DISTINCT FROM 'array'
       OR jsonb_array_length(v_result.errors)<>0 THEN
      RAISE EXCEPTION 'ACADEMIC_CUTOVER_ENROLMENT_FAILED' USING ERRCODE='23514';
    END IF;
    v_processed_turmas := v_processed_turmas + 1;
    v_summary := v_summary || jsonb_build_array(jsonb_build_object(
      'origem_turma_id', v_row.origem_turma_id,
      'destino_turma_id', v_row.destino_turma_id,
      'inserted', v_result.inserted,
      'skipped', v_result.skipped,
      'errors', v_result.errors
    ));
  END LOOP;

  UPDATE public.anos_letivos
     SET ativo = false, updated_at = now()
   WHERE escola_id = p_escola_id AND id <> p_to_session_id AND ativo IS TRUE;

  UPDATE public.anos_letivos
     SET ativo = true, updated_at = now()
   WHERE escola_id = p_escola_id AND id = p_to_session_id;

  INSERT INTO public.audit_logs (escola_id, actor_id, action, entity, entity_id, details, portal)
  VALUES (
    p_escola_id,
    v_actor_id,
    'ANO_LETIVO_CUTOVER_V3',
    'anos_letivos',
    p_to_session_id::text,
    jsonb_build_object(
      'run_id', v_run_id,
      'from_session_id', p_from_session_id,
      'to_session_id', p_to_session_id,
      'from_ano', v_from_ano,
      'to_ano', v_to_ano,
      'processed_turmas', v_processed_turmas,
      'rematricula_summary', v_summary,
      'at', now()
    ),
    'admin'
  );

  RETURN jsonb_build_object(
    'ok', true,
    'run_id', v_run_id,
    'from_session_id', p_from_session_id,
    'to_session_id', p_to_session_id,
    'processed_turmas', v_processed_turmas,
    'rematricula_summary', v_summary
  );
END;
$function$
;
CREATE OR REPLACE FUNCTION public.get_pedagogico_prontidao_lancamentos(p_escola_id uuid, p_turma_id uuid, p_trimestre integer)
 RETURNS TABLE(turma_disciplina_id uuid, disciplina_nome text, professor_nome text, tipo text, total_alunos integer, notas_lancadas integer, pendentes integer, percentual_lancado numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF p_escola_id IS NULL OR p_turma_id IS NULL OR p_trimestre IS NULL THEN
    RETURN;
  END IF;

  -- SEGURANÇA: Validar Tenant e Autorização conforme padrão do Monorepo
  IF p_escola_id IS DISTINCT FROM public.current_tenant_escola_id() THEN
    RAISE EXCEPTION 'AUTH: escola_id inválido.';
  END IF;

  IF NOT public.user_has_role_in_school(p_escola_id, ARRAY['admin_escola','admin','secretaria','staff_admin']) THEN
    RAISE EXCEPTION 'AUTH: Permissão negada.';
  END IF;

  RETURN QUERY
  SELECT
    mp.turma_disciplina_id,
    mp.disciplina_nome::text,
    COALESCE(prof.nome, 'Sem Professor')::text AS professor_nome,
    mp.tipo::text,
    mp.total_alunos::integer,
    mp.notas_lancadas::integer,
    mp.pendentes::integer,
    CASE
      WHEN mp.total_alunos = 0 THEN 100.0
      ELSE ROUND((mp.notas_lancadas::numeric / mp.total_alunos::numeric) * 100.0, 1)
    END::numeric AS percentual_lancado
  FROM internal.mv_professor_pendencias mp
  LEFT JOIN public.profiles prof ON prof.user_id = mp.profile_id
  WHERE mp.escola_id = p_escola_id
    AND mp.turma_id = p_turma_id
    AND mp.trimestre = p_trimestre
  ORDER BY mp.disciplina_nome, mp.tipo;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.get_turma_notas_pendentes_detalhe(p_escola_id uuid, p_turma_id uuid, p_trimestre integer)
 RETURNS TABLE(aluno_id uuid, aluno_nome text, numero_processo text, disciplina_nome text, tipo_avaliacao text, professor_nome text, professor_telefone text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF p_escola_id IS NULL OR p_turma_id IS NULL OR p_trimestre IS NULL THEN
    RETURN;
  END IF;

  -- SEGURANÇA: Validar Tenant e Autorização conforme padrão do Monorepo
  IF p_escola_id IS DISTINCT FROM public.current_tenant_escola_id() THEN
    RAISE EXCEPTION 'AUTH: escola_id inválido.';
  END IF;

  IF NOT public.user_has_role_in_school(p_escola_id, ARRAY['admin_escola','admin','secretaria','staff_admin']) THEN
    RAISE EXCEPTION 'AUTH: Permissão negada.';
  END IF;

  RETURN QUERY
  SELECT
    a.id AS aluno_id,
    a.nome::text AS aluno_nome,
    COALESCE(a.numero_processo_legado, a.numero_processo)::text AS numero_processo,
    dc.nome::text AS disciplina_nome,
    et.tipo_avaliacao::text,
    COALESCE(prof.nome, 'Sem Professor')::text AS professor_nome,
    COALESCE(prof.telefone, '')::text AS professor_telefone
  FROM public.matriculas m
  JOIN public.alunos a ON m.aluno_id = a.id
  JOIN public.turma_disciplinas td ON td.turma_id = m.turma_id
  JOIN public.curso_matriz cm ON cm.id = td.curso_matriz_id
  JOIN public.disciplinas_catalogo dc ON dc.id = cm.disciplina_id
  LEFT JOIN public.professores pr ON pr.id = td.professor_id
  LEFT JOIN public.profiles prof ON prof.user_id = pr.profile_id
  CROSS JOIN (SELECT unnest(ARRAY['MAC', 'NPP', 'NPT']) AS tipo_avaliacao) et
  LEFT JOIN public.avaliacoes av 
    ON av.turma_disciplina_id = td.id 
    AND av.trimestre = p_trimestre 
    AND upper(av.tipo) = et.tipo_avaliacao
  LEFT JOIN public.notas n 
    ON n.avaliacao_id = av.id 
    AND n.matricula_id = m.id
  WHERE m.escola_id = p_escola_id
    AND m.turma_id = p_turma_id
    AND m.status IN ('ativa', 'ativo', 'active')
    AND COALESCE(td.conta_para_media_med, true) IS TRUE
    AND (n.id IS NULL OR n.valor IS NULL)
    AND (n.is_isento IS NULL OR n.is_isento IS FALSE)
  ORDER BY a.nome, dc.nome, et.tipo_avaliacao;
END;
$function$
;
CREATE TABLE public.fixture_closure_writer_baseline AS SELECT oid,proowner,proacl,prosecdef,pronargdefaults FROM pg_proc WHERE proname IN ('fechar_periodo_academico','finalizar_matricula_blindada','gerar_historico_anual','historico_set_snapshot_state','cutover_ano_letivo_v3','get_pedagogico_prontidao_lancamentos','get_turma_notas_pendentes_detalhe') AND pronamespace='public'::regnamespace;
