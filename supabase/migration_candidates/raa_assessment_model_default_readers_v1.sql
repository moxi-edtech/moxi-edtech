-- CANDIDATE ONLY. Rebuild private materialized read model in one transaction.
-- Must precede enabling multiple typed defaults. Exact installed definition
-- guard avoids replacing a newer production view. No CASCADE.
BEGIN;
SET LOCAL search_path = public, extensions;
DO $guard$ BEGIN
 IF pg_get_viewdef('internal.mv_boletim_por_matricula'::regclass,true) IS DISTINCT FROM $expected$ WITH configuracoes AS (
         SELECT configuracoes_escola.escola_id,
            COALESCE(configuracoes_escola.modelo_avaliacao, 'SIMPLIFICADO'::text) AS modelo_avaliacao,
            configuracoes_escola.avaliacao_config
           FROM configuracoes_escola
        ), componentes_escola AS (
         SELECT c.escola_id,
            upper(comp.code) AS code,
            comp.peso,
            COALESCE(comp.ativo, true) AS ativo
           FROM configuracoes c
             LEFT JOIN LATERAL jsonb_to_recordset(
                CASE
                    WHEN jsonb_typeof(c.avaliacao_config -> 'componentes'::text) = 'array'::text THEN c.avaliacao_config -> 'componentes'::text
                    ELSE '[]'::jsonb
                END) comp(code text, peso numeric, ativo boolean) ON true
        ), componentes_modelo AS (
         SELECT ma.id AS modelo_id,
            upper(comp.code) AS code,
            comp.peso,
            COALESCE(comp.ativo, true) AS ativo
           FROM modelos_avaliacao ma
             LEFT JOIN LATERAL jsonb_to_recordset(
                CASE
                    WHEN jsonb_typeof(ma.componentes) = 'array'::text THEN ma.componentes
                    ELSE '[]'::jsonb
                END) comp(code text, peso numeric, ativo boolean) ON true
        ), base AS (
         SELECT m.id AS matricula_id,
            m.aluno_id,
            m.turma_id,
            m.escola_id,
            m.ano_letivo,
            td.id AS turma_disciplina_id,
            COALESCE(td.conta_para_media_med, true) AS conta_para_media_med,
            cm.disciplina_id,
            cm.curso_id,
            cm.classe_id,
            cm.avaliacao_mode,
            cm.avaliacao_modelo_id,
            cm.avaliacao_disciplina_id,
            cm.modelo_excecao_id,
            dc.nome AS disciplina_nome,
            dc.sigla AS disciplina_sigla
           FROM matriculas m
             JOIN turma_disciplinas td ON td.turma_id = m.turma_id AND td.escola_id = m.escola_id
             JOIN curso_matriz cm ON cm.id = td.curso_matriz_id
             JOIN disciplinas_catalogo dc ON dc.id = cm.disciplina_id
          WHERE m.status = ANY (ARRAY['ativo'::text, 'ativa'::text, 'active'::text])
        ), matriz_base AS (
         SELECT cm.escola_id,
            cm.curso_id,
            cm.classe_id,
            cm.disciplina_id,
            cm.avaliacao_modelo_id
           FROM curso_matriz cm
          WHERE cm.ativo = true
        ), avaliacoes AS (
         SELECT b.matricula_id,
            b.aluno_id,
            b.turma_id,
            b.escola_id,
            b.ano_letivo,
            b.turma_disciplina_id,
            b.conta_para_media_med,
            b.disciplina_id,
            b.curso_id,
            b.classe_id,
            b.avaliacao_mode,
            b.avaliacao_modelo_id,
            b.avaliacao_disciplina_id,
            b.modelo_excecao_id,
            b.disciplina_nome,
            b.disciplina_sigla,
            a.id AS avaliacao_id,
            a.nome AS avaliacao_nome,
            a.tipo AS avaliacao_tipo,
            a.trimestre,
            a.peso AS avaliacao_peso
           FROM base b
             LEFT JOIN public.avaliacoes a ON a.turma_disciplina_id = b.turma_disciplina_id AND a.ano_letivo = b.ano_letivo
        ), notas AS (
         SELECT a.matricula_id,
            a.aluno_id,
            a.turma_id,
            a.escola_id,
            a.ano_letivo,
            a.turma_disciplina_id,
            a.conta_para_media_med,
            a.disciplina_id,
            a.curso_id,
            a.classe_id,
            a.avaliacao_mode,
            a.avaliacao_modelo_id,
            a.avaliacao_disciplina_id,
            a.modelo_excecao_id,
            a.disciplina_nome,
            a.disciplina_sigla,
            a.avaliacao_id,
            a.avaliacao_nome,
            a.avaliacao_tipo,
            a.trimestre,
            a.avaliacao_peso,
            n.valor AS nota,
            COALESCE(n.is_isento, false) AS is_isento
           FROM avaliacoes a
             LEFT JOIN public.notas n ON n.matricula_id = a.matricula_id AND n.avaliacao_id = a.avaliacao_id
        ), calc AS (
         SELECT n.matricula_id,
            n.aluno_id,
            n.turma_id,
            n.escola_id,
            n.ano_letivo,
            n.turma_disciplina_id,
            n.conta_para_media_med,
            n.disciplina_id,
            n.curso_id,
            n.classe_id,
            n.avaliacao_mode,
            n.avaliacao_modelo_id,
            n.avaliacao_disciplina_id,
            n.modelo_excecao_id,
            n.disciplina_nome,
            n.disciplina_sigla,
            n.avaliacao_id,
            n.avaliacao_nome,
            n.avaliacao_tipo,
            n.trimestre,
            n.avaliacao_peso,
            n.nota,
            n.is_isento,
            COALESCE(
                CASE
                    WHEN n.avaliacao_mode = 'custom'::text AND n.avaliacao_modelo_id IS NOT NULL THEN 'CUSTOM'::text
                    WHEN n.avaliacao_mode = 'inherit_disciplina'::text AND mb.avaliacao_modelo_id IS NOT NULL THEN 'CUSTOM'::text
                    ELSE NULL::text
                END, cfg.modelo_avaliacao, 'SIMPLIFICADO'::text) AS modelo_avaliacao,
            COALESCE(cmc.peso, comp.peso, n.avaliacao_peso, 1::numeric) AS peso_aplicado,
            COALESCE(ma_excecao.formula, ma_curso.formula, ma_global.formula, '{"tipo": "aritmetica_simples", "mt_formula": ["MAC", "NPP", "PT"]}'::jsonb) AS formula_avaliacao
           FROM notas n
             LEFT JOIN configuracoes cfg ON cfg.escola_id = n.escola_id
             LEFT JOIN matriz_base mb ON mb.escola_id = n.escola_id AND mb.curso_id = n.curso_id AND mb.classe_id = n.classe_id AND mb.disciplina_id = n.avaliacao_disciplina_id
             LEFT JOIN modelos_avaliacao ma_excecao ON ma_excecao.id = n.modelo_excecao_id
             LEFT JOIN modelos_avaliacao ma_curso ON ma_curso.escola_id = n.escola_id AND ma_curso.curso_id = n.curso_id AND ma_curso.is_default IS TRUE
             LEFT JOIN modelos_avaliacao ma_global ON ma_global.escola_id = n.escola_id AND (ma_global.id::text = cfg.modelo_avaliacao OR ma_global.nome = cfg.modelo_avaliacao)
             LEFT JOIN componentes_modelo cmc ON cmc.modelo_id =
                CASE
                    WHEN n.avaliacao_mode = 'custom'::text THEN n.avaliacao_modelo_id
                    WHEN n.avaliacao_mode = 'inherit_disciplina'::text THEN mb.avaliacao_modelo_id
                    ELSE NULL::uuid
                END AND cmc.ativo IS TRUE AND cmc.code = upper(COALESCE(n.avaliacao_tipo, n.avaliacao_nome))
             LEFT JOIN componentes_escola comp ON comp.escola_id = n.escola_id AND comp.ativo IS TRUE AND comp.code = upper(COALESCE(n.avaliacao_tipo, n.avaliacao_nome))
        )
 SELECT escola_id,
    matricula_id,
    aluno_id,
    turma_id,
    ano_letivo,
    disciplina_id,
    disciplina_nome,
    disciplina_sigla,
    trimestre,
    conta_para_media_med,
    jsonb_object_agg(COALESCE(avaliacao_tipo, avaliacao_nome), nota) FILTER (WHERE COALESCE(avaliacao_tipo, avaliacao_nome) IS NOT NULL) AS notas_por_tipo,
        CASE
            WHEN conta_para_media_med IS FALSE THEN NULL::numeric
            WHEN bool_or(is_isento) THEN NULL::numeric
            WHEN count(nota) FILTER (WHERE nota IS NOT NULL) = 0 THEN NULL::numeric
            WHEN modelo_avaliacao = 'DEPOIS'::text THEN NULL::numeric
            ELSE calcular_media_trimestral(jsonb_object_agg(COALESCE(avaliacao_tipo, avaliacao_nome), nota) FILTER (WHERE COALESCE(avaliacao_tipo, avaliacao_nome) IS NOT NULL), formula_avaliacao)
        END AS nota_final,
        CASE
            WHEN conta_para_media_med IS FALSE THEN 'NAO_CONTA'::text
            WHEN bool_or(is_isento) THEN 'ISENTO'::text
            WHEN modelo_avaliacao = 'DEPOIS'::text THEN 'PENDENTE_CONFIG'::text
            ELSE NULL::text
        END AS status,
    modelo_avaliacao = 'DEPOIS'::text AND conta_para_media_med IS TRUE AS needs_config,
        CASE
            WHEN conta_para_media_med IS FALSE THEN 0::bigint
            WHEN bool_or(is_isento) THEN 0::bigint
            ELSE count(avaliacao_id) FILTER (WHERE avaliacao_id IS NOT NULL)
        END AS total_avaliacoes,
        CASE
            WHEN conta_para_media_med IS FALSE THEN 0::bigint
            WHEN bool_or(is_isento) THEN 0::bigint
            ELSE count(nota) FILTER (WHERE nota IS NOT NULL)
        END AS total_notas,
        CASE
            WHEN conta_para_media_med IS FALSE THEN 0::bigint
            WHEN bool_or(is_isento) THEN 0::bigint
            WHEN count(avaliacao_id) FILTER (WHERE avaliacao_id IS NOT NULL) = 0 THEN 1::bigint
            ELSE GREATEST(count(avaliacao_id) FILTER (WHERE avaliacao_id IS NOT NULL) - count(nota) FILTER (WHERE nota IS NOT NULL), 0::bigint)
        END AS missing_count,
        CASE
            WHEN conta_para_media_med IS FALSE THEN false
            WHEN bool_or(is_isento) THEN false
            WHEN count(nota) FILTER (WHERE nota IS NOT NULL) = 0 THEN true
            ELSE count(nota) FILTER (WHERE nota IS NOT NULL) < count(avaliacao_id) FILTER (WHERE avaliacao_id IS NOT NULL)
        END AS has_missing
   FROM calc
  GROUP BY escola_id, matricula_id, aluno_id, turma_id, ano_letivo, disciplina_id, disciplina_nome, disciplina_sigla, trimestre, modelo_avaliacao, conta_para_media_med, formula_avaliacao;$expected$
 OR pg_get_viewdef('public.vw_boletim_por_matricula'::regclass,true) IS DISTINCT FROM $expected$ SELECT escola_id,
    matricula_id,
    aluno_id,
    turma_id,
    ano_letivo,
    disciplina_id,
    disciplina_nome,
    disciplina_sigla,
    trimestre,
    conta_para_media_med,
    notas_por_tipo,
    nota_final,
    status,
    needs_config,
    total_avaliacoes,
    total_notas,
    missing_count,
    has_missing
   FROM internal.mv_boletim_por_matricula b
  WHERE escola_id = (( SELECT current_tenant_escola_id() AS current_tenant_escola_id)) AND (( SELECT internal.klasse_grade_staff(current_tenant_escola_id()) AS klasse_grade_staff) OR (((matricula_id, trimestre) IN ( SELECT t.matricula_id,
            t.trimestre
           FROM internal.klasse_grade_published_terms(current_tenant_escola_id()) t(matricula_id, trimestre))) OR ((turma_id, disciplina_id) IN ( SELECT t.turma_id,
            t.disciplina_id
           FROM internal.klasse_grade_teacher_subjects(current_tenant_escola_id()) t(turma_id, disciplina_id)))) AND (EXISTS ( SELECT 1
           FROM matriculas m
          WHERE m.id = b.matricula_id AND m.escola_id = b.escola_id AND m.turma_id = b.turma_id AND m.aluno_id = b.aluno_id)));$expected$
 THEN RAISE EXCEPTION 'RAA_MODEL_READMODEL_DRIFT' USING ERRCODE='23514'; END IF;
