-- CANDIDATE ONLY: target isolation foundation; no documentary write path enabled.
-- Do not promote until ratification, all readers, RLS and external publication are homologated.
BEGIN;
ALTER TABLE public.exame_resultados ADD COLUMN dependencia_id uuid
 REFERENCES public.dependencias_academicas_transicao(id) ON DELETE RESTRICT;
ALTER TABLE public.exame_resultados ADD CONSTRAINT raa_exam_target_exclusive_v1
 CHECK ((dependencia_id IS NULL AND turma_disciplina_id IS NOT NULL)
     OR (dependencia_id IS NOT NULL AND turma_disciplina_id IS NULL));
CREATE UNIQUE INDEX raa_exam_dependency_target_unique_v1
 ON public.exame_resultados(escola_id,exame_sessao_id,exame_componente_id,matricula_id,dependencia_id)
 WHERE dependencia_id IS NOT NULL;
-- Hard gate, including service writers. No external exam can be stored yet.
ALTER TABLE public.exame_resultados ADD CONSTRAINT raa_external_exam_activation_gate_v1
 CHECK (dependencia_id IS NULL);
-- Existing authenticated access continues for regular results only.
CREATE POLICY raa_external_exam_read_gate_v1 ON public.exame_resultados
 AS RESTRICTIVE FOR SELECT TO authenticated USING (dependencia_id IS NULL);
CREATE POLICY raa_external_exam_insert_gate_v1 ON public.exame_resultados
 AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (dependencia_id IS NULL);
-- One weighted-component calculation, with an explicit academic target.
CREATE FUNCTION internal.raa_exam_component_summary_v1(
 p_escola_id uuid, p_sessao_id uuid, p_matricula_id uuid,
 p_turma_disciplina_id uuid, p_dependencia_id uuid
) RETURNS TABLE(total_componentes integer,componentes_completos integer,nota numeric)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=''
AS $$
 SELECT count(DISTINCT ec.id)::integer,
        count(DISTINCT ec.id) FILTER (WHERE er.nota IS NOT NULL)::integer,
        sum(er.nota * ec.peso) FILTER (WHERE er.nota IS NOT NULL)
          / nullif(sum(ec.peso) FILTER (WHERE er.nota IS NOT NULL),0)
 FROM public.exame_componentes ec
 LEFT JOIN public.exame_resultados er
  ON er.escola_id=ec.escola_id AND er.exame_sessao_id=ec.exame_sessao_id
  AND er.exame_componente_id=ec.id AND er.matricula_id=p_matricula_id
  AND er.estado IN ('submetido','validado')
  AND (
    (p_dependencia_id IS NULL AND p_turma_disciplina_id IS NOT NULL
      AND er.dependencia_id IS NULL AND er.turma_disciplina_id=p_turma_disciplina_id)
    OR (p_dependencia_id IS NOT NULL AND p_turma_disciplina_id IS NULL
      AND er.dependencia_id=p_dependencia_id AND er.turma_disciplina_id IS NULL)
  )
 WHERE ec.escola_id=p_escola_id AND ec.exame_sessao_id=p_sessao_id
   AND ((p_dependencia_id IS NULL) <> (p_turma_disciplina_id IS NULL));
