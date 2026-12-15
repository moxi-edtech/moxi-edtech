-- DRAFT: shared period contract and grade boundary. Do not install independently.
-- Based on exact production catalog digests on 2026-12-14. Existing ACLs/owners
-- must remain unchanged. Historical and professional offers without the marker
-- retain their current contract. No public RPC or new SECURITY DEFINER is added.
BEGIN;
CREATE FUNCTION internal.raa_general_period_components_v1(p_snapshot jsonb,p_period integer)
RETURNS text[] LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE v_rules jsonb; v_component jsonb; v_codes text[]:=ARRAY[]::text[]; v_code text;
BEGIN
  v_rules:=p_snapshot->'formula'->'raa_106_26_periods';
  IF v_rules IS NULL THEN RETURN NULL; END IF;
  IF p_snapshot->>'tipo' IS DISTINCT FROM 'trimestral'
     OR p_snapshot->>'estado' IS DISTINCT FROM 'resolvido'
     OR p_period IS NULL OR p_period NOT BETWEEN 1 AND 3
     OR jsonb_typeof(v_rules->p_period::text) IS DISTINCT FROM 'array'
  THEN RAISE EXCEPTION 'RAA_PERIOD_CONTRACT_INVALID' USING ERRCODE='23514'; END IF;
  FOR v_component IN SELECT value FROM jsonb_array_elements(v_rules->p_period::text) LOOP
    v_code:=v_component->>'code';
    IF v_code IS NULL OR v_code NOT IN ('MAC','NPT') OR v_code=ANY(v_codes)
      OR v_component->>'ativo'='false'
      OR jsonb_typeof(v_component->'peso') IS DISTINCT FROM 'number'
      OR (v_component->>'peso')::numeric<=0
    THEN RAISE EXCEPTION 'RAA_PERIOD_CONTRACT_INVALID' USING ERRCODE='23514'; END IF;
    v_codes:=array_append(v_codes,v_code);
  END LOOP;
  IF NOT ('MAC'=ANY(v_codes)) OR (p_period<>3 AND NOT ('NPT'=ANY(v_codes)))
    OR (p_period=3 AND p_snapshot->'regras'->>'raa_profile'='transition' AND NOT ('NPT'=ANY(v_codes)))
    OR (p_period=3 AND p_snapshot->'regras'->>'raa_profile'='exam_class' AND 'NPT'=ANY(v_codes))
    OR coalesce(p_snapshot->'regras'->>'raa_profile','') NOT IN ('transition','exam_class')
  THEN RAISE EXCEPTION 'RAA_PERIOD_CONTRACT_INVALID' USING ERRCODE='23514'; END IF;
  RETURN v_codes;