END $guard$;
-- Snapshot column is shared with the offering inheritance candidate.
ALTER TABLE public.turma_disciplinas ADD COLUMN IF NOT EXISTS avaliacao_modelo_snapshot jsonb;

CREATE OR REPLACE FUNCTION public.balcao_pauta_completa(p_escola uuid, p_matricula uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE m record; td record; config record; modelo record; chosen public.modelos_avaliacao%ROWTYPE;
 comps jsonb; base_comps jsonb; formula_comps jsonb; model_type text; base_type text;
 component jsonb; term integer; terms integer[]; code text; n integer:=0;
BEGIN
 IF public.safe_auth_uid() IS NULL OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola OR NOT EXISTS(
 SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola AND eu.user_id=public.safe_auth_uid()
 AND eu.papel IN ('secretaria','admin_secretaria','admin_secretario','admin_financeiro','admin','admin_escola','staff_admin','diretor')) THEN RETURN false; END IF;
 SELECT x.*,t.curso_id,t.classe_id INTO m FROM public.matriculas x JOIN public.turmas t ON t.id=x.turma_id AND t.escola_id=x.escola_id
 WHERE x.id=p_matricula AND x.escola_id=p_escola;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT avaliacao_config,modelo_avaliacao INTO config FROM public.configuracoes_escola WHERE escola_id=p_escola;
 base_comps:=CASE WHEN jsonb_typeof(config.avaliacao_config)='array' THEN config.avaliacao_config
 WHEN jsonb_typeof(config.avaliacao_config->'componentes')='array' THEN config.avaliacao_config->'componentes' ELSE '[]'::jsonb END;
 base_type:='trimestral';
 IF jsonb_array_length(base_comps)=0 THEN
   SELECT a.* INTO modelo FROM public.modelos_avaliacao a WHERE a.escola_id=p_escola AND a.tipo='trimestral' AND (a.curso_id IS NULL OR a.curso_id=m.curso_id)
   AND ((a.curso_id=m.curso_id AND a.is_default) OR a.id::text=config.modelo_avaliacao::text OR a.nome=config.modelo_avaliacao::text OR a.curso_id IS NULL AND a.is_default)
   ORDER BY CASE WHEN a.curso_id=m.curso_id AND a.is_default THEN 1 WHEN a.id::text=config.modelo_avaliacao::text OR a.nome=config.modelo_avaliacao::text THEN 2 ELSE 3 END,a.updated_at DESC,a.id LIMIT 1;
   IF FOUND THEN
     formula_comps:=coalesce(modelo.formula->'componentes',modelo.formula->'components','[]'::jsonb);
     base_comps:=CASE WHEN jsonb_typeof(formula_comps)='array' AND jsonb_array_length(formula_comps)>0 THEN formula_comps
       WHEN jsonb_typeof(modelo.componentes)='array' THEN modelo.componentes WHEN jsonb_typeof(modelo.componentes->'componentes')='array' THEN modelo.componentes->'componentes' ELSE '[]'::jsonb END;
     base_type:=coalesce(modelo.tipo,'trimestral');
   END IF;
 END IF;
 FOR td IN SELECT d.id AS assignment_id,d.periodos_ativos AS assignment_periods,c.* FROM public.turma_disciplinas d
 JOIN public.curso_matriz c ON c.id=d.curso_matriz_id AND c.escola_id=d.escola_id
 WHERE d.escola_id=p_escola AND d.turma_id=m.turma_id AND internal.matricula_curricular_eligible_v1(p_escola,p_matricula,d.id) LOOP
   n:=n+1; comps:=base_comps; model_type:=base_type;
   chosen:=NULL;
   IF td.avaliacao_mode='custom' THEN
     SELECT a.* INTO chosen FROM public.modelos_avaliacao a WHERE a.escola_id=p_escola AND a.id=td.avaliacao_modelo_id;
   ELSIF td.avaliacao_mode='inherit_disciplina' THEN
     SELECT a.* INTO chosen FROM public.curso_matriz cm JOIN public.modelos_avaliacao a ON a.id=cm.avaliacao_modelo_id AND a.escola_id=cm.escola_id
     WHERE cm.escola_id=p_escola AND cm.curso_id=m.curso_id AND cm.classe_id=m.classe_id AND cm.disciplina_id=td.avaliacao_disciplina_id AND cm.ativo;
   END IF;
   IF chosen.id IS NOT NULL THEN
     formula_comps:=coalesce(chosen.formula->'componentes',chosen.formula->'components','[]'::jsonb);
     comps:=CASE WHEN jsonb_typeof(formula_comps)='array' AND jsonb_array_length(formula_comps)>0 THEN formula_comps
       WHEN jsonb_typeof(chosen.componentes)='array' THEN chosen.componentes WHEN jsonb_typeof(chosen.componentes->'componentes')='array' THEN chosen.componentes->'componentes' ELSE '[]'::jsonb END;
     model_type:=coalesce(chosen.tipo,'trimestral');
   END IF;
   IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(comps) c WHERE nullif(btrim(c->>'code'),'') IS NOT NULL AND coalesce((c->>'ativo')::boolean,true)) THEN RETURN false; END IF;
   terms:=CASE WHEN coalesce(cardinality(td.assignment_periods),0)=0 THEN ARRAY[1,2,3] ELSE td.assignment_periods END;
   IF model_type<>'trimestral' THEN terms:=ARRAY[0]; END IF;
   FOREACH term IN ARRAY terms LOOP
     FOR component IN SELECT value FROM jsonb_array_elements(comps) LOOP
       IF NOT coalesce((component->>'ativo')::boolean,true) OR nullif(btrim(component->>'code'),'') IS NULL THEN CONTINUE; END IF;
       code:=upper(btrim(component->>'code')); IF code='PT' THEN code:='NPT'; END IF;
       IF NOT EXISTS(SELECT 1 FROM public.notas nt JOIN public.avaliacoes a ON a.id=nt.avaliacao_id AND a.escola_id=nt.escola_id
         WHERE nt.escola_id=p_escola AND nt.matricula_id=p_matricula AND a.turma_disciplina_id=td.assignment_id
         AND (term=0 OR a.trimestre=term) AND (nt.is_isento OR nt.valor IS NOT NULL AND
         CASE WHEN upper(btrim(a.tipo))='PT' THEN 'NPT' ELSE upper(btrim(a.tipo)) END=code)) THEN RETURN false; END IF;
     END LOOP;
   END LOOP;
 END LOOP;
 RETURN n>0 AND n=(SELECT count(*) FROM public.turma_disciplinas d WHERE d.escola_id=p_escola AND d.turma_id=m.turma_id AND internal.matricula_curricular_eligible_v1(p_escola,p_matricula,d.id));
