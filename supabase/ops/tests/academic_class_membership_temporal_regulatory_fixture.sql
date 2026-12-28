-- Exact production regulatory reader bodies. The raw guards are tested
-- before reaching the full regulatory calculation. The scope helper is
-- exact; actor authority functions below are explicitly synthetic.
CREATE TABLE public.escola_users(escola_id uuid,user_id uuid,papel text);
CREATE TABLE public.aluno_falta_justificacoes(escola_id uuid,matricula_id uuid,frequencia_id uuid,status text);
CREATE FUNCTION public.portal_user_can_access_aluno(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION internal.klasse_grade_trusted() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION internal.klasse_grade_staff(s uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT s=public.current_tenant_escola_id() AND public.klasse_auth_session_live()
 AND current_setting('qa.role',true)='admin_escola' $$;
CREATE FUNCTION internal.klasse_grade_portal_owner(uuid,uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION internal.klasse_grade_portal_published(uuid,uuid,integer) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
SET check_function_bodies=false;
CREATE OR REPLACE FUNCTION internal.klasse_raw_resolve_raa_decreto_for_matricula(p_escola_id uuid, p_matricula_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_matricula record;
  v_regime jsonb;
  v_nivel text;
  v_classe integer;
  v_ano integer;
  v_modulo integer;
  v_regime_codigo text;
  v_statuses jsonb := '[]'::jsonb;
  v_ids_negativos jsonb := '[]'::jsonb;
  v_total integer := 0;
  v_negativas integer := 0;
  v_notas_completas boolean := true;
  v_lp boolean := false;
  v_math boolean := false;
  v_especificas integer := 0;
  v_proibida boolean := false;
  v_decision text;
  v_destino text;
  v_motivo text;
  v_base_legal text;
  v_bloqueada boolean := false;
  v_terminal boolean := false;
  v_disciplina record;
  v_result jsonb;
  v_nota numeric;
  v_nome text;
  v_nome_norm text;
  v_classificacao text;
  v_area text; v_absences jsonb; v_attendance_blocked boolean:=false; v_pending_ids jsonb;
BEGIN
  SELECT m.id, m.turma_id, m.escola_id
    INTO v_matricula
  FROM public.matriculas m
  WHERE m.id = p_matricula_id
    AND m.escola_id = p_escola_id
    AND m.aluno_id IS NOT NULL;

  IF v_matricula.id IS NULL THEN
    RETURN NULL;
  END IF;

  v_regime := public.resolve_regime_academico(v_matricula.turma_id);
  IF v_regime->>'politica_academica'='pendente_homologacao_tecnica' THEN
    RETURN internal.raa_technical_progression_pending_v1(v_regime);
  END IF;
  v_nivel := v_regime->>'nivel_ensino';
  v_classe := NULLIF(v_regime->>'classe_num', '')::integer;
  v_ano := NULLIF(v_regime->>'ano_numero', '')::integer;
  v_modulo := NULLIF(v_regime->>'modulo_numero', '')::integer;

  IF v_nivel = 'eja' THEN
    v_regime_codigo := CASE
      WHEN v_modulo = 1 THEN 'eja_modulo_1'
      WHEN v_modulo = 2 THEN 'eja_modulo_2'
      WHEN v_modulo = 3 THEN 'eja_modulo_3'
      WHEN v_ano = 1 THEN 'eja_ano_1'
      WHEN v_ano = 2 THEN 'eja_ano_2'
    END;
  ELSIF v_classe BETWEEN 6 AND 12 THEN
    v_regime_codigo := 'classe_' || v_classe;
  END IF;

  IF v_nivel = 'eja' AND v_regime->>'escala' = 'qualitativa' THEN
    RETURN internal.klasse_raw_resolve_raa_eja_oficial(p_escola_id,p_matricula_id);
  END IF;
  IF v_regime_codigo IS NULL THEN
    RETURN NULL;
  END IF;

  FOR v_disciplina IN
    SELECT DISTINCT
      COALESCE(td.avaliacao_disciplina_id, cm.avaliacao_disciplina_id, cm.disciplina_id) AS disciplina_id,
      COALESCE(dc.nome, '') AS nome,
      COALESCE(td.classificacao, cm.classificacao, '') AS classificacao,
      COALESCE(dc.area, '') AS area
    FROM public.turma_disciplinas td
    LEFT JOIN public.curso_matriz cm ON cm.id = td.curso_matriz_id
      AND cm.escola_id = p_escola_id
    LEFT JOIN public.disciplinas_catalogo dc ON dc.id = COALESCE(td.avaliacao_disciplina_id, cm.avaliacao_disciplina_id, cm.disciplina_id)
      AND dc.escola_id = p_escola_id
    WHERE td.escola_id = p_escola_id
      AND td.turma_id = v_matricula.turma_id
      AND internal.matricula_curricular_eligible_v1(p_escola_id,p_matricula_id,td.id)
      AND COALESCE(td.conta_para_media_med, cm.conta_para_media_med, true)
      AND COALESCE(td.avaliacao_disciplina_id, cm.avaliacao_disciplina_id, cm.disciplina_id) IS NOT NULL
  LOOP
    v_total := v_total + 1;
    v_result := internal.klasse_raw_resolve_estado_resultado(p_matricula_id, v_disciplina.disciplina_id);
    v_nota := NULLIF(v_result->>'nota', '')::numeric;
    v_nome := v_disciplina.nome;
    v_nome_norm := lower(public.immutable_unaccent(v_nome));
    v_classificacao := lower(v_disciplina.classificacao);
    v_area := lower(v_disciplina.area);

    IF v_nota IS NULL THEN
      v_notas_completas := false;
    ELSE
      IF v_regime_codigo NOT IN ('eja_modulo_1', 'eja_modulo_2') AND v_nota < (CASE WHEN v_regime_codigo IN ('classe_6','eja_modulo_3') THEN 5 ELSE 10 END) THEN
        v_negativas := v_negativas + 1;
        v_ids_negativos := v_ids_negativos || jsonb_build_array(v_disciplina.disciplina_id);
        IF (v_regime_codigo IN ('classe_7', 'classe_8', 'classe_10', 'classe_11', 'eja_ano_1') AND v_nota < 7) OR (v_regime_codigo IN ('classe_9', 'classe_12', 'eja_ano_2') AND v_nota < 6) OR (v_nota < 3 AND v_regime_codigo IN ('classe_6', 'eja_modulo_3')) THEN
          v_proibida := true;
        END IF;
        IF v_nota < 6 AND v_regime_codigo IN ('classe_9', 'classe_12', 'eja_ano_2') THEN
          v_proibida := true;
        END IF;
        v_lp := v_lp OR v_nome_norm LIKE '%lingua portuguesa%' OR v_nome_norm = 'portugues';
        v_math := v_math OR v_nome_norm LIKE '%matemat%';
        v_especificas := v_especificas + CASE WHEN v_classificacao = 'especifica' OR v_area LIKE '%especific%' THEN 1 ELSE 0 END;
      END IF;
    END IF;

    v_statuses := v_statuses || jsonb_build_array(jsonb_build_object(
      'disciplina_id', v_disciplina.disciplina_id,
      'status', COALESCE(v_result->>'status', 'pendente_dados'),
      'nota_final', v_nota
    ));
  END LOOP;

  IF v_total = 0 OR NOT v_notas_completas THEN
    RETURN NULL;
  END IF;

  IF EXISTS(SELECT 1 FROM jsonb_array_elements(v_statuses) item WHERE item->>'status'='reprovado_por_indisciplina') THEN
    RETURN jsonb_build_object('decision','retido_por_indisciplina','destino','mesma_etapa','motivo','indisciplina_grave','efetivacao_matricula_bloqueada',true,'regime',v_regime,'disciplinas',v_statuses,'disciplina_ids_pendentes',v_ids_negativos,'etapa_destino',v_regime);
  END IF;
  v_absences:=public.raa_faltas_atuais(p_escola_id,p_matricula_id);
  SELECT EXISTS(SELECT 1 FROM public.turma_disciplinas td JOIN public.disciplinas_catalogo dc ON dc.id=td.avaliacao_disciplina_id AND dc.escola_id=p_escola_id
    CROSS JOIN LATERAL jsonb_array_elements_text(coalesce(v_absences->'faltas_por_turma_disciplina'->td.id::text,'[]'::jsonb)) value
    WHERE td.escola_id=p_escola_id AND td.turma_id=v_matricula.turma_id
      AND value::numeric >= CASE WHEN coalesce(td.carga_horaria_semanal,dc.carga_horaria_semana,0)<=1 THEN 3 WHEN coalesce(td.carga_horaria_semanal,dc.carga_horaria_semana,0)=2 THEN 4 ELSE 5 END) INTO v_attendance_blocked;
  IF v_attendance_blocked THEN
    RETURN jsonb_build_object('decision','retido_por_faltas','destino','mesma_etapa','motivo','faltas','efetivacao_matricula_bloqueada',true,'regime',v_regime,'disciplinas',v_statuses,'disciplina_ids_pendentes',v_ids_negativos,'etapa_destino',v_regime);
  END IF;
  v_terminal := v_regime_codigo IN ('classe_6', 'classe_9', 'classe_12', 'eja_modulo_3', 'eja_ano_2');

  IF v_regime_codigo IN ('classe_7', 'classe_8', 'eja_ano_1') THEN
    v_proibida := v_proibida OR (v_lp AND v_math) OR v_negativas > 2;
    IF v_negativas = 0 THEN
      v_decision := 'transitou'; v_destino := 'proxima_etapa'; v_motivo := 'sem_pendencias'; v_base_legal := 'Arts. 23.º/1 e 26.º/4.';
    ELSIF NOT v_proibida THEN
      v_decision := 'inscricao_condicional'; v_destino := 'proxima_etapa'; v_motivo := 'negativas_faixa_legal'; v_base_legal := 'Arts. 23.º/2-5 e 26.º/5-7.';
      v_bloqueada := v_regime_codigo IN ('classe_8', 'eja_ano_1');
    ELSE
      v_decision := 'retido'; v_destino := 'mesma_etapa'; v_motivo := 'combinacao_proibida'; v_base_legal := 'Arts. 23.º/2 e 26.º/5.'; v_bloqueada := true;
    END IF;
  ELSIF v_regime_codigo IN ('classe_10', 'classe_11') THEN
    v_proibida := v_proibida OR v_negativas > 3 OR (v_lp AND v_especificas >= 2);
    IF v_negativas = 0 THEN
      v_decision := 'transitou'; v_destino := 'proxima_etapa'; v_motivo := 'sem_pendencias'; v_base_legal := 'Art. 23.º/9.';
    ELSIF NOT v_proibida THEN
      v_decision := 'inscricao_condicional'; v_destino := 'proxima_etapa'; v_motivo := 'negativas_faixa_legal'; v_base_legal := 'Art. 23.º/9-13.';
      v_bloqueada := v_regime_codigo = 'classe_11';
    ELSE
      v_decision := 'retido'; v_destino := 'mesma_etapa'; v_motivo := 'combinacao_proibida'; v_base_legal := 'Art. 23.º/10.'; v_bloqueada := true;
    END IF;
  ELSIF v_regime_codigo = 'classe_6' THEN
    v_proibida := v_proibida OR v_negativas <> 2 OR (v_lp AND v_math);
    IF v_negativas = 0 THEN
      v_decision := 'concluiu'; v_destino := 'conclusao'; v_motivo := 'sem_pendencias'; v_base_legal := 'Art. 23.º/6.';
    ELSIF NOT v_proibida THEN
      v_decision := 'recurso'; v_destino := 'mesma_etapa'; v_motivo := 'negativas_faixa_legal'; v_base_legal := 'Art. 33.º/1-5.'; v_bloqueada := true;
    ELSE
      v_decision := 'retido'; v_destino := 'mesma_etapa'; v_motivo := 'combinacao_proibida'; v_base_legal := 'Art. 33.º/5.'; v_bloqueada := true;
    END IF;
  ELSIF v_regime_codigo = 'eja_modulo_3' THEN
    v_proibida := v_proibida OR v_negativas <> 1;
    IF v_negativas = 0 THEN
      v_decision := 'concluiu'; v_destino := 'conclusao'; v_motivo := 'sem_pendencias'; v_base_legal := 'Art. 26.º/1.';
    ELSIF NOT v_proibida THEN
      v_decision := 'recurso'; v_destino := 'mesma_etapa'; v_motivo := 'negativas_faixa_legal'; v_base_legal := 'Art. 33.º/6.'; v_bloqueada := true;
    ELSE
      v_decision := 'retido'; v_destino := 'mesma_etapa'; v_motivo := 'combinacao_proibida'; v_base_legal := 'Art. 33.º/6.'; v_bloqueada := true;
    END IF;
  ELSIF v_regime_codigo IN ('classe_9', 'eja_ano_2') THEN
    v_proibida := v_proibida OR v_negativas > 3 OR (v_lp AND v_math);
    IF v_negativas = 0 THEN
      v_decision := 'concluiu'; v_destino := 'conclusao'; v_motivo := 'sem_pendencias'; v_base_legal := 'Arts. 23.º/14 e 26.º/8.';
    ELSIF NOT v_proibida THEN
      v_decision := 'recurso'; v_destino := 'mesma_etapa'; v_motivo := 'negativas_faixa_legal'; v_base_legal := 'Art. 33.º/7.'; v_bloqueada := true;
    ELSE
      v_decision := 'retido'; v_destino := 'mesma_etapa'; v_motivo := 'combinacao_proibida'; v_base_legal := 'Art. 33.º/7.'; v_bloqueada := true;
    END IF;
  ELSIF v_regime_codigo = 'classe_12' THEN
    v_proibida := v_proibida OR v_negativas > 3 OR (v_lp AND v_math AND v_especificas >= 1) OR (v_lp AND v_especificas >= 2) OR (v_math AND v_especificas >= 2);
    IF v_negativas = 0 THEN
      v_decision := 'concluiu'; v_destino := 'conclusao'; v_motivo := 'sem_pendencias'; v_base_legal := 'Art. 23.º/14.';
    ELSIF NOT v_proibida THEN
      v_decision := 'recurso'; v_destino := 'mesma_etapa'; v_motivo := 'negativas_faixa_legal'; v_base_legal := 'Art. 33.º/8.'; v_bloqueada := true;
    ELSE
      v_decision := 'retido'; v_destino := 'mesma_etapa'; v_motivo := 'combinacao_proibida'; v_base_legal := 'Art. 33.º/8/a-c.'; v_bloqueada := true;
    END IF;
  ELSE
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object(
    'decision', v_decision,
    'destino', v_destino,
    'motivo', v_motivo,
    'base_legal', v_base_legal,
    'efetivacao_matricula_bloqueada', v_bloqueada,
    'disciplina_ids_pendentes', v_ids_negativos,
    'disciplinas', v_statuses,
    'regime', v_regime,
    'etapa_destino', CASE WHEN v_destino = 'proxima_etapa' THEN jsonb_build_object('nivel_ensino', v_nivel, 'classe_num', CASE WHEN v_classe IS NOT NULL THEN v_classe + 1 ELSE v_classe END, 'ano_numero', CASE WHEN v_ano IS NOT NULL THEN v_ano + 1 ELSE v_ano END, 'modulo_numero', CASE WHEN v_modulo IS NOT NULL THEN v_modulo + 1 ELSE v_modulo END) ELSE v_regime END
  );
END;
$function$;
REVOKE ALL ON FUNCTION internal.klasse_raw_resolve_raa_decreto_for_matricula(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;


CREATE OR REPLACE FUNCTION internal.klasse_raw_resolve_raa_progression_for_matricula_generic(p_escola_id uuid, p_matricula_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_matricula record;
  v_regime jsonb;
  v_config record;
  v_statuses jsonb := '[]'::jsonb;
  v_status text;
  v_disciplina_id uuid;
  v_has_pending boolean := false;
  v_has_reprovado boolean := false;
  v_has_recurso boolean := false;
  v_has_indisciplina boolean := false;
  v_presenca numeric;
  v_frequencia_min numeric := 75;
  v_decision text;
  v_destino text;
  v_motivo text;
  v_etapa_destino jsonb := NULL;
  v_nivel text;
  v_classe integer;
  v_ano integer;
  v_modulo integer;
  v_exame boolean := false;
BEGIN
  SELECT m.id, m.escola_id, m.turma_id, m.aluno_id
    INTO v_matricula
  FROM public.matriculas m
  WHERE m.id = p_matricula_id
    AND m.escola_id = p_escola_id
    AND m.aluno_id IS NOT NULL;

  IF v_matricula.id IS NULL THEN
    RETURN jsonb_build_object('decision', 'pendente', 'destino', 'aguardar_dados',
      'motivo', 'dados_pendentes', 'disciplina_ids_pendentes', '[]'::jsonb);
  END IF;

  v_regime := public.resolve_regime_academico(v_matricula.turma_id);
  IF v_regime->>'politica_academica'='pendente_homologacao_tecnica' THEN
    RETURN internal.raa_technical_progression_pending_v1(v_regime);
  END IF;

  SELECT cp.permitir_inscricao_condicional, cp.permitir_progressao_com_recurso
    INTO v_config
  FROM public.configuracoes_pedagogicas cp
  WHERE cp.escola_id = p_escola_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'RAA_PROGRESSION_POLICY_NOT_CONFIGURED: política de progressão não configurada';
  END IF;

  v_nivel := v_regime->>'nivel_ensino';
  v_classe := (v_regime->>'classe_num')::integer;
  v_ano := (v_regime->>'ano_numero')::integer;
  v_modulo := (v_regime->>'modulo_numero')::integer;
  v_exame := coalesce((v_regime->>'eh_classe_exame')::boolean, false);

  FOR v_disciplina_id IN
    SELECT DISTINCT COALESCE(td.avaliacao_disciplina_id, cm.avaliacao_disciplina_id, cm.disciplina_id)
    FROM public.turma_disciplinas td
    LEFT JOIN public.curso_matriz cm ON cm.id = td.curso_matriz_id
      AND cm.escola_id = td.escola_id
    WHERE td.escola_id = p_escola_id
      AND td.turma_id = v_matricula.turma_id
      AND internal.matricula_curricular_eligible_v1(p_escola_id,p_matricula_id,td.id)
      AND COALESCE(td.conta_para_media_med, cm.conta_para_media_med, true)
      AND COALESCE(td.avaliacao_disciplina_id, cm.avaliacao_disciplina_id, cm.disciplina_id) IS NOT NULL
  LOOP
    SELECT coalesce(internal.klasse_raw_resolve_estado_resultado(p_matricula_id, v_disciplina_id)->>'status', 'pendente_dados')
      INTO v_status;

    IF v_status NOT IN ('aprovado', 'recurso', 'reprovado', 'reprovado_por_faltas',
                        'reprovado_por_indisciplina', 'pendente_dados', 'pendente_formula') THEN
      RAISE EXCEPTION 'ACADEMIC_RESULT_INVALID: estado académico inválido (%)', v_status;
    END IF;

    v_statuses := v_statuses || jsonb_build_array(jsonb_build_object(
      'disciplina_id', v_disciplina_id, 'status', v_status
    ));
    v_has_pending := v_has_pending OR v_status IN ('pendente_dados', 'pendente_formula');
    v_has_reprovado := v_has_reprovado OR v_status = 'reprovado';
    v_has_recurso := v_has_recurso OR v_status = 'recurso';
    v_has_indisciplina := v_has_indisciplina OR v_status = 'reprovado_por_indisciplina';
  END LOOP;

  SELECT CASE WHEN sum(coalesce(fsp.aulas_previstas, 0)) > 0
    THEN round((sum(coalesce(fsp.aulas_previstas, 0)) - sum(coalesce(fsp.faltas, 0))) * 100.0 /
      sum(coalesce(fsp.aulas_previstas, 0)), 2)
    ELSE NULL END,
    coalesce(max(fsp.frequencia_min_percent), 75)
    INTO v_presenca, v_frequencia_min
  FROM public.frequencia_status_periodo fsp
  WHERE fsp.escola_id = p_escola_id
    AND fsp.matricula_id = p_matricula_id;

  IF jsonb_array_length(v_statuses) = 0 OR v_has_pending THEN
    v_decision := 'pendente'; v_destino := 'aguardar_dados'; v_motivo := 'dados_pendentes';
  ELSIF v_has_indisciplina THEN
    v_decision := 'retido_por_indisciplina'; v_destino := 'mesma_etapa'; v_motivo := 'indisciplina_grave';
    v_etapa_destino := v_regime;
  ELSIF coalesce(v_presenca < v_frequencia_min, false) THEN
    v_decision := 'retido_por_faltas'; v_destino := 'mesma_etapa'; v_motivo := 'faltas';
    v_etapa_destino := v_regime;
  ELSIF v_has_reprovado THEN
    v_decision := 'retido'; v_destino := 'mesma_etapa'; v_motivo := 'aproveitamento';
    v_etapa_destino := v_regime;
  ELSIF v_has_recurso THEN
    IF v_config.permitir_inscricao_condicional AND v_config.permitir_progressao_com_recurso
       AND NOT v_exame THEN
      v_decision := 'inscricao_condicional'; v_destino := 'proxima_etapa'; v_motivo := 'recurso';
    ELSE
      v_decision := 'recurso'; v_destino := 'mesma_etapa'; v_motivo := 'recurso';
      v_etapa_destino := v_regime;
    END IF;
  ELSIF (v_nivel = 'primario' AND v_classe = 6)
     OR (v_nivel = 'secundario' AND v_classe = 12)
     OR (v_nivel = 'eja' AND (v_modulo = 3 OR v_ano = 2))
     OR v_exame THEN
    v_decision := 'concluiu'; v_destino := 'conclusao'; v_motivo := 'sem_pendencias';
  ELSE
    v_decision := 'transitou'; v_destino := 'proxima_etapa'; v_motivo := 'sem_pendencias';
    v_etapa_destino := jsonb_build_object(
      'nivel_ensino', v_nivel,
      'classe_num', CASE WHEN v_nivel IN ('primario', 'secundario') THEN v_classe + 1 ELSE v_classe END,
      'ano_numero', CASE WHEN v_nivel = 'eja' THEN v_ano + 1 ELSE v_ano END,
      'modulo_numero', CASE WHEN v_nivel = 'eja' THEN v_modulo + 1 ELSE v_modulo END
    );
  END IF;

  RETURN jsonb_build_object(
    'decision', v_decision,
    'destino', v_destino,
    'motivo', v_motivo,
    'disciplina_ids_pendentes', coalesce((
      SELECT jsonb_agg(item->>'disciplina_id')
      FROM jsonb_array_elements(v_statuses) item
      WHERE item->>'status' <> 'aprovado'
    ), '[]'::jsonb),
    'disciplinas', v_statuses,
    'frequencia', jsonb_build_object('percentual_presenca', v_presenca, 'frequencia_min_percent', v_frequencia_min),
    'regime', v_regime,
    'etapa_destino', v_etapa_destino
  );
END;
$function$;
REVOKE ALL ON FUNCTION internal.klasse_raw_resolve_raa_progression_for_matricula_generic(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;


CREATE OR REPLACE FUNCTION internal.klasse_raw_resolve_raa_eja_oficial(p_escola_id uuid, p_matricula_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE m public.matriculas%ROWTYPE; regime jsonb; statuses jsonb:='[]'; pending_ids jsonb:='[]';
 negative_ids jsonb:='[]'; d record; total int:=0; complete boolean:=true;
 aulas numeric; presencas numeric; period_count int; frequency_complete boolean; decision text; legal_decision text; destination text;
 reason text; blocked boolean; disciplinary boolean; decree jsonb;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id
   AND eu.user_id=auth.uid() AND eu.papel::text IN
   ('admin','admin_escola','diretor','staff_admin','secretaria','admin_secretaria','secretaria_financeiro','admin_financeiro','professor'))
   AND NOT internal.klasse_grade_portal_owner(p_escola_id,p_matricula_id) AND NOT (auth.uid() IS NULL AND coalesce(current_setting('role',true),'')='service_role') THEN
   RAISE EXCEPTION 'ACADEMIC_FORBIDDEN' USING ERRCODE='42501';
 END IF;
 SELECT * INTO m FROM public.matriculas WHERE escola_id=p_escola_id AND id=p_matricula_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'ACADEMIC_SOURCE_NOT_FOUND' USING ERRCODE='22023'; END IF;
 regime:=public.resolve_regime_academico(m.turma_id);
 IF regime->>'nivel_ensino' IS DISTINCT FROM 'eja' OR regime->>'escala' IS DISTINCT FROM 'qualitativa' THEN RETURN NULL; END IF;
 FOR d IN
   SELECT DISTINCT td.avaliacao_disciplina_id AS disciplina_id,e.suficiente,e.id AS evidence_id
   FROM public.turma_disciplinas td
   LEFT JOIN LATERAL(SELECT a.id,a.suficiente FROM public.raa_eja_avaliacoes_oficiais a
     WHERE a.escola_id=p_escola_id AND a.matricula_id=m.id AND a.disciplina_id=td.avaliacao_disciplina_id
     ORDER BY a.registado_em DESC,a.id DESC LIMIT 1) e ON true
   WHERE td.escola_id=p_escola_id AND td.turma_id=m.turma_id AND td.avaliacao_disciplina_id IS NOT NULL
 LOOP
   total:=total+1;
   complete:=complete AND d.suficiente IS NOT NULL;
   IF d.suficiente IS NULL THEN pending_ids:=pending_ids||jsonb_build_array(d.disciplina_id); END IF;
   IF d.suficiente IS FALSE THEN negative_ids:=negative_ids||jsonb_build_array(d.disciplina_id); END IF;
   statuses:=statuses||jsonb_build_array(jsonb_build_object('disciplina_id',d.disciplina_id,
     'suficiente',d.suficiente,'evidence_id',d.evidence_id,
     'status',CASE WHEN d.suficiente IS NULL THEN 'pendente_dados' WHEN d.suficiente THEN 'aprovado' ELSE 'reprovado' END));
 END LOOP;
 SELECT sum(f.aulas_previstas),sum(f.presencas),count(DISTINCT f.numero),
   bool_and(coalesce(f.aulas_previstas>0 AND f.presencas BETWEEN 0 AND f.aulas_previstas,false))
 INTO aulas,presencas,period_count,frequency_complete
 FROM jsonb_to_recordset(public.balcao_eja_frequencias(p_escola_id,m.id))
 AS f(aulas_previstas integer,presencas integer,numero integer);
  SELECT EXISTS(SELECT 1 FROM public.raa_indisciplina_eventos WHERE escola_id=p_escola_id
   AND matricula_id=m.id AND estado IN ('registado','em_analise') AND impacta_resultado=true) INTO disciplinary;
 IF total=0 OR NOT complete OR period_count<>3 OR frequency_complete IS DISTINCT FROM true OR aulas IS NULL OR aulas<=0 OR presencas IS NULL THEN
   decision:='pendente'; legal_decision:='pendente_dados'; destination:='aguardar_dados'; reason:='dados_pendentes'; blocked:=true;
 ELSIF disciplinary THEN
   decision:='retido_por_indisciplina'; legal_decision:='reprovado_por_indisciplina'; destination:='mesma_etapa'; reason:='indisciplina_grave'; blocked:=true;
 ELSIF presencas*3<aulas*2 THEN
   decision:='retido_por_faltas'; legal_decision:='reprovado_por_faltas'; destination:='mesma_etapa'; reason:='frequencia_eja'; blocked:=true;
 ELSIF jsonb_array_length(negative_ids)>0 THEN
   decision:='retido'; legal_decision:='reprovado'; destination:='mesma_etapa'; reason:='negativas_faixa_legal'; blocked:=true;
 ELSE
   decision:=CASE WHEN regime->>'modulo_numero'='3' THEN 'concluiu' ELSE 'transitou' END;
   legal_decision:=decision; destination:=CASE WHEN decision='concluiu' THEN 'conclusao' ELSE 'proxima_etapa' END;
   reason:='sem_pendencias'; blocked:=false;
 END IF;
 decree:=jsonb_build_object('decision',legal_decision,'motivo',reason,'baseLegal','Art. 26.º: avaliação qualitativa e frequência anual oficial.',
   'elegivelRecurso',false,'exameExtraordinario',false,'efetivacaoMatriculaBloqueada',blocked,
   'disciplinasNegativas',negative_ids,'disciplinasPendentes',pending_ids);
 RETURN jsonb_build_object('decision',decision,'destino',destination,'motivo',reason,'regime',regime,
   'efetivacao_matricula_bloqueada',blocked,'disciplina_ids_pendentes',pending_ids||negative_ids,
   'disciplinas',statuses,'decreto',decree,
   'frequencia',jsonb_build_object('percentual_presenca',CASE WHEN aulas>0 THEN round(presencas*100/aulas,2) ELSE NULL END,
     'frequencia_min_percent',100.0*2/3),
   'etapa_destino',CASE WHEN destination='proxima_etapa' THEN regime||jsonb_build_object('modulo_numero',(regime->>'modulo_numero')::int+1) ELSE regime END);
END;
$function$;
REVOKE ALL ON FUNCTION internal.klasse_raw_resolve_raa_eja_oficial(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;


CREATE OR REPLACE FUNCTION internal.klasse_raw_resolve_raa_progression_for_matricula(p_escola_id uuid, p_matricula_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_legal jsonb;
  v_authorized record;
  v_historic record;
  v_regime jsonb;
  v_terminale boolean;
  v_technical_pending jsonb;
BEGIN
  SELECT public.resolve_regime_academico(m.turma_id) INTO v_regime
  FROM public.matriculas m WHERE m.id=p_matricula_id AND m.escola_id=p_escola_id;
  v_technical_pending:=internal.raa_technical_progression_pending_v1(v_regime);
  IF v_technical_pending IS NOT NULL THEN RETURN v_technical_pending; END IF;
  -- The final legal snapshot is the authority only for a documented
  -- school decision in a valid, approved 2025->2026 historical cohort.
  -- This branch never changes grades or automatically decides an outcome.
  -- The public RAA boundary already authorizes this exact school/enrolment.
  -- Background service has its own existing trusted role, not a fabricated
  -- human context. Preserve the original human tenant check.
  IF (public.safe_auth_uid() IS NOT NULL
      AND public.current_tenant_escola_id() IS NOT DISTINCT FROM p_escola_id)
     OR (internal.klasse_grade_trusted() AND current_setting('role',true)='service_role'
         AND auth.uid() IS NULL)
  THEN
    SELECT m.id AS matricula_id, m.turma_id, h.id AS historico_id,
           h.resultado_final AS resultado
      INTO v_historic
    FROM public.matriculas m
    JOIN public.historico_anos h
      ON h.escola_id=m.escola_id AND h.aluno_id=m.aluno_id
      AND h.matricula_id=m.id AND h.ano_letivo=m.ano_letivo
      AND h.ano_letivo_id=m.session_id
    WHERE m.escola_id=p_escola_id AND m.id=p_matricula_id
      AND m.status='concluido' AND m.ativo=false
      AND m.status_fecho_origem='override_admin'
      AND h.snapshot_status='fechado'
      AND h.resultado_final IN ('aprovado','reprovado','concluido')
      AND EXISTS (
        SELECT 1 FROM public.historico_snapshot_locks sl
        WHERE sl.escola_id=p_escola_id AND sl.matricula_id=m.id
          AND sl.ano_letivo_id=m.session_id AND sl.status='fechado'
          AND sl.historico_ano_id=h.id
      )
      AND (internal.klasse_raa_historical_origin_data(p_escola_id,p_matricula_id) OR EXISTS (
        SELECT 1 FROM public.academic_transition_cohort_members cm
        JOIN public.academic_transition_cohorts c
          ON c.id=cm.cohort_id AND c.escola_id=cm.escola_id
        WHERE cm.escola_id=p_escola_id
          AND cm.matricula_origem_id=m.id
          AND cm.aluno_id=m.aluno_id AND cm.status='elegivel'
          AND c.ativo AND c.modo='virada_assistida_sem_notas'
          AND c.ano_origem=m.ano_letivo
          AND c.ano_destino=m.ano_letivo+1
          AND (c.expira_em IS NULL OR c.expira_em >= (now() AT TIME ZONE 'Africa/Luanda')::date)
      ))
      AND (NOT EXISTS (
        SELECT 1 FROM public.notas n
        WHERE n.escola_id=p_escola_id AND n.matricula_id=m.id
          AND NOT public.curtume_2025_mfd_mirror_valid(
            n.escola_id,n.matricula_id,n.avaliacao_id,n.valor,n.metadata)
      ) OR internal.klasse_raa_historical_review_data(p_escola_id,m.id))
      AND EXISTS (
        SELECT 1 FROM public.audit_logs a
        WHERE a.escola_id=p_escola_id
          AND a.entity_id=m.id::text
          AND a.actor_id IS NOT NULL
          AND a.action='MATRICULA_ORIGEM_RESULTADO_ACADEMICO_REGISTADO'
          AND a.details->>'fonte'='declaracao_administrativa_escola'
          AND a.details->>'ratificacao'='true'
          AND a.details->>'papel_autorizado' IN ('secretaria','admin_secretaria','admin_secretario','admin_financeiro','admin','admin_escola','staff_admin','diretor')
          AND a.details->>'historico_ano_id'=h.id::text
          AND a.details->>'resultado_final'=h.resultado_final
          AND length(btrim(coalesce(a.details->>'referencia_documental','')))>=8
          AND length(btrim(coalesce(a.details->>'motivo','')))>=12
      )
    LIMIT 1;
    IF v_historic.matricula_id IS NOT NULL THEN
      v_regime := public.resolve_regime_academico(v_historic.turma_id);
      -- Approved final-cycle learners have completed the cycle: do not
      -- reinterpret their ratified 9th-class approval as an ordinary move.
      v_terminale := v_historic.resultado = 'aprovado' AND (
        COALESCE((v_regime->>'eh_classe_exame')::boolean,false)
        OR (v_regime->>'nivel_ensino'='primario'
            AND (v_regime->>'classe_num')::integer=6)
        OR (v_regime->>'nivel_ensino'='secundario'
            AND (v_regime->>'classe_num')::integer=12)
        OR (v_regime->>'nivel_ensino'='eja'
            AND (COALESCE((v_regime->>'modulo_numero')::integer,0)=3
                 OR COALESCE((v_regime->>'ano_numero')::integer,0)=2))
      );
      -- Many schools mark 6ª as an exam class. The exam flag must not
      -- suppress an explicitly configured, open 7ª secondary continuation.
      IF v_historic.resultado='aprovado'
         AND v_regime->>'nivel_ensino'='primario'
         AND (v_regime->>'classe_num')::integer=6
         AND EXISTS (
           SELECT 1 FROM public.matriculas src
           JOIN public.anos_letivos ay ON ay.escola_id=src.escola_id
             AND ay.ano=src.ano_letivo+1 AND ay.ativo=true
           JOIN public.turmas dt ON dt.escola_id=src.escola_id
             AND dt.session_id=ay.id AND dt.ano_letivo=ay.ano
             AND dt.nivel_ensino='secundario'
             AND lower(coalesce(dt.status_fecho,'aberto'))='aberto'
           JOIN public.classes dc ON dc.id=dt.classe_id
             AND dc.escola_id=dt.escola_id AND dc.numero=7
           WHERE src.id=p_matricula_id AND src.escola_id=p_escola_id
         )
      THEN v_terminale := false; END IF;
      RETURN jsonb_build_object(
        'decision', CASE WHEN v_terminale THEN 'concluiu' ELSE
          CASE v_historic.resultado WHEN 'aprovado' THEN 'transitou'
               WHEN 'reprovado' THEN 'retido' ELSE 'concluiu' END END,
        'destino', CASE WHEN v_terminale THEN 'conclusao' ELSE
          CASE v_historic.resultado WHEN 'aprovado' THEN 'proxima_etapa'
               WHEN 'reprovado' THEN 'mesma_etapa' ELSE 'conclusao' END END,
        'motivo','historico_documental_ratificado',
        'fonte_decisao','historico_documental_ratificado',
        'historico_ano_id',v_historic.historico_id,
        'disciplina_ids_pendentes','[]'::jsonb,
        'regime',v_regime,
        'etapa_destino',null,
        'efetivacao_matricula_bloqueada',false
      );
    END IF;
  END IF;

  SELECT id, pendencias, motivo INTO v_authorized
  FROM public.promocoes_com_pendencias
  WHERE escola_id = p_escola_id
    AND matricula_origem_id = p_matricula_id
    AND status = 'autorizada'
  ORDER BY created_at DESC
  LIMIT 1;

  IF v_authorized.id IS NOT NULL THEN
    RETURN jsonb_build_object(
      'decision', 'transitou',
      'destino', 'proxima_etapa',
      'motivo', 'promovido_com_pendencias',
      'autorizacao_id', v_authorized.id,
      'disciplina_ids_pendentes', v_authorized.pendencias,
      'proximo_passo', 'Lançar e fechar as notas pendentes da matrícula de origem.'
    );
  END IF;

  v_legal := internal.klasse_raw_resolve_raa_decreto_for_matricula(p_escola_id, p_matricula_id);
  IF v_legal IS NOT NULL THEN
    RETURN v_legal;
  END IF;

  BEGIN
    RETURN internal.klasse_raw_resolve_raa_progression_for_matricula_generic(p_escola_id, p_matricula_id);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%RAA_PROGRESSION_POLICY_NOT_CONFIGURED%' THEN
      RETURN jsonb_build_object(
        'decision', 'pendente', 'destino', 'aguardar_dados', 'motivo', 'dados_pendentes',
        'disciplina_ids_pendentes', '[]'::jsonb,
        'proximo_passo', 'Configurar a política de progressão e concluir as notas finais da matrícula.'
      );
    END IF;
    RAISE;
  END;
END;
$function$;
REVOKE ALL ON FUNCTION internal.klasse_raw_resolve_raa_progression_for_matricula(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;


CREATE OR REPLACE FUNCTION public.resolve_raa_decreto_for_matricula(p_escola_id uuid, p_matricula_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if not internal.klasse_progression_allowed(p_escola_id,p_matricula_id) then raise exception 'ACADEMIC_FORBIDDEN' using errcode='42501'; end if;
 return internal.klasse_progression_projection(p_escola_id,p_matricula_id,internal.klasse_raw_resolve_raa_decreto_for_matricula(p_escola_id,p_matricula_id));
end $function$;
REVOKE ALL ON FUNCTION public.resolve_raa_decreto_for_matricula(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.resolve_raa_decreto_for_matricula(uuid,uuid) TO authenticated,service_role;

CREATE OR REPLACE FUNCTION public.resolve_raa_eja_oficial(p_escola_id uuid, p_matricula_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if not internal.klasse_progression_allowed(p_escola_id,p_matricula_id) then raise exception 'ACADEMIC_FORBIDDEN' using errcode='42501'; end if;
 return internal.klasse_progression_projection(p_escola_id,p_matricula_id,internal.klasse_raw_resolve_raa_eja_oficial(p_escola_id,p_matricula_id));
end $function$;
REVOKE ALL ON FUNCTION public.resolve_raa_eja_oficial(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.resolve_raa_eja_oficial(uuid,uuid) TO authenticated,service_role;

CREATE OR REPLACE FUNCTION public.resolve_raa_progression_for_matricula_generic(p_escola_id uuid, p_matricula_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if not internal.klasse_progression_allowed(p_escola_id,p_matricula_id) then raise exception 'ACADEMIC_FORBIDDEN' using errcode='42501'; end if;
 return internal.klasse_progression_projection(p_escola_id,p_matricula_id,internal.klasse_raw_resolve_raa_progression_for_matricula_generic(p_escola_id,p_matricula_id));
end $function$;
REVOKE ALL ON FUNCTION public.resolve_raa_progression_for_matricula_generic(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.resolve_raa_progression_for_matricula_generic(uuid,uuid) TO authenticated,service_role;

CREATE OR REPLACE FUNCTION public.resolve_raa_progression_for_matricula(p_escola_id uuid, p_matricula_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if not internal.klasse_progression_allowed(p_escola_id,p_matricula_id) then raise exception 'ACADEMIC_FORBIDDEN' using errcode='42501'; end if;
 return internal.klasse_progression_projection(p_escola_id,p_matricula_id,internal.klasse_raw_resolve_raa_progression_for_matricula(p_escola_id,p_matricula_id));
end $function$;
REVOKE ALL ON FUNCTION public.resolve_raa_progression_for_matricula(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.resolve_raa_progression_for_matricula(uuid,uuid) TO authenticated,service_role;

CREATE OR REPLACE FUNCTION internal.klasse_progression_allowed(p_escola uuid, p_matricula uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select exists(select 1 from public.matriculas m where m.escola_id=p_escola and m.id=p_matricula
 and (internal.klasse_grade_trusted() or internal.klasse_grade_staff(p_escola) or internal.klasse_grade_portal_owner(p_escola,p_matricula)));
$function$;
REVOKE ALL ON FUNCTION internal.klasse_progression_allowed(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;


CREATE OR REPLACE FUNCTION internal.klasse_progression_projection(p_escola uuid, p_matricula uuid, p_result jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select case when p_result is null then null
 when internal.klasse_grade_trusted() or internal.klasse_grade_staff(p_escola) or internal.klasse_grade_portal_published(p_escola,p_matricula,0)
 then p_result
 else jsonb_build_object(
 'decision',p_result->'decision','destino',p_result->'destino','motivo',p_result->'motivo',
 'regime',p_result->'regime','etapa_destino',p_result->'etapa_destino',
 'disciplina_ids_pendentes',coalesce(p_result->'disciplina_ids_pendentes','[]'::jsonb),
 'efetivacao_matricula_bloqueada',coalesce(p_result->'efetivacao_matricula_bloqueada','false'::jsonb),
 'disciplinas','[]'::jsonb,'grade_details_restricted',true) end;
$function$;
REVOKE ALL ON FUNCTION internal.klasse_progression_projection(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;


CREATE OR REPLACE FUNCTION internal.klasse_raw_resolve_estado_resultado(p_matricula_id uuid, p_disciplina_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
DECLARE
  v_base jsonb;
  v_escola_id uuid;
  v_ano_letivo_id uuid;
  v_indisciplina_count integer := 0;
BEGIN
  SELECT escola_id INTO v_escola_id FROM public.matriculas WHERE id=p_matricula_id;
  IF public.resolve_regime_academico((SELECT turma_id FROM public.matriculas WHERE id=p_matricula_id))->>'escala' = 'qualitativa' THEN
    v_base := internal.klasse_raw_resolve_raa_eja_oficial(v_escola_id,p_matricula_id);
    IF v_base IS NOT NULL THEN
      SELECT item INTO v_base FROM jsonb_array_elements(v_base->'disciplinas') item
        WHERE item->>'disciplina_id'=p_disciplina_id::text;
    END IF;
  END IF;
  IF v_base IS NULL THEN
  v_base := internal.klasse_raw_resolve_estado_resultado_academico_base(p_matricula_id, p_disciplina_id);
  END IF;

  SELECT m.escola_id, al.id
  INTO v_escola_id, v_ano_letivo_id
  FROM public.matriculas m
  LEFT JOIN public.anos_letivos al
    ON al.escola_id = m.escola_id
   AND al.ano = m.ano_letivo
  WHERE m.id = p_matricula_id;

  IF v_escola_id IS NULL OR v_ano_letivo_id IS NULL THEN
    RETURN v_base;
  END IF;

  SELECT COUNT(*)::integer
  INTO v_indisciplina_count
  FROM public.raa_indisciplina_eventos e
  WHERE e.escola_id = v_escola_id
    AND e.ano_letivo_id = v_ano_letivo_id
    AND e.matricula_id = p_matricula_id
    AND e.estado IN ('registado', 'em_analise')
    AND e.impacta_resultado = true;

  IF v_indisciplina_count > 0
     AND v_base->>'status' IN ('aprovado', 'reprovado') THEN
    RETURN v_base || jsonb_build_object(
      'status', 'reprovado_por_indisciplina',
      'positivo', false,
      'cor', 'vermelho',
      'motivo', 'indisciplina_grave',
      'indisciplina_eventos_ativos', v_indisciplina_count
    );
  END IF;

  RETURN v_base || jsonb_build_object('indisciplina_eventos_ativos', v_indisciplina_count);
END;
$function$;
REVOKE ALL ON FUNCTION internal.klasse_raw_resolve_estado_resultado(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

SET check_function_bodies=true;

CREATE TABLE internal.qa_regulatory_legacy_result(result jsonb);
-- Legacy absence reader remains executable: two actual absence marks, one
-- approved justification, original offering, and one resulting absence.
DO $seed$
DECLARE s uuid:='00000000-0000-4000-8000-000000000001'; e uuid:='00000000-0000-4000-8000-000000000070';
 me uuid:='00000000-0000-4000-8000-000000000073'; de uuid:='00000000-0000-4000-8000-000000000076';
 p uuid:='00000000-0000-4000-8000-000000000010'; u uuid:='00000000-0000-4000-8000-000000000009';
 day date:=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date-2;
BEGIN
 INSERT INTO public.escola_users VALUES(s,u,'admin_escola');
 INSERT INTO public.aulas VALUES
 ('00000000-0000-4000-8000-000000000082',s,de,day,NULL,time '10:00',NULL,NULL,u),
 ('00000000-0000-4000-8000-000000000083',s,de,day,NULL,time '11:00',NULL,NULL,u);
 INSERT INTO public.frequencias VALUES
 ('00000000-0000-4000-8000-000000000084',s,me,'00000000-0000-4000-8000-000000000082',day,p,'falta'),
 ('00000000-0000-4000-8000-000000000085',s,me,'00000000-0000-4000-8000-000000000083',day,p,'falta');
 INSERT INTO public.aluno_falta_justificacoes VALUES(s,me,'00000000-0000-4000-8000-000000000085','approved');
 PERFORM set_config('qa.school',s::text,true); PERFORM set_config('qa.actor',u::text,true);
 PERFORM set_config('qa.live','true',true); PERFORM set_config('qa.role','admin_escola',true);
 INSERT INTO internal.qa_regulatory_legacy_result VALUES(public.raa_faltas_atuais(s,me));
END $seed$;