$$;
REVOKE ALL ON FUNCTION internal.raa_exam_component_summary_v1(uuid,uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION internal.klasse_raw_resolve_estado_resultado_academico_base(p_matricula_id uuid, p_disciplina_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_escola_id uuid;
  v_turma_id uuid;
  v_ano_letivo_id uuid;
  v_turma_disciplina_id uuid;
  v_regime jsonb;
  v_nota numeric;
  v_nota_final numeric;
  v_exame_nota numeric;
  v_exame_componentes integer := 0;
  v_exame_componentes_completos integer := 0;
  v_exame_sessao_id uuid;
  v_exame_tipo text;
  v_corte numeric;
  v_escala text;
  v_peso_percurso numeric;
  v_peso_exame numeric;
BEGIN
  SELECT m.escola_id, m.turma_id, al.id
  INTO v_escola_id, v_turma_id, v_ano_letivo_id
  FROM public.matriculas m
  LEFT JOIN public.anos_letivos al
    ON al.escola_id = m.escola_id
   AND al.ano = m.ano_letivo
  WHERE m.id = p_matricula_id
    AND m.aluno_id IS NOT NULL;

  IF v_escola_id IS NULL OR v_turma_id IS NULL THEN
    RETURN jsonb_build_object(
      'status', 'pendente_dados',
      'positivo', NULL,
      'cor', NULL,
      'motivo', 'matricula_nao_encontrada'
    );
  END IF;

  SELECT td.id
  INTO v_turma_disciplina_id
  FROM public.turma_disciplinas td
  JOIN public.curso_matriz cm ON cm.id = td.curso_matriz_id
    AND cm.escola_id = td.escola_id
  WHERE td.escola_id = v_escola_id
    AND td.turma_id = v_turma_id
    AND COALESCE(td.avaliacao_disciplina_id, cm.avaliacao_disciplina_id, cm.disciplina_id) = p_disciplina_id
  ORDER BY td.id
  LIMIT 1;

  v_regime := public.resolve_regime_academico(v_turma_id);
  -- A technical profile must not fall back to the general 0–20 approval
  -- threshold or a substitutive/national exam formula while its policy is pending.
  IF v_regime->>'politica_academica'='pendente_homologacao_tecnica' THEN
    RETURN jsonb_build_object('status','pendente_formula','positivo',NULL,
      'cor',NULL,'nota',NULL,'regime',v_regime,'motivo','politica_tecnica_pendente');
  END IF;
  v_escala := COALESCE(v_regime->>'escala', 'quantitativa_secundario');
  v_corte := CASE WHEN v_escala = 'quantitativa_primario' THEN 5 ELSE 10 END;
  v_peso_percurso := COALESCE((v_regime#>>'{formula_mfd,peso_percurso}')::numeric, 1);
  v_peso_exame := COALESCE((v_regime#>>'{formula_mfd,peso_exame}')::numeric, 0);

  v_nota := public.raa_nota_percurso_atual(v_escola_id,p_matricula_id,p_disciplina_id);

  -- Recurso/extraordinário substitutivo também resolve dependências de
  -- classes que não são classes de exame. O SSOT continua sendo este
  -- resolvedor; o lifecycle apenas materializa o seu resultado.
  SELECT es.id, es.tipo
  INTO v_exame_sessao_id, v_exame_tipo
  FROM public.exame_sessoes es
  WHERE es.escola_id = v_escola_id
    AND es.turma_id = v_turma_id
    AND es.ano_letivo_id = v_ano_letivo_id
    AND es.estado IN ('publicada', 'encerrada')
    AND es.tipo IN ('recurso', 'extraordinario')
    AND EXISTS (
      SELECT 1
      FROM public.exame_resultados er
      WHERE er.escola_id = v_escola_id
        AND er.exame_sessao_id = es.id
        AND er.matricula_id = p_matricula_id
        AND er.dependencia_id IS NULL
        AND er.turma_disciplina_id = v_turma_disciplina_id
        AND er.estado IN ('submetido', 'validado')
    )
  ORDER BY es.updated_at DESC, es.id DESC
  LIMIT 1;

  IF v_exame_sessao_id IS NOT NULL AND v_turma_disciplina_id IS NOT NULL THEN
    SELECT x.total_componentes, x.componentes_completos, x.nota
    INTO v_exame_componentes, v_exame_componentes_completos, v_exame_nota
    FROM internal.raa_exam_component_summary_v1(
      v_escola_id, v_exame_sessao_id, p_matricula_id, v_turma_disciplina_id, NULL
    ) x;

    IF v_exame_componentes = 0 OR v_exame_componentes <> v_exame_componentes_completos THEN
      RETURN jsonb_build_object(
        'status', 'pendente_formula',
        'positivo', NULL,
        'cor', NULL,
        'nota', v_nota,
        'corte', v_corte,
        'escala', v_escala,
        'regime', v_regime,
        'exame_sessao_id', v_exame_sessao_id,
        'exame_tipo', v_exame_tipo,
        'exame_componentes', v_exame_componentes,
        'exame_componentes_completos', v_exame_componentes_completos,
        'motivo', 'exame_substitutivo_aguarda_componentes'
      );
    END IF;


    v_nota_final := round(v_exame_nota, 1);
    RETURN jsonb_build_object(
      'status', CASE WHEN v_nota_final >= v_corte THEN 'aprovado' ELSE 'reprovado' END,
      'positivo', (v_nota_final >= v_corte),
      'cor', CASE WHEN v_nota_final >= v_corte THEN 'azul' ELSE 'vermelho' END,
      'nota', v_nota_final,
      'corte', v_corte,
      'escala', v_escala,
      'regime', v_regime,
      'exame_sessao_id', v_exame_sessao_id,
      'exame_tipo', v_exame_tipo,
      'exame_nota', round(v_exame_nota, 1),
      'motivo', 'exame_substitutivo_resolvido'
    );
  END IF;

  v_exame_sessao_id := NULL;
  v_exame_tipo := NULL;
  v_exame_componentes := 0;
  v_exame_componentes_completos := 0;

  IF COALESCE((v_regime->>'eh_classe_exame')::boolean, false) THEN
    SELECT es.id, es.tipo
    INTO v_exame_sessao_id, v_exame_tipo
    FROM public.exame_sessoes es
    WHERE es.escola_id = v_escola_id
      AND es.turma_id = v_turma_id
      AND es.ano_letivo_id = v_ano_letivo_id
      AND es.estado IN ('publicada', 'encerrada')
      AND es.tipo = 'exame_nacional'
    ORDER BY CASE es.tipo
      WHEN 'recurso' THEN 1
      WHEN 'extraordinario' THEN 2
      ELSE 3
    END, es.updated_at DESC
    LIMIT 1;

    IF v_exame_sessao_id IS NULL OR v_turma_disciplina_id IS NULL THEN
      RETURN jsonb_build_object(
        'status', 'pendente_formula',
        'positivo', NULL,
        'cor', NULL,
        'nota', v_nota,
        'corte', v_corte,
        'escala', v_escala,
        'regime', v_regime,
        'motivo', 'exame_sem_sessao'
      );
    END IF;

    SELECT x.total_componentes, x.componentes_completos, x.nota
    INTO v_exame_componentes, v_exame_componentes_completos, v_exame_nota
    FROM internal.raa_exam_component_summary_v1(
      v_escola_id, v_exame_sessao_id, p_matricula_id, v_turma_disciplina_id, NULL
    ) x;

    IF v_exame_componentes = 0 OR v_exame_componentes <> v_exame_componentes_completos THEN
      RETURN jsonb_build_object(
        'status', 'pendente_formula',
        'positivo', NULL,
        'cor', NULL,
        'nota', v_nota,
        'corte', v_corte,
        'escala', v_escala,
        'regime', v_regime,
        'exame_sessao_id', v_exame_sessao_id,
        'exame_componentes', v_exame_componentes,
        'exame_componentes_completos', v_exame_componentes_completos,
        'motivo', 'exame_aguarda_componentes'
      );
    END IF;


    IF v_exame_tipo IN ('recurso', 'extraordinario') THEN
      v_nota_final := v_exame_nota;
    ELSE
      IF v_nota IS NULL THEN
        RETURN jsonb_build_object(
          'status', 'pendente_formula',
          'positivo', NULL,
          'cor', NULL,
          'nota', NULL,
          'corte', v_corte,
          'escala', v_escala,
          'regime', v_regime,
          'exame_sessao_id', v_exame_sessao_id,
          'motivo', 'percurso_aguarda_mt3'
        );
      END IF;
      v_nota_final := (v_nota * v_peso_percurso) + (v_exame_nota * v_peso_exame);
    END IF;

    v_nota_final := round(v_nota_final, 1);
    RETURN jsonb_build_object(
      'status', CASE WHEN v_nota_final >= v_corte THEN 'aprovado' ELSE 'reprovado' END,
      'positivo', (v_nota_final >= v_corte),
      'cor', CASE WHEN v_nota_final >= v_corte THEN 'azul' ELSE 'vermelho' END,
      'nota', v_nota_final,
      'corte', v_corte,
      'escala', v_escala,
      'regime', v_regime,
      'exame_sessao_id', v_exame_sessao_id,
      'exame_nota', round(v_exame_nota, 1),
      'motivo', 'mfd_exame_resolvida'
    );
  END IF;

  IF v_nota IS NULL THEN
    RETURN jsonb_build_object(
      'status', 'pendente_dados',
      'positivo', NULL,
      'cor', NULL,
      'nota', NULL,
      'corte', v_corte,
      'escala', v_escala,
      'regime', v_regime,
      'motivo', 'nota_nao_disponivel'
    );
  END IF;

  RETURN jsonb_build_object(
    'status', CASE WHEN v_nota >= v_corte THEN 'aprovado' ELSE 'reprovado' END,
    'positivo', (v_nota >= v_corte),
    'cor', CASE WHEN v_nota >= v_corte THEN 'azul' ELSE 'vermelho' END,
    'nota', round(v_nota, 1),
    'corte', v_corte,
    'escala', v_escala,
    'regime', v_regime,
    'motivo', 'nota_resolvida'
  );
END;
$function$
;
CREATE OR REPLACE FUNCTION public.trigger_sync_dependencias_exame_resultado()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_matricula_id uuid;
  v_escola_id uuid;
  v_destino record;
BEGIN
  -- Documentary dependency targets must never enter the legacy transition sync.
  IF TG_OP = 'DELETE' THEN
    IF OLD.dependencia_id IS NOT NULL THEN RETURN OLD; END IF;
  ELSE
    IF NEW.dependencia_id IS NOT NULL THEN RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    v_matricula_id := OLD.matricula_id;
    v_escola_id := OLD.escola_id;
  ELSE
    v_matricula_id := NEW.matricula_id;
    v_escola_id := NEW.escola_id;
  END IF;

  FOR v_destino IN
    SELECT m.id
    FROM public.matriculas m
    WHERE m.escola_id = v_escola_id
      AND m.origem_transicao_matricula_id = v_matricula_id
  LOOP
    PERFORM public.sync_dependencias_academicas_transicao(
      v_escola_id,
      v_matricula_id,
      v_destino.id
    );
  END LOOP;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.trigger_sync_dependencias_exame_sessao()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_item record;
BEGIN
  IF OLD.estado IS NOT DISTINCT FROM NEW.estado THEN
    RETURN NEW;
  END IF;

  IF NEW.estado NOT IN ('publicada','encerrada','cancelada') THEN
    RETURN NEW;
  END IF;

  FOR v_item IN
    SELECT DISTINCT
      er.escola_id,
      er.matricula_id,
      m.id AS matricula_destino_id
    FROM public.exame_resultados er
    JOIN public.matriculas m
      ON m.escola_id = er.escola_id
     AND m.origem_transicao_matricula_id = er.matricula_id
    WHERE er.exame_sessao_id = NEW.id
      AND er.dependencia_id IS NULL
  LOOP
    PERFORM public.sync_dependencias_academicas_transicao(
      v_item.escola_id,
      v_item.matricula_id,
      v_item.matricula_destino_id
    );
  END LOOP;

  RETURN NEW;
END;
$function$
;
COMMIT;