END $function$
;

CREATE OR REPLACE FUNCTION public.concluir_pauta_trimestral(p_escola_id uuid, p_turma_disciplina_id uuid, p_periodo_letivo_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_ctx record;
  v_cfg jsonb;
  v_cfg_model text;
  v_comp jsonb := '[]'::jsonb;
  v_formula jsonb;
  v_model_components jsonb;
  v_model_type text;
  v_model_id uuid;
  v_override_id uuid;
  v_required text[];
  v_ano_id uuid;
  v_trimestre integer;
  v_total integer;
  v_missing integer;
  v_new_id uuid;
  v_assigned boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Sessão não autenticada.';
  END IF;

  SELECT td.turma_id, td.periodos_ativos, t.nome AS turma_nome,
         t.curso_id, t.classe_id, coalesce(t.ano_letivo_id,t.session_id) AS ano_id,
         cm.disciplina_id, cm.avaliacao_mode, cm.avaliacao_modelo_id,
         cm.avaliacao_disciplina_id
  INTO v_ctx
  FROM public.turma_disciplinas td
  JOIN public.turmas t ON t.id = td.turma_id AND t.escola_id = p_escola_id
  JOIN public.curso_matriz cm ON cm.id = td.curso_matriz_id AND cm.escola_id = p_escola_id
  WHERE td.id = p_turma_disciplina_id AND td.escola_id = p_escola_id;

  IF NOT FOUND OR v_ctx.ano_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Disciplina/turma/ano não encontrados nesta escola.';
  END IF;
  v_ano_id := v_ctx.ano_id;

  SELECT pl.numero INTO v_trimestre
  FROM public.periodos_letivos pl
  WHERE pl.id = p_periodo_letivo_id AND pl.escola_id = p_escola_id
    AND pl.ano_letivo_id = v_ano_id
    AND pl.tipo::text = 'TRIMESTRE'
    AND pl.offering_id IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Trimestre não corresponde à turma e ao ano letivo.';
  END IF;

  IF coalesce(array_length(v_ctx.periodos_ativos,1),0) > 0
     AND NOT v_trimestre = ANY(v_ctx.periodos_ativos) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Esta disciplina não é oferecida neste trimestre.';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.professores pr
    JOIN public.turma_disciplinas td ON td.id = p_turma_disciplina_id
      AND td.escola_id = p_escola_id AND td.turma_id = v_ctx.turma_id
    WHERE pr.profile_id = v_uid AND pr.escola_id = p_escola_id
      AND (
        td.professor_id = pr.id
        OR EXISTS (
          SELECT 1 FROM public.turma_disciplinas_professores tdp
          WHERE tdp.professor_id = pr.id AND tdp.escola_id = p_escola_id
            AND tdp.turma_id = v_ctx.turma_id
            AND tdp.disciplina_id = v_ctx.disciplina_id
        )
      )
  ) OR EXISTS (
    SELECT 1 FROM public.escola_users eu
    WHERE eu.escola_id = p_escola_id AND eu.user_id = v_uid
      AND eu.papel = ANY(ARRAY['secretaria','admin_secretaria','admin_secretario',
                               'admin','admin_escola','staff_admin','diretor'])
  ) INTO v_assigned;
  IF NOT v_assigned THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Sem permissão para concluir esta pauta.';
  END IF;

  -- One transaction wins a completion. Repeated clicks cannot publish twice.
  PERFORM pg_advisory_xact_lock(hashtextextended(
    p_escola_id::text || ':' || p_turma_disciplina_id::text || ':' || p_periodo_letivo_id::text,0
  ));
  IF EXISTS (
    SELECT 1 FROM public.pauta_conclusoes pc
    WHERE pc.escola_id = p_escola_id AND pc.turma_disciplina_id = p_turma_disciplina_id
      AND pc.periodo_letivo_id = p_periodo_letivo_id
  ) THEN
    RETURN jsonb_build_object('ok',true,'already_completed',true);
  END IF;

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
      RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='O modelo académico não é trimestral.';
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

  IF coalesce(array_length(v_required,1),0) = 0 THEN
    RAISE EXCEPTION USING ERRCODE='P0001',
      MESSAGE='Configure os componentes da avaliação antes de concluir a pauta.';
  END IF;

  -- Acquire the publication fence before reading the eligible roster,
  -- not only when writing the completion row.
  IF internal.matricula_curricular_enabled_v1() THEN
    PERFORM 1 FROM public.turmas t WHERE t.id=v_ctx.turma_id AND t.escola_id=p_escola_id FOR UPDATE NOWAIT;
  END IF;
  SELECT count(*)::integer INTO v_total
  FROM public.matriculas m
  WHERE m.escola_id = p_escola_id AND m.turma_id = v_ctx.turma_id
    AND m.session_id = v_ano_id AND m.ativo IS TRUE
    AND internal.matricula_curricular_eligible_v1(p_escola_id,m.id,p_turma_disciplina_id);
  IF v_total = 0 THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='A turma não possui matrículas ativas.';
  END IF;

  SELECT count(*)::integer INTO v_missing
  FROM public.matriculas m
  CROSS JOIN unnest(v_required) required(tipo)
  WHERE m.escola_id = p_escola_id AND m.turma_id = v_ctx.turma_id
    AND m.session_id = v_ano_id AND m.ativo IS TRUE
    AND internal.matricula_curricular_eligible_v1(p_escola_id,m.id,p_turma_disciplina_id)
    AND NOT EXISTS (
      SELECT 1 FROM public.notas n
      JOIN public.avaliacoes a ON a.id = n.avaliacao_id AND a.escola_id = p_escola_id
      WHERE n.escola_id = p_escola_id AND n.matricula_id = m.id
        AND a.turma_disciplina_id = p_turma_disciplina_id
        AND a.periodo_letivo_id = p_periodo_letivo_id
        AND a.trimestre = v_trimestre
        AND (upper(trim(a.tipo)) = required.tipo
          OR (required.tipo IN ('NPT','PT') AND upper(trim(a.tipo)) IN ('NPT','PT')))
        AND n.valor IS NOT NULL
    );
  IF v_missing > 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = format('Ainda faltam %s notas/componentes nesta pauta. Guarde-as antes de concluir.',v_missing);
  END IF;

  INSERT INTO public.pauta_conclusoes(
    escola_id,turma_disciplina_id,periodo_letivo_id,total_alunos,total_componentes,concluido_por
  ) VALUES (
    p_escola_id,p_turma_disciplina_id,p_periodo_letivo_id,v_total,array_length(v_required,1),v_uid
  )
  ON CONFLICT (escola_id,turma_disciplina_id,periodo_letivo_id) DO NOTHING
  RETURNING id INTO v_new_id;
  RETURN jsonb_build_object(
    'ok',true,'already_completed',v_new_id IS NULL,
    'total_alunos',v_total,'total_componentes',array_length(v_required,1)
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.curriculo_sync_published_offerings(p_escola_id uuid, p_curso_id uuid, p_ano_letivo_id uuid, p_classe_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE v_school uuid:=public.current_tenant_escola_id(); v_default_modelo uuid;
  v_updated integer:=0; v_inserted integer:=0; v_obsolete integer:=0; v_class record;
BEGIN
  IF v_school IS NULL OR p_escola_id IS DISTINCT FROM v_school OR NOT coalesce(
    public.user_has_role_in_school(v_school,ARRAY['admin_escola','admin','admin_financeiro','admin_secretaria','diretor','super_admin','global_admin']),false)
  THEN RAISE EXCEPTION 'ACADEMIC_CONTEXT_FORBIDDEN' USING ERRCODE='42501'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.escola_id=v_school AND y.id=p_ano_letivo_id AND y.ativo)
  THEN RAISE EXCEPTION 'CURRICULUM_YEAR_NOT_ACTIVE' USING ERRCODE='23514'; END IF;
  IF current_setting('transaction_isolation')<>'read committed' THEN
    RAISE EXCEPTION 'ACADEMIC_CONTEXT_RETRY' USING ERRCODE='40001'; END IF;
  -- Match the legacy and class-level publication locks. The teacher lock is
  -- acquired with try-lock to avoid inversion against assignment RPCs.
  PERFORM pg_advisory_xact_lock(hashtextextended(v_school::text||':'||p_curso_id::text||':'||p_ano_letivo_id::text,0));
  FOR v_class IN SELECT DISTINCT t.classe_id FROM public.turmas t WHERE t.escola_id=v_school
    AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
    AND (p_classe_id IS NULL OR t.classe_id=p_classe_id) AND t.classe_id IS NOT NULL ORDER BY t.classe_id
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(v_school::text||':'||p_curso_id::text||':'||p_ano_letivo_id::text||':'||v_class.classe_id::text,0));
  END LOOP;
  IF NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||v_school::text,0))
  THEN RAISE EXCEPTION 'ACADEMIC_CONTEXT_RETRY' USING ERRCODE='40001'; END IF;

  -- Lock the operational class identities before selecting their offerings.
  PERFORM 1 FROM public.turmas t WHERE t.escola_id=v_school AND t.curso_id=p_curso_id
    AND t.ano_letivo_id=p_ano_letivo_id AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
    ORDER BY t.id FOR UPDATE;
  IF EXISTS(SELECT 1 FROM public.turmas t WHERE t.escola_id=v_school AND t.curso_id=p_curso_id
      AND t.ano_letivo_id=p_ano_letivo_id AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
      AND (t.session_id IS DISTINCT FROM p_ano_letivo_id OR t.classe_id IS NULL))
  THEN RAISE EXCEPTION 'CURRICULUM_CLASS_CONTEXT_INVALID' USING ERRCODE='23514'; END IF;

  PERFORM 1 FROM public.curso_curriculos cc WHERE cc.escola_id=v_school AND cc.curso_id=p_curso_id
    AND cc.ano_letivo_id=p_ano_letivo_id AND (p_classe_id IS NULL OR cc.classe_id IS NULL OR cc.classe_id=p_classe_id)
    ORDER BY cc.id FOR SHARE;
  PERFORM 1 FROM public.curso_matriz cm JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
    WHERE cc.escola_id=v_school AND cc.curso_id=p_curso_id AND cc.ano_letivo_id=p_ano_letivo_id
      AND (p_classe_id IS NULL OR cm.classe_id=p_classe_id) ORDER BY cm.id FOR SHARE OF cm;
  PERFORM 1 FROM public.turma_disciplinas td JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
    WHERE td.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
      AND (p_classe_id IS NULL OR t.classe_id=p_classe_id) ORDER BY td.id FOR UPDATE OF td;

  -- A single official matrix per class/subject is required. Never use latest
  -- arbitrary or prefer a draft. Historic rows remain in place.
  IF EXISTS(
    SELECT cm.classe_id,cm.disciplina_id FROM public.curso_matriz cm
    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.status='published'
      AND cc.ano_letivo_id=p_ano_letivo_id AND cc.curso_id=p_curso_id
      AND (cc.classe_id IS NULL OR cc.classe_id=cm.classe_id)
    WHERE cm.escola_id=v_school AND cm.curso_id=p_curso_id AND cm.ativo
      AND (p_classe_id IS NULL OR cm.classe_id=p_classe_id)
    GROUP BY cm.classe_id,cm.disciplina_id HAVING count(*)>1
  ) THEN RAISE EXCEPTION 'CURRICULUM_MATRIX_AMBIGUOUS' USING ERRCODE='23514'; END IF;

  -- Refuse a second identity for the same operational subject when there are
  -- multiple old rows or changed semantics. A review must resolve those
  -- explicitly; never silently reattach grades or alter a teacher's load.
  IF EXISTS(
    WITH desired AS (
      SELECT t.id turma_id,cm.id matriz_id,cm.disciplina_id
      FROM public.turmas t JOIN public.curso_matriz cm ON cm.escola_id=t.escola_id AND cm.curso_id=t.curso_id
        AND cm.classe_id=t.classe_id AND cm.ativo
      JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.status='published'
        AND cc.ano_letivo_id=t.ano_letivo_id AND cc.curso_id=t.curso_id AND (cc.classe_id IS NULL OR cc.classe_id=t.classe_id)
      WHERE t.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
        AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
    )
    SELECT 1 FROM desired d JOIN public.turma_disciplinas td ON td.escola_id=v_school AND td.turma_id=d.turma_id
    JOIN public.curso_matriz oldm ON oldm.id=td.curso_matriz_id AND oldm.escola_id=td.escola_id AND oldm.disciplina_id=d.disciplina_id
    JOIN public.curso_matriz newm ON newm.id=d.matriz_id AND newm.escola_id=v_school
    WHERE NOT EXISTS(SELECT 1 FROM public.turma_disciplinas current_td
      WHERE current_td.escola_id=v_school AND current_td.turma_id=d.turma_id AND current_td.curso_matriz_id=d.matriz_id)
    GROUP BY d.turma_id,d.matriz_id
    HAVING count(*)<>1 OR bool_or((to_jsonb(oldm)-ARRAY['id','curso_curriculo_id','created_at','ordem'])
      IS DISTINCT FROM (to_jsonb(newm)-ARRAY['id','curso_curriculo_id','created_at','ordem']))
  ) THEN RAISE EXCEPTION 'CURRICULUM_OFFERING_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;

  -- Existing official offering wins only if unique; we don't delete or merge
  -- archived rows. For exact equivalents preserve every field except matrix ID.
  WITH desired AS (
    SELECT t.id turma_id,cm.id matriz_id,cm.disciplina_id
    FROM public.turmas t JOIN public.curso_matriz cm ON cm.escola_id=t.escola_id AND cm.curso_id=t.curso_id
      AND cm.classe_id=t.classe_id AND cm.ativo
    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.status='published'
      AND cc.ano_letivo_id=t.ano_letivo_id AND cc.curso_id=t.curso_id AND (cc.classe_id IS NULL OR cc.classe_id=t.classe_id)
    WHERE t.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
      AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
  ), candidates AS (
    SELECT td.id,d.matriz_id FROM desired d JOIN public.turma_disciplinas td ON td.escola_id=v_school AND td.turma_id=d.turma_id
    JOIN public.curso_matriz om ON om.id=td.curso_matriz_id AND om.escola_id=td.escola_id AND om.disciplina_id=d.disciplina_id
    WHERE td.curso_matriz_id<>d.matriz_id AND NOT EXISTS(SELECT 1 FROM public.turma_disciplinas x
      WHERE x.escola_id=v_school AND x.turma_id=d.turma_id AND x.curso_matriz_id=d.matriz_id)
  )
  UPDATE public.turma_disciplinas td SET curso_matriz_id=c.matriz_id FROM candidates c
    WHERE td.id=c.id AND td.escola_id=v_school;
  GET DIAGNOSTICS v_updated=ROW_COUNT;

  SELECT id INTO v_default_modelo FROM public.modelos_avaliacao
    WHERE escola_id=v_school AND tipo='trimestral' AND is_default=true AND (curso_id=p_curso_id OR curso_id IS NULL) ORDER BY (curso_id IS NOT NULL) DESC,updated_at DESC,id LIMIT 1;
  INSERT INTO public.turma_disciplinas(escola_id,turma_id,curso_matriz_id,professor_id,carga_horaria_semanal,
    classificacao,entra_no_horario,periodos_ativos,avaliacao_mode,avaliacao_disciplina_id,modelo_avaliacao_id,conta_para_media_med)
  SELECT v_school,t.id,cm.id,NULL,cm.carga_horaria_semanal,cm.classificacao,cm.entra_no_horario,cm.periodos_ativos,
    coalesce(cm.avaliacao_mode,'inherit_school'),coalesce(cm.avaliacao_disciplina_id,cm.disciplina_id),
    coalesce(cm.avaliacao_modelo_id,v_default_modelo),cm.conta_para_media_med
  FROM public.turmas t JOIN public.curso_matriz cm ON cm.escola_id=t.escola_id AND cm.curso_id=t.curso_id
    AND cm.classe_id=t.classe_id AND cm.ativo
  JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.status='published'
    AND cc.ano_letivo_id=t.ano_letivo_id AND cc.curso_id=t.curso_id AND (cc.classe_id IS NULL OR cc.classe_id=t.classe_id)
  WHERE t.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
    AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
  ON CONFLICT(escola_id,turma_id,curso_matriz_id) DO NOTHING;
  GET DIAGNOSTICS v_inserted=ROW_COUNT;
  SELECT count(*)::integer INTO v_obsolete FROM public.turma_disciplinas td
    JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
    JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
    WHERE td.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
      AND (p_classe_id IS NULL OR t.classe_id=p_classe_id) AND (cc.status<>'published' OR NOT cm.ativo);
  RETURN jsonb_build_object('updated',v_updated,'inserted',v_inserted,'archived_retained',v_obsolete);
