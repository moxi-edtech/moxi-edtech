-- DRAFT CANDIDATE ONLY. No historical migration replay, no data rewriting.
-- Requires the current pedagogical curriculum writer contract. Do not promote
-- before full RAA model reconciliation, legal annex verification and PG17 JWT tests.
BEGIN;
CREATE FUNCTION internal.raa_quarterly_instrument_codes_v1(p_snapshot jsonb)
RETURNS SETOF text LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog AS $$
DECLARE v_raw jsonb; v_item jsonb; v_code text; v_codes text[] := ARRAY[]::text[];
BEGIN
  -- Compatibility for pre-existing unresolved/legacy snapshots only. A separate
  -- authorised reconciliation must establish their legal model first.
  IF p_snapshot IS NULL OR p_snapshot->>'estado'='configuracao_legada' THEN
    RETURN QUERY SELECT unnest(ARRAY['MAC','NPP','NPT']::text[]);
    RETURN;
  END IF;
  IF p_snapshot->>'tipo' IS DISTINCT FROM 'trimestral'
     OR p_snapshot->>'estado' IS DISTINCT FROM 'resolvido'
     OR p_snapshot->>'version' IS DISTINCT FROM '1' THEN
    RAISE EXCEPTION 'RAA_QUARTERLY_MODEL_UNRESOLVED' USING ERRCODE='23514';
  END IF;
  -- Same precedence as avaliacao-utils.ts; empty formula lists fall back.
  v_raw := p_snapshot->'formula'->'componentes';
  IF jsonb_typeof(v_raw) IS DISTINCT FROM 'array' THEN
    v_raw := p_snapshot->'formula'->'components';
  END IF;
  IF jsonb_typeof(v_raw) IS DISTINCT FROM 'array' OR v_raw='[]'::jsonb THEN
    v_raw := p_snapshot->'componentes';
    IF jsonb_typeof(v_raw)='object' THEN v_raw := v_raw->'componentes'; END IF;
  END IF;
  IF jsonb_typeof(v_raw) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'RAA_QUARTERLY_COMPONENTS_INVALID' USING ERRCODE='23514';
  END IF;
  FOR v_item IN SELECT value FROM jsonb_array_elements(v_raw) LOOP
    IF v_item->'ativo'='false'::jsonb THEN CONTINUE; END IF;
    v_code := upper(btrim(v_item->>'code'));
    IF v_code='PT' THEN v_code:='NPT'; END IF;
    IF v_code IS NULL OR v_code NOT IN ('MAC','NPP','NPT') THEN
      RAISE EXCEPTION 'RAA_QUARTERLY_COMPONENTS_INVALID' USING ERRCODE='23514';
    END IF;
    IF NOT v_code=ANY(v_codes) THEN v_codes:=array_append(v_codes,v_code); END IF;
  END LOOP;
  IF cardinality(v_codes)=0 THEN
    RAISE EXCEPTION 'RAA_QUARTERLY_COMPONENTS_INVALID' USING ERRCODE='23514';
  END IF;
  RETURN QUERY SELECT unnest(v_codes);
