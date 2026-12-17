-- Incremental deployment candidate; do not replay historical migrations.
-- Install only after verifying the live definition and homologating both call paths.
BEGIN;
DO $guard$
BEGIN
  IF md5(pg_get_functiondef('public.klasse_save_academic_preferences_v1(uuid,text,integer,text,jsonb,uuid,boolean,boolean)'::regprocedure)) IS DISTINCT FROM 'fb142fa707d1d377e4021f894d33a1dc' THEN
    RAISE EXCEPTION 'ACADEMIC_PREFERENCES_WRITER_DRIFT';
  END IF;
END;
$guard$;
CREATE OR REPLACE FUNCTION public.klasse_save_academic_preferences_v1(p_escola_id uuid, p_frequencia_modelo text, p_frequencia_min_percent integer, p_modelo_avaliacao text, p_avaliacao_config jsonb, p_modelo_id uuid, p_permitir_inscricao_condicional boolean, p_permitir_progressao_com_recurso boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_operational_only boolean := p_modelo_id IS NULL AND p_modelo_avaliacao IS NULL AND p_avaliacao_config IS NULL;
  v_status jsonb;
  v_formula jsonb;
  v_config public.configuracoes_escola%ROWTYPE;
  v_policy public.configuracoes_pedagogicas%ROWTYPE;
  v_pedagogical boolean;
  v_selected uuid;
  v_model public.modelos_avaliacao%ROWTYPE;
BEGIN
  SELECT EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id
    AND eu.user_id=v_actor AND eu.tenant_type='k12' AND eu.papel='diretor_pedagogico') INTO v_pedagogical;
  IF v_actor IS NULL OR p_escola_id IS NULL
    OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
    OR NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id=v_actor AND p.deleted_at IS NULL)
    OR NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id=v_actor AND (u.banned_until IS NULL OR u.banned_until<=now()))
    OR NOT EXISTS (SELECT 1 FROM auth.sessions s WHERE s.user_id=v_actor
       AND s.id::text=auth.jwt()->>'session_id' AND (s.not_after IS NULL OR s.not_after>now()))
    OR NOT (CASE WHEN v_pedagogical THEN
      klasse_private.has_academic_capability(p_escola_id,'academic.settings.manage')
      ELSE coalesce(public.raa_has_exact_school_role(p_escola_id,ARRAY['admin','staff_admin','admin_escola','secretaria','admin_financeiro']::text[]),false)
      OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id=v_actor AND p.deleted_at IS NULL AND p.role::text IN ('super_admin','global_admin'))
      OR EXISTS (SELECT 1 FROM public.escola_administradores a WHERE a.escola_id=p_escola_id AND a.user_id=v_actor)
    END)
  THEN RAISE EXCEPTION 'ACADEMIC_PREFERENCES_FORBIDDEN' USING ERRCODE='42501'; END IF;
  v_status := public.klasse_password_rotation_status();
  IF coalesce((v_status->>'required')::boolean,true) OR coalesce((v_status->>'session_stale')::boolean,true)
  THEN RAISE EXCEPTION 'PASSWORD_ROTATION_REQUIRED' USING ERRCODE='42501'; END IF;
  IF p_frequencia_modelo IS NULL OR p_frequencia_modelo NOT IN ('POR_AULA','POR_PERIODO')
    OR p_frequencia_min_percent IS NULL OR p_frequencia_min_percent NOT BETWEEN 0 AND 100
    OR (NOT v_operational_only AND (p_modelo_avaliacao IS NULL OR p_modelo_avaliacao NOT IN ('SIMPLIFICADO','ANGOLANO_TRADICIONAL','COMPETENCIAS','DEPOIS')
    OR jsonb_typeof(p_avaliacao_config) IS DISTINCT FROM 'object'
    OR jsonb_typeof(p_avaliacao_config->'componentes') IS DISTINCT FROM 'array'))
  THEN RAISE EXCEPTION 'ACADEMIC_PREFERENCES_INVALID' USING ERRCODE='22023'; END IF;
  IF NOT v_operational_only AND (jsonb_array_length(p_avaliacao_config->'componentes')>100 OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_avaliacao_config->'componentes') c
    WHERE jsonb_typeof(c) IS DISTINCT FROM 'object'
      OR jsonb_typeof(c->'code') IS DISTINCT FROM 'string' OR length(btrim(c->>'code')) NOT BETWEEN 1 AND 80
      OR jsonb_typeof(c->'peso') IS DISTINCT FROM 'number'
      OR jsonb_typeof(c->'ativo') IS DISTINCT FROM 'boolean'
      OR CASE WHEN jsonb_typeof(c->'peso')='number' THEN
           (c->>'peso')::numeric NOT BETWEEN 0 AND 100 OR trunc((c->>'peso')::numeric)<>(c->>'peso')::numeric
         ELSE true END
  ) OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_avaliacao_config->'componentes') c
    GROUP BY c->>'code' HAVING count(*)>1))
  THEN RAISE EXCEPTION 'ACADEMIC_COMPONENTS_INVALID' USING ERRCODE='22023'; END IF;
  -- Same school-row serialization as the existing model-default writer.
  PERFORM 1 FROM public.escolas WHERE id=p_escola_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ACADEMIC_PREFERENCES_FORBIDDEN' USING ERRCODE='42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('academic_preferences:'||p_escola_id::text,0));
  -- These preferences affect the whole school, including poles with no classes.
  -- Revalidate live capability and complete scope after the canonical writer lock.
  IF public.klasse_auth_session_live() IS DISTINCT FROM true THEN RAISE EXCEPTION 'ACADEMIC_PREFERENCES_FORBIDDEN' USING ERRCODE='42501'; END IF;
  IF v_pedagogical AND (
    klasse_private.has_academic_capability(p_escola_id,'academic.settings.manage') IS DISTINCT FROM true
    OR (cc_security.is_enforced(p_escola_id) IS DISTINCT FROM false AND (
      NOT EXISTS(SELECT 1 FROM public.escola_polos p WHERE p.escola_id=p_escola_id AND p.ativo)
      OR EXISTS(SELECT 1 FROM public.escola_polos p WHERE p.escola_id=p_escola_id AND p.ativo
        AND NOT EXISTS(SELECT 1 FROM public.escola_user_polos u
          WHERE u.escola_id=p_escola_id AND u.polo_id=p.id AND u.user_id=v_actor))
      OR EXISTS(SELECT 1 FROM public.turmas t JOIN public.anos_letivos y
        ON y.escola_id=t.escola_id AND y.id=t.session_id AND y.ativo AND y.arquivado_em IS NULL
        WHERE t.escola_id=p_escola_id AND NOT coalesce(cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo),false))
    ))
  ) THEN RAISE EXCEPTION 'ACADEMIC_PREFERENCES_FORBIDDEN' USING ERRCODE='42501'; END IF;
  IF p_modelo_id IS NOT NULL THEN
    SELECT * INTO v_model FROM public.modelos_avaliacao WHERE id=p_modelo_id AND escola_id=p_escola_id AND tipo='trimestral' AND curso_id IS NULL FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'ACADEMIC_MODEL_NOT_FOUND' USING ERRCODE='22023'; END IF;
    IF EXISTS(SELECT 1 FROM public.modelos_avaliacao WHERE escola_id=p_escola_id AND curso_id IS NULL AND tipo='trimestral' AND nome=p_modelo_avaliacao AND id<>p_modelo_id) THEN RAISE EXCEPTION 'ACADEMIC_MODEL_LEGACY_REFERENCE_CONFLICT' USING ERRCODE='22023'; END IF;
    IF coalesce((SELECT sum((c->>'peso')::numeric) FROM jsonb_array_elements(p_avaliacao_config->'componentes') c WHERE (c->>'ativo')::boolean),0)<>100
       OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_avaliacao_config->'componentes') c WHERE (c->>'ativo')::boolean AND (c->>'peso')::numeric<=0)
    THEN RAISE EXCEPTION 'ACADEMIC_COMPONENT_WEIGHTS_INVALID' USING ERRCODE='22023'; END IF;
    IF (CASE WHEN jsonb_typeof(v_model.componentes)='array' THEN jsonb_build_object('componentes',v_model.componentes) ELSE v_model.componentes END)->'componentes' IS DISTINCT FROM p_avaliacao_config->'componentes' THEN
      IF coalesce(v_model.formula ? 'raa_106_26_periods',false) OR coalesce(v_model.regras ? 'raa_profile',false) THEN RAISE EXCEPTION 'ACADEMIC_REGULATED_MODEL_IMMUTABLE' USING ERRCODE='22023'; END IF;
    SELECT jsonb_build_object('tipo','ponderada','mt_formula',jsonb_agg(c->>'code' ORDER BY ord),
      'pesos',jsonb_object_agg(c->>'code',(c->>'peso')::integer))
    INTO v_formula FROM jsonb_array_elements(p_avaliacao_config->'componentes') WITH ORDINALITY AS t(c,ord)
    WHERE (c->>'ativo')::boolean;
    IF v_formula->'mt_formula'='null'::jsonb THEN
      RAISE EXCEPTION 'ACADEMIC_COMPONENTS_REQUIRED' USING ERRCODE='22023';
    END IF;
    UPDATE public.modelos_avaliacao SET componentes=p_avaliacao_config,formula=v_formula,updated_at=now()
     WHERE id=p_modelo_id AND escola_id=p_escola_id AND tipo='trimestral' AND curso_id IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'ACADEMIC_MODEL_NOT_FOUND' USING ERRCODE='22023'; END IF;
    END IF;
    UPDATE public.modelos_avaliacao SET is_default=false,updated_at=now(),updated_by=v_actor
     WHERE escola_id=p_escola_id AND curso_id IS NULL AND tipo='trimestral' AND is_default AND id<>p_modelo_id;
    UPDATE public.modelos_avaliacao SET is_default=true,updated_at=now(),updated_by=v_actor
     WHERE id=p_modelo_id AND escola_id=p_escola_id AND is_default IS DISTINCT FROM true;
    v_selected:=p_modelo_id;
  ELSE
    SELECT id INTO v_selected FROM public.modelos_avaliacao WHERE escola_id=p_escola_id AND curso_id IS NULL AND tipo='trimestral' AND is_default;
  END IF;
  IF v_operational_only THEN
    INSERT INTO public.configuracoes_escola(escola_id,estrutura,tipo_presenca,periodo_tipo,autogerar_periodos,
      frequencia_modelo,frequencia_min_percent,updated_at,updated_by)
    VALUES(p_escola_id,'classes',CASE WHEN p_frequencia_modelo='POR_AULA' THEN 'secao' ELSE 'curso' END,
      'trimestre',false,p_frequencia_modelo,p_frequencia_min_percent,now(),v_actor)
    ON CONFLICT(escola_id) DO UPDATE SET
      frequencia_modelo=EXCLUDED.frequencia_modelo,frequencia_min_percent=EXCLUDED.frequencia_min_percent,
      updated_at=EXCLUDED.updated_at,updated_by=EXCLUDED.updated_by RETURNING * INTO v_config;
  ELSE
  INSERT INTO public.configuracoes_escola(escola_id,estrutura,tipo_presenca,periodo_tipo,autogerar_periodos,
    frequencia_modelo,frequencia_min_percent,modelo_avaliacao,avaliacao_config,updated_at,updated_by)
  VALUES(p_escola_id,'classes',CASE WHEN p_frequencia_modelo='POR_AULA' THEN 'secao' ELSE 'curso' END,
    'trimestre',false,p_frequencia_modelo,p_frequencia_min_percent,p_modelo_avaliacao,p_avaliacao_config,now(),v_actor)
  ON CONFLICT(escola_id) DO UPDATE SET
    frequencia_modelo=EXCLUDED.frequencia_modelo,frequencia_min_percent=EXCLUDED.frequencia_min_percent,
    modelo_avaliacao=EXCLUDED.modelo_avaliacao,avaliacao_config=EXCLUDED.avaliacao_config,
    updated_at=EXCLUDED.updated_at,updated_by=EXCLUDED.updated_by RETURNING * INTO v_config;
  END IF;
  INSERT INTO public.configuracoes_pedagogicas(escola_id,permitir_inscricao_condicional,
    permitir_progressao_com_recurso,updated_at,updated_by)
  VALUES(p_escola_id,coalesce(p_permitir_inscricao_condicional,false),coalesce(p_permitir_progressao_com_recurso,true),now(),v_actor)
  ON CONFLICT(escola_id) DO UPDATE SET
    permitir_inscricao_condicional=coalesce(p_permitir_inscricao_condicional,configuracoes_pedagogicas.permitir_inscricao_condicional),
    permitir_progressao_com_recurso=coalesce(p_permitir_progressao_com_recurso,configuracoes_pedagogicas.permitir_progressao_com_recurso),
    updated_at=now(),updated_by=v_actor RETURNING * INTO v_policy;
  RETURN jsonb_build_object('ok',true,'frequencia_modelo',v_config.frequencia_modelo,
    'frequencia_min_percent',v_config.frequencia_min_percent,'modelo_avaliacao',v_config.modelo_avaliacao,
    'modelo_avaliacao_id',v_selected,'avaliacao_config',v_config.avaliacao_config,'has_config',true,'policy_configured',true,
    'permitir_inscricao_condicional',v_policy.permitir_inscricao_condicional,
    'permitir_progressao_com_recurso',v_policy.permitir_progressao_com_recurso);
END;
$function$;
COMMIT;