END $function$
;

CREATE OR REPLACE FUNCTION public.raa_nota_percurso_atual(p_escola_id uuid, p_matricula_id uuid, p_disciplina_id uuid)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
 DECLARE result numeric;
 BEGIN
   IF auth.uid() IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.escola_users eu
     WHERE eu.escola_id=p_escola_id AND eu.user_id=auth.uid()) AND NOT EXISTS(
     SELECT 1 FROM public.matriculas m WHERE m.escola_id=p_escola_id AND m.id=p_matricula_id
     AND public.portal_user_can_access_aluno(m.aluno_id)) THEN
     RAISE EXCEPTION 'ACADEMIC_FORBIDDEN' USING ERRCODE='42501';
   END IF;
   SELECT avg(q.nota_final) INTO result FROM ( WITH configuracoes AS (
         SELECT configuracoes_escola.escola_id,
            COALESCE(configuracoes_escola.modelo_avaliacao, 'SIMPLIFICADO'::text) AS modelo_avaliacao,
            configuracoes_escola.avaliacao_config
           FROM configuracoes_escola
        ), componentes_escola AS (
         SELECT c.escola_id,
            upper(comp.code) AS code,
            comp.peso,
            COALESCE(comp.ativo, true) AS ativo
           FROM configuracoes c
             LEFT JOIN LATERAL jsonb_to_recordset(
                CASE
                    WHEN jsonb_typeof(c.avaliacao_config -> 'componentes'::text) = 'array'::text THEN c.avaliacao_config -> 'componentes'::text
                    ELSE '[]'::jsonb
                END) comp(code text, peso numeric, ativo boolean) ON true
        ), componentes_modelo AS (
         SELECT ma.id AS modelo_id,
            upper(comp.code) AS code,
            comp.peso,
            COALESCE(comp.ativo, true) AS ativo
           FROM modelos_avaliacao ma
             LEFT JOIN LATERAL jsonb_to_recordset(
                CASE
                    WHEN jsonb_typeof(ma.componentes) = 'array'::text THEN ma.componentes
                    ELSE '[]'::jsonb
                END) comp(code text, peso numeric, ativo boolean) ON true
        ), base AS (
         SELECT m.id AS matricula_id,
            m.aluno_id,
            m.turma_id,
            m.escola_id,
            m.ano_letivo,
            td.id AS turma_disciplina_id,
            td.avaliacao_modelo_snapshot,
            COALESCE(td.conta_para_media_med, true) AS conta_para_media_med,
            cm.disciplina_id,
            cm.curso_id,
            cm.classe_id,
            cm.avaliacao_mode,
            cm.avaliacao_modelo_id,
            cm.avaliacao_disciplina_id,
            cm.modelo_excecao_id,
            dc.nome AS disciplina_nome,
            dc.sigla AS disciplina_sigla
           FROM matriculas m
             JOIN turma_disciplinas td ON td.turma_id = m.turma_id AND td.escola_id = m.escola_id
               AND internal.matricula_curricular_eligible_v1(m.escola_id,m.id,td.id)
             JOIN curso_matriz cm ON cm.id = td.curso_matriz_id
             JOIN disciplinas_catalogo dc ON dc.id = cm.disciplina_id
          WHERE m.status = ANY (ARRAY['ativo'::text, 'ativa'::text, 'active'::text, 'pendente'::text, 'concluido'::text])
        ), matriz_base AS (
         SELECT cm.escola_id,
            cm.curso_id,
            cm.classe_id,
            cm.disciplina_id,
            cm.avaliacao_modelo_id
           FROM curso_matriz cm
          WHERE cm.ativo = true
        ), avaliacoes AS (
         SELECT b.matricula_id,
            b.aluno_id,
            b.turma_id,
            b.escola_id,
            b.ano_letivo,
            b.turma_disciplina_id,
            b.avaliacao_modelo_snapshot,
            b.conta_para_media_med,
            b.disciplina_id,
            b.curso_id,
            b.classe_id,
            b.avaliacao_mode,
            b.avaliacao_modelo_id,
            b.avaliacao_disciplina_id,
            b.modelo_excecao_id,
            b.disciplina_nome,
            b.disciplina_sigla,
            a.id AS avaliacao_id,
            a.nome AS avaliacao_nome,
            a.tipo AS avaliacao_tipo,
            a.trimestre,
            a.peso AS avaliacao_peso
           FROM base b
             LEFT JOIN public.avaliacoes a ON a.turma_disciplina_id = b.turma_disciplina_id AND a.ano_letivo = b.ano_letivo
        ), notas AS (
         SELECT a.matricula_id,
            a.aluno_id,
            a.turma_id,
            a.escola_id,
            a.ano_letivo,
            a.turma_disciplina_id,
            a.avaliacao_modelo_snapshot,
            a.conta_para_media_med,
            a.disciplina_id,
            a.curso_id,
            a.classe_id,
            a.avaliacao_mode,
            a.avaliacao_modelo_id,
            a.avaliacao_disciplina_id,
            a.modelo_excecao_id,
            a.disciplina_nome,
            a.disciplina_sigla,
            a.avaliacao_id,
            a.avaliacao_nome,
            a.avaliacao_tipo,
            a.trimestre,
            a.avaliacao_peso,
            n.valor AS nota,
            COALESCE(n.is_isento, false) AS is_isento
           FROM avaliacoes a
             LEFT JOIN public.notas n ON n.matricula_id = a.matricula_id AND n.avaliacao_id = a.avaliacao_id
        ), calc AS (
         SELECT n.matricula_id,
            n.aluno_id,
            n.turma_id,
            n.escola_id,
            n.ano_letivo,
            n.turma_disciplina_id,
            n.conta_para_media_med,
            n.disciplina_id,
            n.curso_id,
            n.classe_id,
            n.avaliacao_mode,
            n.avaliacao_modelo_id,
            n.avaliacao_disciplina_id,
            n.modelo_excecao_id,
            n.disciplina_nome,
            n.disciplina_sigla,
            n.avaliacao_id,
            n.avaliacao_nome,
            n.avaliacao_tipo,
            n.trimestre,
            n.avaliacao_peso,
            n.nota,
            n.is_isento,
            CASE WHEN n.avaliacao_modelo_snapshot IS NOT NULL THEN
                CASE WHEN n.avaliacao_modelo_snapshot->>'tipo'='trimestral'
                       AND n.avaliacao_modelo_snapshot->>'estado'='resolvido' THEN 'CUSTOM'
                     WHEN n.avaliacao_modelo_snapshot->>'tipo'='trimestral'
                       AND n.avaliacao_modelo_snapshot->>'estado'='configuracao_legada'
                       THEN coalesce(n.avaliacao_modelo_snapshot->>'modelo_legado','SIMPLIFICADO')
                     ELSE 'DEPOIS' END
                ELSE COALESCE(
                CASE
                    WHEN n.avaliacao_mode = 'custom'::text AND n.avaliacao_modelo_id IS NOT NULL THEN 'CUSTOM'::text
                    WHEN n.avaliacao_mode = 'inherit_disciplina'::text AND mb.avaliacao_modelo_id IS NOT NULL THEN 'CUSTOM'::text
                    ELSE NULL::text
                END, cfg.modelo_avaliacao, 'SIMPLIFICADO'::text) END AS modelo_avaliacao,
            COALESCE(cmc.peso, comp.peso, n.avaliacao_peso, 1::numeric) AS peso_aplicado,
            CASE WHEN n.avaliacao_modelo_snapshot IS NOT NULL THEN n.avaliacao_modelo_snapshot->'formula'
            ELSE COALESCE(ma_excecao.formula, ma_curso.formula, ma_global.formula, '{"tipo": "aritmetica_simples", "mt_formula": ["MAC", "NPP", "PT"]}'::jsonb) END AS formula_avaliacao
           FROM notas n
             LEFT JOIN configuracoes cfg ON cfg.escola_id = n.escola_id
             LEFT JOIN matriz_base mb ON n.avaliacao_modelo_snapshot IS NULL AND mb.escola_id = n.escola_id AND mb.curso_id = n.curso_id AND mb.classe_id = n.classe_id AND mb.disciplina_id = n.avaliacao_disciplina_id
             LEFT JOIN modelos_avaliacao ma_excecao ON n.avaliacao_modelo_snapshot IS NULL AND ma_excecao.id = n.modelo_excecao_id AND ma_excecao.escola_id = n.escola_id AND ma_excecao.tipo <> 'pap'
             LEFT JOIN modelos_avaliacao ma_curso ON n.avaliacao_modelo_snapshot IS NULL AND ma_curso.escola_id = n.escola_id AND ma_curso.curso_id = n.curso_id AND ma_curso.is_default IS TRUE AND ma_curso.tipo = 'trimestral'
             LEFT JOIN modelos_avaliacao ma_global ON n.avaliacao_modelo_snapshot IS NULL AND ma_global.escola_id = n.escola_id AND ma_global.curso_id IS NULL AND ma_global.tipo = 'trimestral' AND (ma_global.id::text = cfg.modelo_avaliacao OR ma_global.nome = cfg.modelo_avaliacao)
             LEFT JOIN componentes_modelo cmc ON n.avaliacao_modelo_snapshot IS NULL AND cmc.modelo_id =
                CASE
                    WHEN n.avaliacao_mode = 'custom'::text THEN n.avaliacao_modelo_id
                    WHEN n.avaliacao_mode = 'inherit_disciplina'::text THEN mb.avaliacao_modelo_id
                    ELSE NULL::uuid
                END AND cmc.ativo IS TRUE AND cmc.code = upper(COALESCE(n.avaliacao_tipo, n.avaliacao_nome))
             LEFT JOIN componentes_escola comp ON n.avaliacao_modelo_snapshot IS NULL AND comp.escola_id = n.escola_id AND comp.ativo IS TRUE AND comp.code = upper(COALESCE(n.avaliacao_tipo, n.avaliacao_nome))
        )
 SELECT escola_id,
    matricula_id,
    aluno_id,
    turma_id,
    ano_letivo,
    disciplina_id,
    disciplina_nome,
    disciplina_sigla,
    trimestre,
    conta_para_media_med,
    jsonb_object_agg(COALESCE(avaliacao_tipo, avaliacao_nome), nota) FILTER (WHERE COALESCE(avaliacao_tipo, avaliacao_nome) IS NOT NULL) AS notas_por_tipo,
        CASE
            WHEN conta_para_media_med IS FALSE THEN NULL::numeric
            WHEN bool_or(is_isento) THEN NULL::numeric
            WHEN count(nota) FILTER (WHERE nota IS NOT NULL) = 0 THEN NULL::numeric
            WHEN modelo_avaliacao = 'DEPOIS'::text THEN NULL::numeric
            ELSE calcular_media_trimestral(jsonb_object_agg(COALESCE(avaliacao_tipo, avaliacao_nome), nota) FILTER (WHERE COALESCE(avaliacao_tipo, avaliacao_nome) IS NOT NULL), formula_avaliacao)
        END AS nota_final,
        CASE
            WHEN conta_para_media_med IS FALSE THEN 'NAO_CONTA'::text
            WHEN bool_or(is_isento) THEN 'ISENTO'::text
            WHEN modelo_avaliacao = 'DEPOIS'::text THEN 'PENDENTE_CONFIG'::text
            ELSE NULL::text
        END AS status,
    modelo_avaliacao = 'DEPOIS'::text AND conta_para_media_med IS TRUE AS needs_config,
        CASE
            WHEN conta_para_media_med IS FALSE THEN 0::bigint
            WHEN bool_or(is_isento) THEN 0::bigint
            ELSE count(avaliacao_id) FILTER (WHERE avaliacao_id IS NOT NULL)
        END AS total_avaliacoes,
        CASE
            WHEN conta_para_media_med IS FALSE THEN 0::bigint
            WHEN bool_or(is_isento) THEN 0::bigint
            ELSE count(nota) FILTER (WHERE nota IS NOT NULL)
        END AS total_notas,
        CASE
            WHEN conta_para_media_med IS FALSE THEN 0::bigint
            WHEN bool_or(is_isento) THEN 0::bigint
            WHEN count(avaliacao_id) FILTER (WHERE avaliacao_id IS NOT NULL) = 0 THEN 1::bigint
            ELSE GREATEST(count(avaliacao_id) FILTER (WHERE avaliacao_id IS NOT NULL) - count(nota) FILTER (WHERE nota IS NOT NULL), 0::bigint)
        END AS missing_count,
        CASE
            WHEN conta_para_media_med IS FALSE THEN false
            WHEN bool_or(is_isento) THEN false
            WHEN count(nota) FILTER (WHERE nota IS NOT NULL) = 0 THEN true
            ELSE count(nota) FILTER (WHERE nota IS NOT NULL) < count(avaliacao_id) FILTER (WHERE avaliacao_id IS NOT NULL)
        END AS has_missing
   FROM calc
  GROUP BY escola_id, matricula_id, aluno_id, turma_id, ano_letivo, disciplina_id, disciplina_nome, disciplina_sigla, trimestre, modelo_avaliacao, conta_para_media_med, formula_avaliacao) q
     WHERE q.escola_id=p_escola_id AND q.matricula_id=p_matricula_id AND q.disciplina_id=p_disciplina_id;
   RETURN result;
 END; $function$