END $$;
REVOKE ALL ON FUNCTION internal.raa_general_period_components_v1(jsonb,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION internal.raa_general_period_components_v1(jsonb,integer) TO klasse_curriculum_writer;

-- Exact baseline check. Patch original functions instead of introducing an
-- alternate grade writer or weakening a tenant/role/calendar guard.
DO $patch$
DECLARE d text; old_fragment text; new_fragment text;
BEGIN
  SELECT pg_get_functiondef('public.guard_grade_period_source_and_window()'::regprocedure) INTO d;
  IF md5(d) IS DISTINCT FROM 'aef2b725e5efe7a001f3eefd035e139b' THEN
    RAISE EXCEPTION 'RAA_GRADE_WRITER_BASELINE_CHANGED';
  END IF;
  old_fragment:='  IF public.curtume_2025_pode_espelhar_nota(NEW.escola_id,NEW.matricula_id,NEW.avaliacao_id,NEW.valor,NEW.metadata) THEN';
  new_fragment:=$s$  -- Enforce the frozen component contract even for old instrument IDs.
  IF EXISTS (
    SELECT 1 FROM public.avaliacoes a JOIN public.turma_disciplinas td
      ON td.id=a.turma_disciplina_id AND td.escola_id=a.escola_id
    WHERE a.id=NEW.avaliacao_id AND a.escola_id=NEW.escola_id
      AND td.avaliacao_modelo_snapshot->'formula' ? 'raa_106_26_periods'
      AND (CASE WHEN upper(trim(a.tipo))='PT' THEN 'NPT' ELSE upper(trim(a.tipo)) END
        =ANY(internal.raa_general_period_components_v1(td.avaliacao_modelo_snapshot,a.trimestre))) IS DISTINCT FROM TRUE
  ) THEN RAISE EXCEPTION 'RAA_COMPONENT_NOT_ALLOWED_IN_PERIOD' USING ERRCODE='23514'; END IF;
  IF public.curtume_2025_pode_espelhar_nota(NEW.escola_id,NEW.matricula_id,NEW.avaliacao_id,NEW.valor,NEW.metadata) THEN$s$;
  IF strpos(d,old_fragment)=0 THEN RAISE EXCEPTION 'RAA_WRITER_PATCH_MISSING'; END IF;
  EXECUTE replace(d,old_fragment,new_fragment);

  SELECT pg_get_functiondef('public.concluir_pauta_trimestral(uuid,uuid,uuid)'::regprocedure) INTO d;
  IF md5(d) IS DISTINCT FROM '9c13ae9b58872134a219888a7d9a41d2' THEN
    RAISE EXCEPTION 'RAA_COMPLETION_BASELINE_CHANGED';
  END IF;
  old_fragment:='  IF coalesce(array_length(v_required,1),0) = 0 THEN';
  new_fragment:=$s$  -- Explicit offering period takes precedence over mutable school defaults.
  SELECT coalesce(internal.raa_general_period_components_v1(td.avaliacao_modelo_snapshot,v_trimestre),v_required)
    INTO v_required FROM public.turma_disciplinas td
    WHERE td.id=p_turma_disciplina_id AND td.escola_id=p_escola_id;
  IF coalesce(array_length(v_required,1),0) = 0 THEN$s$;
  IF strpos(d,old_fragment)=0 THEN RAISE EXCEPTION 'RAA_COMPLETION_PATCH_MISSING'; END IF;
  EXECUTE replace(d,old_fragment,new_fragment);
END $patch$;

-- The existing generator candidate must be installed/reconciled first. Its
-- original ACL and ownership are preserved. Do not generate retired types.
-- Hosted postgres is not a superuser. Preserve the dedicated owner and ACL.
DO $owner_fence$ BEGIN
 IF NOT pg_has_role(current_user,'klasse_curriculum_writer','SET')
 OR has_schema_privilege('klasse_curriculum_writer','public','CREATE')
 THEN RAISE EXCEPTION 'RAA_GENERATOR_OWNER_BASELINE_CHANGED'; END IF;
END $owner_fence$;
GRANT CREATE ON SCHEMA public TO klasse_curriculum_writer;
SET LOCAL ROLE klasse_curriculum_writer;
DO $generator$
DECLARE d text; old_fragment text; new_fragment text;
BEGIN
  SELECT pg_get_functiondef('public.curriculo_create_avaliacoes_for_turmas(uuid,uuid,uuid,uuid)'::regprocedure) INTO d;
  old_fragment:='CROSS JOIN LATERAL internal.raa_quarterly_instrument_codes_v1(base.avaliacao_modelo_snapshot) AS k(tipo)';
  new_fragment:=$s$CROSS JOIN LATERAL (
    SELECT unnest(internal.raa_general_period_components_v1(base.avaliacao_modelo_snapshot,base.trimestre)) AS tipo
    WHERE base.avaliacao_modelo_snapshot->'formula' ? 'raa_106_26_periods'
    UNION ALL
    SELECT x.tipo FROM internal.raa_quarterly_instrument_codes_v1(base.avaliacao_modelo_snapshot) AS x(tipo)
    WHERE NOT coalesce(base.avaliacao_modelo_snapshot->'formula' ? 'raa_106_26_periods',false)
  ) k$s$;
  IF strpos(d,old_fragment)=0 THEN RAISE EXCEPTION 'RAA_GENERATOR_PREDECESSOR_REQUIRED'; END IF;
  EXECUTE replace(d,old_fragment,new_fragment);
END $generator$;
RESET ROLE;
REVOKE CREATE ON SCHEMA public FROM klasse_curriculum_writer;
DO $owner_restore$ BEGIN
 IF has_schema_privilege('klasse_curriculum_writer','public','CREATE')
 THEN RAISE EXCEPTION 'RAA_GENERATOR_SCHEMA_ACL_CHANGED'; END IF;
END $owner_restore$;
COMMIT;