END $$;
REVOKE ALL ON FUNCTION internal.raa_quarterly_instrument_codes_v1(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION internal.raa_quarterly_instrument_codes_v1(jsonb) TO klasse_curriculum_writer;

-- Refuse installation if the dedicated owner or authorization boundary changed.
DO $guard$
BEGIN
 IF NOT EXISTS (
   SELECT 1 FROM pg_proc p JOIN pg_roles r ON r.oid=p.proowner
   WHERE p.oid=to_regprocedure('public.curriculo_create_avaliacoes_for_turmas(uuid,uuid,uuid,uuid)')
     AND r.rolname='klasse_curriculum_writer' AND p.prosecdef
     AND p.proconfig=ARRAY['search_path=pg_catalog']
     AND p.prosrc LIKE '%CROSS JOIN tipos k%'
     AND p.prosrc LIKE '%cc_security.allowed_turma%'
     AND p.prosrc LIKE '%curriculo_self_service_allowed_v1%'
 ) THEN RAISE EXCEPTION 'RAA_GENERATOR_BASELINE_CHANGED'; END IF;
END $guard$;
-- Hosted postgres is not a superuser. Preserve the dedicated owner and ACL.
DO $owner_fence$ BEGIN
 IF NOT pg_has_role(current_user,'klasse_curriculum_writer','SET')
 OR has_schema_privilege('klasse_curriculum_writer','public','CREATE')
 THEN RAISE EXCEPTION 'RAA_GENERATOR_OWNER_BASELINE_CHANGED'; END IF;
END $owner_fence$;
GRANT CREATE ON SCHEMA public TO klasse_curriculum_writer;
SET LOCAL ROLE klasse_curriculum_writer;
CREATE OR REPLACE FUNCTION public.curriculo_create_avaliacoes_for_turmas(p_escola_id uuid, p_curso_id uuid, p_ano_letivo_id uuid, p_classe_id uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE v_school uuid:=public.current_tenant_escola_id(); v_rows integer; v_dp boolean;
BEGIN
  v_dp:=klasse_private.pedagogical_domain_restricted(v_school);
  IF v_school IS NULL OR p_escola_id IS DISTINCT FROM v_school
    OR (CASE WHEN v_dp THEN NOT coalesce(
      (public.klasse_institutional_membership_authority(v_school)->'capabilities') ? 'classes.create',false)
      AND NOT coalesce(public.curriculo_self_service_allowed_v1(v_school),false)
    ELSE NOT coalesce(public.curriculo_self_service_allowed_v1(v_school),false) END)
  THEN RAISE EXCEPTION 'ACADEMIC_CONTEXT_FORBIDDEN' USING ERRCODE='42501'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=p_ano_letivo_id AND y.escola_id=v_school AND y.ativo)
  THEN RAISE EXCEPTION 'ASSESSMENT_ACADEMIC_CONTEXT_INVALID' USING ERRCODE='23514'; END IF;
  IF EXISTS(
    SELECT 1 FROM public.turma_disciplinas td
    JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
    JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.ativo
    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.status='published'
      AND cc.ano_letivo_id=p_ano_letivo_id
    WHERE t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND t.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
      AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
      AND (NOT v_dp OR cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo))
    GROUP BY td.turma_id,cm.disciplina_id HAVING count(*)>1
  ) THEN RAISE EXCEPTION 'ASSESSMENT_OFFERING_AMBIGUOUS' USING ERRCODE='23514'; END IF;
  WITH base AS (
    SELECT td.id AS turma_disciplina_id,td.avaliacao_modelo_snapshot,y.ano,unnest(coalesce(td.periodos_ativos,ARRAY[1,2,3])) AS trimestre
    FROM public.turma_disciplinas td
    JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id AND t.session_id=t.ano_letivo_id
    JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo
    JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
      AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.ativo
    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id AND cc.curso_id=t.curso_id
      AND (cc.classe_id IS NULL OR cc.classe_id=t.classe_id) AND cc.ano_letivo_id=y.id AND cc.status='published'
    WHERE t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND td.escola_id=v_school AND t.curso_id=p_curso_id AND y.id=p_ano_letivo_id
      AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
      AND (NOT v_dp OR cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo))
      AND CASE WHEN td.avaliacao_modelo_snapshot IS NOT NULL THEN td.avaliacao_modelo_snapshot->>'tipo'='trimestral'
        ELSE internal.raa_offering_assessment_type_v1(v_school,cm.id)='trimestral' END
  ), periodos AS (
    SELECT id,numero FROM public.periodos_letivos WHERE escola_id=v_school AND ano_letivo_id=p_ano_letivo_id AND tipo='TRIMESTRE'
  )
  INSERT INTO public.avaliacoes(escola_id,turma_disciplina_id,periodo_letivo_id,ano_letivo,trimestre,nome,tipo,peso,nota_max)
  SELECT v_school,base.turma_disciplina_id,p.id,base.ano,base.trimestre,k.tipo,k.tipo,1,20
  FROM base JOIN periodos p ON p.numero=base.trimestre CROSS JOIN LATERAL internal.raa_quarterly_instrument_codes_v1(base.avaliacao_modelo_snapshot) AS k(tipo)
  ON CONFLICT(escola_id,turma_disciplina_id,ano_letivo,trimestre,tipo) DO NOTHING;
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  RETURN v_rows;
END $function$;
RESET ROLE;
REVOKE CREATE ON SCHEMA public FROM klasse_curriculum_writer;
DO $owner_restore$ BEGIN
 IF has_schema_privilege('klasse_curriculum_writer','public','CREATE')
 THEN RAISE EXCEPTION 'RAA_GENERATOR_SCHEMA_ACL_CHANGED'; END IF;
END $owner_restore$;
-- CREATE OR REPLACE retains existing owner and ACL; verify after replacement.
DO $guard$
BEGIN
 IF NOT EXISTS (
   SELECT 1 FROM pg_proc p JOIN pg_roles r ON r.oid=p.proowner
   WHERE p.oid=to_regprocedure('public.curriculo_create_avaliacoes_for_turmas(uuid,uuid,uuid,uuid)')
     AND r.rolname='klasse_curriculum_writer' AND p.prosecdef
     AND p.proconfig=ARRAY['search_path=pg_catalog']
 ) OR has_function_privilege('anon','public.curriculo_create_avaliacoes_for_turmas(uuid,uuid,uuid,uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'RAA_GENERATOR_AUTHORITY_CHANGED'; END IF;
END $guard$;
COMMIT;