;

ALTER MATERIALIZED VIEW internal.mv_boletim_por_matricula RENAME TO mv_boletim_por_matricula_before_typed_defaults;
ALTER INDEX internal.ux_mv_boletim_por_matricula RENAME TO ux_mv_boletim_before_typed_defaults;
CREATE MATERIALIZED VIEW internal.mv_boletim_por_matricula AS
WITH configuracoes AS (
         SELECT configuracoes_escola.escola_id,
            COALESCE(configuracoes_escola.modelo_avaliacao, 'SIMPLIFICADO'::text) AS modelo_avaliacao,
            configuracoes_escola.avaliacao_config
           FROM configuracoes_escola
        ), componentes_escola AS (
         SELECT c.escola_id,
            upper(comp.code) AS code,
            comp.peso,
            COALESCE(comp.ativo, true) AS ativo
           FROM configuracoes c
             LEFT JOIN LATERAL jsonb_to_recordset(
                CASE
                    WHEN jsonb_typeof(c.avaliacao_config -> 'componentes'::text) = 'array'::text THEN c.avaliacao_config -> 'componentes'::text
                    ELSE '[]'::jsonb
                END) comp(code text, peso numeric, ativo boolean) ON true
        ), componentes_modelo AS (
         SELECT ma.id AS modelo_id,
            upper(comp.code) AS code,
            comp.peso,
            COALESCE(comp.ativo, true) AS ativo
           FROM modelos_avaliacao ma
             LEFT JOIN LATERAL jsonb_to_recordset(
                CASE
                    WHEN jsonb_typeof(ma.componentes) = 'array'::text THEN ma.componentes
                    ELSE '[]'::jsonb
                END) comp(code text, peso numeric, ativo boolean) ON true
        ), base AS (
         SELECT m.id AS matricula_id,
            m.aluno_id,
            m.turma_id,
            m.escola_id,
            m.ano_letivo,
            td.id AS turma_disciplina_id,
            td.avaliacao_modelo_snapshot,
            COALESCE(td.conta_para_media_med, true) AS conta_para_media_med,
            cm.disciplina_id,
            cm.curso_id,
            cm.classe_id,
            cm.avaliacao_mode,
            cm.avaliacao_modelo_id,
            cm.avaliacao_disciplina_id,
            cm.modelo_excecao_id,
            dc.nome AS disciplina_nome,
            dc.sigla AS disciplina_sigla
           FROM matriculas m
             JOIN turma_disciplinas td ON td.turma_id = m.turma_id AND td.escola_id = m.escola_id
               AND internal.matricula_curricular_eligible_v1(m.escola_id,m.id,td.id)
             JOIN curso_matriz cm ON cm.id = td.curso_matriz_id
             JOIN disciplinas_catalogo dc ON dc.id = cm.disciplina_id
          WHERE m.status = ANY (ARRAY['ativo'::text, 'ativa'::text, 'active'::text])
        ), matriz_base AS (
         SELECT cm.escola_id,
            cm.curso_id,
            cm.classe_id,
            cm.disciplina_id,
            cm.avaliacao_modelo_id
           FROM curso_matriz cm
          WHERE cm.ativo = true
        ), avaliacoes AS (
         SELECT b.matricula_id,
            b.aluno_id,
            b.turma_id,
            b.escola_id,
            b.ano_letivo,
            b.turma_disciplina_id,
            b.avaliacao_modelo_snapshot,
            b.conta_para_media_med,
            b.disciplina_id,
            b.curso_id,
            b.classe_id,
            b.avaliacao_mode,
            b.avaliacao_modelo_id,
            b.avaliacao_disciplina_id,
            b.modelo_excecao_id,
            b.disciplina_nome,
            b.disciplina_sigla,
            a.id AS avaliacao_id,
            a.nome AS avaliacao_nome,
            a.tipo AS avaliacao_tipo,
            a.trimestre,
            a.peso AS avaliacao_peso
           FROM base b
             LEFT JOIN public.avaliacoes a ON a.turma_disciplina_id = b.turma_disciplina_id AND a.ano_letivo = b.ano_letivo
        ), notas AS (
         SELECT a.matricula_id,
            a.aluno_id,
            a.turma_id,
            a.escola_id,
            a.ano_letivo,
            a.turma_disciplina_id,
            a.avaliacao_modelo_snapshot,
            a.conta_para_media_med,
            a.disciplina_id,
            a.curso_id,
            a.classe_id,
            a.avaliacao_mode,
            a.avaliacao_modelo_id,
            a.avaliacao_disciplina_id,
            a.modelo_excecao_id,
            a.disciplina_nome,
            a.disciplina_sigla,
            a.avaliacao_id,
            a.avaliacao_nome,
            a.avaliacao_tipo,
            a.trimestre,
            a.avaliacao_peso,
            n.valor AS nota,
            COALESCE(n.is_isento, false) AS is_isento
           FROM avaliacoes a
             LEFT JOIN public.notas n ON n.matricula_id = a.matricula_id AND n.avaliacao_id = a.avaliacao_id
        ), calc AS (
         SELECT n.matricula_id,
            n.aluno_id,
            n.turma_id,
            n.escola_id,
            n.ano_letivo,
            n.turma_disciplina_id,
            n.conta_para_media_med,
            n.disciplina_id,
            n.curso_id,
            n.classe_id,
            n.avaliacao_mode,
            n.avaliacao_modelo_id,
            n.avaliacao_disciplina_id,
            n.modelo_excecao_id,
            n.disciplina_nome,
            n.disciplina_sigla,
            n.avaliacao_id,
            n.avaliacao_nome,
            n.avaliacao_tipo,
            n.trimestre,
            n.avaliacao_peso,
            n.nota,
            n.is_isento,
            CASE WHEN n.avaliacao_modelo_snapshot IS NOT NULL THEN
                CASE WHEN n.avaliacao_modelo_snapshot->>'tipo'='trimestral'
                       AND n.avaliacao_modelo_snapshot->>'estado'='resolvido' THEN 'CUSTOM'
                     WHEN n.avaliacao_modelo_snapshot->>'tipo'='trimestral'
                       AND n.avaliacao_modelo_snapshot->>'estado'='configuracao_legada'
                       THEN coalesce(n.avaliacao_modelo_snapshot->>'modelo_legado','SIMPLIFICADO')
                     ELSE 'DEPOIS' END
                ELSE COALESCE(
                CASE
                    WHEN n.avaliacao_mode = 'custom'::text AND n.avaliacao_modelo_id IS NOT NULL THEN 'CUSTOM'::text
                    WHEN n.avaliacao_mode = 'inherit_disciplina'::text AND mb.avaliacao_modelo_id IS NOT NULL THEN 'CUSTOM'::text
                    ELSE NULL::text
                END, cfg.modelo_avaliacao, 'SIMPLIFICADO'::text) END AS modelo_avaliacao,
            COALESCE(cmc.peso, comp.peso, n.avaliacao_peso, 1::numeric) AS peso_aplicado,
            CASE WHEN n.avaliacao_modelo_snapshot IS NOT NULL THEN n.avaliacao_modelo_snapshot->'formula'
            ELSE COALESCE(ma_excecao.formula, ma_curso.formula, ma_global.formula, '{"tipo": "aritmetica_simples", "mt_formula": ["MAC", "NPP", "PT"]}'::jsonb) END AS formula_avaliacao
           FROM notas n
             LEFT JOIN configuracoes cfg ON cfg.escola_id = n.escola_id
             LEFT JOIN matriz_base mb ON n.avaliacao_modelo_snapshot IS NULL AND mb.escola_id = n.escola_id AND mb.curso_id = n.curso_id AND mb.classe_id = n.classe_id AND mb.disciplina_id = n.avaliacao_disciplina_id
             LEFT JOIN modelos_avaliacao ma_excecao ON n.avaliacao_modelo_snapshot IS NULL AND ma_excecao.id = n.modelo_excecao_id AND ma_excecao.escola_id = n.escola_id AND ma_excecao.tipo <> 'pap'
             LEFT JOIN modelos_avaliacao ma_curso ON n.avaliacao_modelo_snapshot IS NULL AND ma_curso.escola_id = n.escola_id AND ma_curso.curso_id = n.curso_id AND ma_curso.is_default IS TRUE AND ma_curso.tipo = 'trimestral'
             LEFT JOIN modelos_avaliacao ma_global ON n.avaliacao_modelo_snapshot IS NULL AND ma_global.escola_id = n.escola_id AND ma_global.curso_id IS NULL AND ma_global.tipo = 'trimestral' AND (ma_global.id::text = cfg.modelo_avaliacao OR ma_global.nome = cfg.modelo_avaliacao)
             LEFT JOIN componentes_modelo cmc ON n.avaliacao_modelo_snapshot IS NULL AND cmc.modelo_id =
                CASE
                    WHEN n.avaliacao_mode = 'custom'::text THEN n.avaliacao_modelo_id
                    WHEN n.avaliacao_mode = 'inherit_disciplina'::text THEN mb.avaliacao_modelo_id
                    ELSE NULL::uuid
                END AND cmc.ativo IS TRUE AND cmc.code = upper(COALESCE(n.avaliacao_tipo, n.avaliacao_nome))
             LEFT JOIN componentes_escola comp ON n.avaliacao_modelo_snapshot IS NULL AND comp.escola_id = n.escola_id AND comp.ativo IS TRUE AND comp.code = upper(COALESCE(n.avaliacao_tipo, n.avaliacao_nome))
        )
 SELECT escola_id,
    matricula_id,
    aluno_id,
    turma_id,
    ano_letivo,
    disciplina_id,
    disciplina_nome,
    disciplina_sigla,
    trimestre,
    conta_para_media_med,
    jsonb_object_agg(COALESCE(avaliacao_tipo, avaliacao_nome), nota) FILTER (WHERE COALESCE(avaliacao_tipo, avaliacao_nome) IS NOT NULL) AS notas_por_tipo,
        CASE
            WHEN conta_para_media_med IS FALSE THEN NULL::numeric
            WHEN bool_or(is_isento) THEN NULL::numeric
            WHEN count(nota) FILTER (WHERE nota IS NOT NULL) = 0 THEN NULL::numeric
            WHEN modelo_avaliacao = 'DEPOIS'::text THEN NULL::numeric
            ELSE calcular_media_trimestral(jsonb_object_agg(COALESCE(avaliacao_tipo, avaliacao_nome), nota) FILTER (WHERE COALESCE(avaliacao_tipo, avaliacao_nome) IS NOT NULL), formula_avaliacao)
        END AS nota_final,
        CASE
            WHEN conta_para_media_med IS FALSE THEN 'NAO_CONTA'::text
            WHEN bool_or(is_isento) THEN 'ISENTO'::text
            WHEN modelo_avaliacao = 'DEPOIS'::text THEN 'PENDENTE_CONFIG'::text
            ELSE NULL::text
        END AS status,
    modelo_avaliacao = 'DEPOIS'::text AND conta_para_media_med IS TRUE AS needs_config,
        CASE
            WHEN conta_para_media_med IS FALSE THEN 0::bigint
            WHEN bool_or(is_isento) THEN 0::bigint
            ELSE count(avaliacao_id) FILTER (WHERE avaliacao_id IS NOT NULL)
        END AS total_avaliacoes,
        CASE
            WHEN conta_para_media_med IS FALSE THEN 0::bigint
            WHEN bool_or(is_isento) THEN 0::bigint
            ELSE count(nota) FILTER (WHERE nota IS NOT NULL)
        END AS total_notas,
        CASE
            WHEN conta_para_media_med IS FALSE THEN 0::bigint
            WHEN bool_or(is_isento) THEN 0::bigint
            WHEN count(avaliacao_id) FILTER (WHERE avaliacao_id IS NOT NULL) = 0 THEN 1::bigint
            ELSE GREATEST(count(avaliacao_id) FILTER (WHERE avaliacao_id IS NOT NULL) - count(nota) FILTER (WHERE nota IS NOT NULL), 0::bigint)
        END AS missing_count,
        CASE
            WHEN conta_para_media_med IS FALSE THEN false
            WHEN bool_or(is_isento) THEN false
            WHEN count(nota) FILTER (WHERE nota IS NOT NULL) = 0 THEN true
            ELSE count(nota) FILTER (WHERE nota IS NOT NULL) < count(avaliacao_id) FILTER (WHERE avaliacao_id IS NOT NULL)
        END AS has_missing
   FROM calc
  GROUP BY escola_id, matricula_id, aluno_id, turma_id, ano_letivo, disciplina_id, disciplina_nome, disciplina_sigla, trimestre, modelo_avaliacao, conta_para_media_med, formula_avaliacao
