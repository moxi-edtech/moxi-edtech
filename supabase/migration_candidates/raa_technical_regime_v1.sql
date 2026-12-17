-- CANDIDATE ONLY. Keep general rules unchanged, identify technical profiles
-- from the existing official preset/calendar mapping (not display names).
BEGIN;
CREATE FUNCTION internal.raa_technical_preset_descriptor_v1(p_key text,p_nivel text,p_classe integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE p record; k text:=lower(btrim(coalesce(p_key,''))); regular boolean;
BEGIN
 SELECT cp.category::text AS category,cp.class_min,cp.class_max,cc.education_subsystem,cc.education_level
 INTO p FROM public.curriculum_presets cp
 JOIN public.curriculum_preset_calendar_contract cc ON cc.preset_id=cp.id
 WHERE cp.id=k;
 IF NOT (coalesce(p.education_subsystem='TECNICO_PROFISSIONAL',false)
         OR left(k,4)='tec_'
         OR coalesce(p.category IN ('TECNICO','TECNICO_SAUDE'),false)
         OR (p_nivel='secundario' AND p_classe=13))
 THEN RETURN NULL; END IF;
 regular:=coalesce(p.education_subsystem='TECNICO_PROFISSIONAL'
   AND p.education_level='SECONDARY' AND p.category IN ('TECNICO','TECNICO_SAUDE')
   AND p.class_min=10 AND p.class_max=13 AND p_nivel='secundario'
   AND p_classe BETWEEN p.class_min AND p.class_max,false);
 RETURN jsonb_build_object(
  'subsistema',CASE WHEN coalesce(p.education_subsystem='TECNICO_PROFISSIONAL',false)
    OR coalesce(p.category IN ('TECNICO','TECNICO_SAUDE'),false) OR left(k,4)='tec_'
    THEN 'tecnico_profissional' ELSE 'por_confirmar' END,
  'modalidade_tecnica',CASE WHEN regular THEN 'formacao_media_tecnica_regular' ELSE 'por_confirmar' END,
  'curriculum_key',nullif(k,''),
  'codigo_regime',CASE WHEN regular THEN 'tecnico_medio_'||p_classe::text ELSE 'tecnico_regime_por_confirmar' END,
  'classe_terminal',CASE WHEN regular THEN 13 ELSE NULL END,
  'etapa_terminal',CASE WHEN regular THEN p_classe=13 ELSE NULL END,
  'politica_academica','pendente_homologacao_tecnica',
  'politica_exames','pendente_homologacao_tecnica',
  'base_legal','DP 167/23, arts. 9, 14, 27, 30, 32, 33 e 54',
  'requisitos_conclusao',CASE WHEN regular THEN jsonb_build_array(
    'plano_curricular_integral','projecto_tecnologico','estagio_curricular_supervisionado','prova_aptidao_profissional')
    ELSE '[]'::jsonb END,
  'validar_prova_pratica_saude',coalesce(p.category='TECNICO_SAUDE',false),
  'eh_classe_exame',false,'tipo_exame_nacional',NULL,'exames_aplicaveis','[]'::jsonb,
  'formula_mfd',jsonb_build_object('tipo','politica_tecnica_pendente','peso_percurso',NULL,'peso_exame',NULL)
 );
END $$;
-- This helper discloses only the non-personal global legal category of an exact
-- preset; it cannot read any school, grade or pupil records.
REVOKE ALL ON FUNCTION internal.raa_technical_preset_descriptor_v1(text,text,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION internal.raa_technical_preset_descriptor_v1(text,text,integer) TO anon,authenticated,service_role;

CREATE FUNCTION internal.raa_technical_progression_pending_v1(p_regime jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT CASE WHEN p_regime->>'politica_academica'='pendente_homologacao_tecnica' THEN
 jsonb_build_object('decision','pendente','destino','aguardar_dados','motivo','dados_pendentes',
 'regime',p_regime,'base_legal',p_regime->>'base_legal','disciplina_ids_pendentes','[]'::jsonb,
 'etapa_destino',NULL,'efetivacao_matricula_bloqueada',true,
 'proximo_passo','Confirmar a política e os requisitos de avaliação do curso técnico-profissional.')
 ELSE NULL END
$$;
REVOKE ALL ON FUNCTION internal.raa_technical_progression_pending_v1(jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- Pure conjunction of official facts, not a grade formula or certificate writer.
-- Only an internal trusted reader of locked, scoped evidence may call this.
-- No "concluiu" outcome is emitted by this helper; all other legal guards remain.
CREATE FUNCTION internal.raa_technical_completion_requirements_v1(p_regime jsonb,p_facts jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE key text; val text; missing jsonb:='[]'::jsonb; failed jsonb:='[]'::jsonb;
BEGIN
 IF p_regime->>'modalidade_tecnica' IS DISTINCT FROM 'formacao_media_tecnica_regular'
 OR p_regime->>'etapa_terminal' IS DISTINCT FROM 'true'
 OR jsonb_typeof(p_facts) IS DISTINCT FROM 'object'
 THEN RETURN jsonb_build_object('status','nao_aplicavel','apto',false); END IF;
 FOREACH key IN ARRAY ARRAY['plano_curricular_integral','projecto_tecnologico','estagio_curricular_supervisionado','prova_aptidao_profissional']
 LOOP
  val:=p_facts->>key;
  IF val='reprovado' THEN failed:=failed||jsonb_build_array(key);
  ELSIF val IS DISTINCT FROM 'aprovado' THEN missing:=missing||jsonb_build_array(key); END IF;
 END LOOP;
 -- Health practical requirements vary with the applicable official policy;
 -- applicability must be explicitly resolved, never silently assumed.
 IF p_regime->>'validar_prova_pratica_saude'='true' THEN
  val:=p_facts->>'prova_pratica_supervisionada';
  IF val='reprovado' THEN failed:=failed||jsonb_build_array('prova_pratica_supervisionada');
  ELSIF val IS DISTINCT FROM 'aprovado' AND val IS DISTINCT FROM 'nao_aplicavel_comprovado' THEN
   missing:=missing||jsonb_build_array('prova_pratica_supervisionada'); END IF;
 END IF;
 RETURN jsonb_build_object('status',CASE WHEN jsonb_array_length(failed)>0 THEN 'nao_cumpre'
 WHEN jsonb_array_length(missing)>0 THEN 'pendente' ELSE 'requisitos_cumpridos' END,
 'apto',jsonb_array_length(failed)=0 AND jsonb_array_length(missing)=0,
 'pendentes',missing,'nao_aprovados',failed);
END $$;
REVOKE ALL ON FUNCTION internal.raa_technical_completion_requirements_v1(jsonb,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.resolve_regime_academico_atributos(p_nivel_ensino text, p_classe_num integer, p_ano_numero integer, p_modulo_numero integer, p_nome text DEFAULT NULL::text, p_nivel_legado text DEFAULT NULL::text, p_curriculum_key text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
DECLARE
  v_nivel text := lower(trim(coalesce(p_nivel_ensino, p_nivel_legado, '')));
  v_classe integer := p_classe_num;
  v_ano integer := p_ano_numero;
  v_modulo integer := p_modulo_numero;
  v_texto text := lower(coalesce(p_nome, '') || ' ' || coalesce(p_curriculum_key, ''));
  v_eh_exame boolean := false;
  v_codigo text := 'transicao';
  v_formula jsonb := jsonb_build_object(
    'tipo', 'transicao',
    'mfd', '(MT1 + MT2 + MT3) / 3',
    'peso_percurso', 1.0,
    'peso_exame', 0.0
  );
  v_exames jsonb := '[]'::jsonb;
  v_tecnico jsonb;
BEGIN
  IF v_nivel = '' THEN
    v_nivel := CASE
      WHEN v_texto ~ '(eja|adult)' THEN 'eja'
      WHEN coalesce(v_classe, 0) BETWEEN 1 AND 6 THEN 'primario'
      ELSE 'secundario'
    END;
  END IF;

  -- Legados que ainda não têm os campos normalizados.
  IF v_classe IS NULL AND v_texto ~ '(^|[^0-9])([0-9]{1,2})[ºªa]? *classe' THEN
    v_classe := substring(v_texto from '([0-9]{1,2})[ºªa]? *classe')::integer;
  END IF;
  IF v_ano IS NULL AND v_texto ~ '([0-9]{1,2})[ºªa]? *ano' THEN
    v_ano := substring(v_texto from '([0-9]{1,2})[ºªa]? *ano')::integer;
  END IF;
  IF v_modulo IS NULL AND v_texto ~ 'm[oó]dulo *([0-9]{1,2})' THEN
    v_modulo := substring(v_texto from 'm[oó]dulo *([0-9]{1,2})')::integer;
  END IF;

  v_tecnico:=internal.raa_technical_preset_descriptor_v1(p_curriculum_key,v_nivel,v_classe);
  IF v_tecnico IS NOT NULL THEN
    RETURN jsonb_build_object('nivel_ensino',v_nivel,'classe_num',v_classe,
      'ano_numero',v_ano,'modulo_numero',v_modulo,'escala','quantitativa_secundario') || v_tecnico;
  END IF;

  IF (v_nivel = 'primario' AND v_classe = 6)
     OR (v_nivel = 'secundario' AND v_classe IN (9, 12))
     OR (v_nivel = 'eja' AND (v_modulo = 3 OR v_ano = 2)) THEN
    v_eh_exame := true;
  END IF;

  IF v_nivel = 'primario' AND v_classe = 6 THEN
    v_codigo := '6_classe';
  ELSIF v_nivel = 'secundario' AND v_classe = 9 THEN
    v_codigo := '9_classe';
  ELSIF v_nivel = 'secundario' AND v_classe = 12 THEN
    v_codigo := '12_classe';
  ELSIF v_nivel = 'eja' AND v_modulo = 3 THEN
    v_codigo := 'modulo_3_eja';
  ELSIF v_nivel = 'eja' AND v_ano = 2 THEN
    v_codigo := '2_ano_eja';
  END IF;

  IF v_eh_exame THEN
    v_exames := jsonb_build_array('exame_nacional', 'recurso', 'extraordinario', 'melhoria_nota');
    v_formula := CASE
      WHEN v_codigo = '12_classe' THEN jsonb_build_object(
        'tipo', 'exame_nacional',
        'mfd_combinado', '0.5 * MT3 + 0.5 * MENC',
        'mfd_simples', '0.5 * MT3 + 0.5 * NEN',
        'mfd_sem_exame_nacional', '(MT1 + MT2 + MACT3) / 3',
        'peso_percurso', 0.5,
        'peso_exame', 0.5
      )
      ELSE jsonb_build_object(
        'tipo', 'exame_nacional',
        'mfd_combinado', '0.6 * MT3 + 0.4 * MENC',
        'mfd_simples', '0.6 * MT3 + 0.4 * NEN',
        'mfd_sem_exame_nacional', '(MT1 + MT2 + MACT3) / 3',
        'peso_percurso', 0.6,
        'peso_exame', 0.4
      )
    END;
  END IF;

  RETURN jsonb_build_object(
    'eh_classe_exame', v_eh_exame,
    'codigo_regime', v_codigo,
    'nivel_ensino', v_nivel,
    'classe_num', v_classe,
    'ano_numero', v_ano,
    'modulo_numero', v_modulo,
    'tipo_exame_nacional', CASE WHEN v_eh_exame THEN 'certificativo' ELSE NULL END,
    'escala', CASE WHEN v_nivel = 'primario' THEN 'quantitativa_primario' ELSE 'quantitativa_secundario' END,
    'formula_mfd', v_formula,
    'exames_aplicaveis', v_exames
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.resolve_regime_academico(p_turma_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT
    CASE
      WHEN (t.classe_id IS NOT NULL AND c.id IS NULL)
        OR (t.curso_id IS NOT NULL AND curso.id IS NULL)
      THEN NULL::jsonb
      WHEN left(lower(btrim(coalesce(curso.curriculum_key,''))),4)='tec_'
        OR lower(btrim(coalesce(curso.tipo,''))) IN ('tecnico','tecnico_ind','tecnico_saude')
      THEN public.resolve_regime_academico_atributos(
        t.nivel_ensino,coalesce(t.classe_num,c.numero),t.ano_numero,t.modulo_numero,t.nome,
        coalesce(c.nivel,curso.nivel),
        CASE WHEN left(lower(btrim(coalesce(curso.curriculum_key,''))),4)='tec_'
          THEN curso.curriculum_key ELSE 'tec__legado_sem_preset' END)
      WHEN curso.curriculum_key = 'pre_escolar' OR lower(trim(coalesce(t.nivel_ensino, ''))) = 'pre_escolar'
      THEN
        public.resolve_regime_academico_atributos(
          'pre_escolar',
          coalesce(t.classe_num, c.numero),
          t.ano_numero,
          t.modulo_numero,
          t.nome,
          coalesce(c.nivel, curso.nivel),
          curso.curriculum_key
        ) || jsonb_build_object(
          'nivel_ensino', 'pre_escolar',
          'codigo_regime', 'pre_escolar',
          'eh_classe_exame', false,
          'escala', 'qualitativa',
          'tipo_exame_nacional', NULL,
          'formula_mfd', jsonb_build_object(
             'tipo', 'qualitativa',
             'peso_percurso', 1.0,
             'peso_exame', 0.0
          ),
          'exames_aplicaveis', '[]'::jsonb
        )
      ELSE
        public.resolve_regime_academico_atributos(
          t.nivel_ensino,
          coalesce(t.classe_num, c.numero),
          t.ano_numero,
          t.modulo_numero,
          t.nome,
          coalesce(c.nivel, curso.nivel),
          curso.curriculum_key
        )
    END
  FROM public.turmas t
  LEFT JOIN public.classes c ON c.id = t.classe_id AND c.escola_id = t.escola_id
  LEFT JOIN public.cursos curso ON curso.id = t.curso_id AND curso.escola_id = t.escola_id
  WHERE t.id = p_turma_id;
$function$
;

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
$function$
;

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
$function$
;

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
$function$
;
COMMIT;