WITH DATA;
CREATE UNIQUE INDEX ux_mv_boletim_por_matricula ON internal.mv_boletim_por_matricula(escola_id,matricula_id,disciplina_id,trimestre);
REVOKE ALL ON internal.mv_boletim_por_matricula FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON internal.mv_boletim_por_matricula TO service_role;
CREATE OR REPLACE VIEW public.vw_boletim_por_matricula WITH (security_invoker=false,security_barrier=true) AS
SELECT escola_id,
    matricula_id,
    aluno_id,
    turma_id,
    ano_letivo,
    disciplina_id,
    disciplina_nome,
    disciplina_sigla,
    trimestre,
    conta_para_media_med,
    notas_por_tipo,
    nota_final,
    status,
    needs_config,
    total_avaliacoes,
    total_notas,
    missing_count,
    has_missing
   FROM internal.mv_boletim_por_matricula b
  WHERE escola_id = (( SELECT current_tenant_escola_id() AS current_tenant_escola_id)) AND (( SELECT internal.klasse_grade_staff(current_tenant_escola_id()) AS klasse_grade_staff) OR (((matricula_id, trimestre) IN ( SELECT t.matricula_id,
            t.trimestre
           FROM internal.klasse_grade_published_terms(current_tenant_escola_id()) t(matricula_id, trimestre))) OR ((turma_id, disciplina_id) IN ( SELECT t.turma_id,
            t.disciplina_id
           FROM internal.klasse_grade_teacher_subjects(current_tenant_escola_id()) t(turma_id, disciplina_id)))) AND (EXISTS ( SELECT 1
           FROM matriculas m
          WHERE m.id = b.matricula_id AND m.escola_id = b.escola_id AND m.turma_id = b.turma_id AND m.aluno_id = b.aluno_id)));
DROP MATERIALIZED VIEW internal.mv_boletim_por_matricula_before_typed_defaults RESTRICT;
COMMIT;
