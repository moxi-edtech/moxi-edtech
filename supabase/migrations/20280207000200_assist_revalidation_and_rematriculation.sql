-- Incremental. Builds on 20280207000100_assist_domain_intelligence and #694 contracts.
-- No historical migration rewrite. No automatic change to historical payments.

DO $guard$
BEGIN
  IF to_regprocedure('public.get_school_domain_intelligence(uuid,integer)') IS NULL
  THEN RAISE EXCEPTION 'ASSIST_REVALIDATION_SOURCE_MISSING: get_school_domain_intelligence required'; END IF;
END $guard$;

-- ---------------------------------------------------------------------------
-- 1. Reconciliação transaccional das pendências de importação financeira
--    Never deletes a prior diagnostic. Only inserts when the batch has no
--    existing report for this import_id, or raises RECONCILIATION_REQUIRED.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reconcile_import_finance_pendencias(
  p_escola_id uuid,
  p_import_id uuid,
  p_expected_imported integer,
  p_pendencias jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $fn$
DECLARE
  prev_count integer;
  inserted integer := 0;
  item jsonb;
BEGIN
  IF p_escola_id IS NULL OR p_import_id IS NULL OR auth.uid() IS NULL
    OR NOT coalesce(public.klasse_auth_session_live(), false)
    OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
    OR NOT coalesce(public.user_has_role_in_school(
         p_escola_id,
         ARRAY['admin','admin_escola','staff_admin','admin_financeiro','financeiro','secretaria','diretor']
       ), false)
  THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  IF p_expected_imported IS NULL OR p_expected_imported < 0 THEN
    RAISE EXCEPTION 'INVALID_EXPECTED_IMPORTED' USING ERRCODE = '22023';
  END IF;

  -- Existing report requires explicit domain reconciliation, never silent replace.
  SELECT count(*) INTO prev_count
  FROM public.import_financeiro_pendencias
  WHERE escola_id = p_escola_id AND import_id = p_import_id;

  IF prev_count > 0 THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'IMPORT_FINANCE_REPORT_RECONCILIATION_REQUIRED',
      'existing_count', prev_count,
      'message', 'Já existe relatório financeiro para este lote. Reconciliação explícita necessária.'
    );
  END IF;

  IF jsonb_typeof(p_pendencias) <> 'array' THEN
    RAISE EXCEPTION 'INVALID_PENDENCIAS_PAYLOAD' USING ERRCODE = '22023';
  END IF;

  FOR item IN SELECT * FROM jsonb_array_elements(p_pendencias)
  LOOP
    INSERT INTO public.import_financeiro_pendencias (
      escola_id, import_id, aluno_id, matricula_id, turma_id,
      motivo, mensagem, detalhes
    ) VALUES (
      p_escola_id,
      p_import_id,
      NULLIF(item->>'aluno_id', '')::uuid,
      NULLIF(item->>'matricula_id', '')::uuid,
      NULLIF(item->>'turma_id', '')::uuid,
      coalesce(item->>'motivo', 'pendencia'),
      coalesce(item->>'mensagem', ''),
      coalesce(item->'detalhes', '{}'::jsonb)
    );
    inserted := inserted + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true,
    'inserted', inserted,
    'existing_count', 0,
    'snapshot_version', now()
  );
END;
$fn$;

REVOKE ALL ON FUNCTION public.reconcile_import_finance_pendencias(uuid, uuid, integer, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reconcile_import_finance_pendencias(uuid, uuid, integer, jsonb) TO authenticated;

-- ---------------------------------------------------------------------------
-- 2. Elegibilidade de rematrícula no ano lectivo de destino
--    Lê apenas o ano de destino + origem académica. Não muta pagamentos.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_rematriculation_eligibility(
  p_escola_id uuid,
  p_aluno_id uuid,
  p_ano_destino integer
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $fn$
DECLARE
  y integer;
  source_row record;
  target_exists boolean;
  fee jsonb;
  result jsonb;
BEGIN
  IF p_escola_id IS NULL OR p_aluno_id IS NULL OR p_ano_destino IS NULL OR auth.uid() IS NULL
    OR NOT coalesce(public.klasse_auth_session_live(), false)
    OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
    OR NOT coalesce(public.user_has_role_in_school(
         p_escola_id,
         ARRAY['admin','admin_escola','staff_admin','admin_financeiro','financeiro','secretaria','diretor']
       ), false)
  THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  IF p_ano_destino < 1900 OR p_ano_destino > 3000 THEN
    RAISE EXCEPTION 'ACADEMIC_YEAR_INVALID' USING ERRCODE = '22023';
  END IF;

  SELECT a.ano INTO y
  FROM public.anos_letivos a
  WHERE a.escola_id = p_escola_id AND a.ano = p_ano_destino
  LIMIT 1;
  IF y IS NULL THEN
    RAISE EXCEPTION 'ACADEMIC_YEAR_NOT_FOUND' USING ERRCODE = '22023';
  END IF;

  -- Source in a previous year (canonical statuses only)
  SELECT m.id, m.ano_letivo, m.status, m.turma_id, m.ativo
  INTO source_row
  FROM public.matriculas m
  WHERE m.escola_id = p_escola_id
    AND m.aluno_id = p_aluno_id
    AND m.ano_letivo < p_ano_destino
    AND lower(m.status) IN ('ativo', 'concluido', 'transferido')
  ORDER BY m.ano_letivo DESC, m.created_at DESC NULLS LAST, m.id DESC
  LIMIT 1;

  -- Already enrolled in target year?
  SELECT EXISTS (
    SELECT 1 FROM public.matriculas m2
    WHERE m2.escola_id = p_escola_id
      AND m2.aluno_id = p_aluno_id
      AND m2.ano_letivo = p_ano_destino
  ) INTO target_exists;

  -- Fee configuration for rematriculation service (catalogue fact only)
  SELECT jsonb_build_object(
    'codigo', s.codigo,
    'valor_base', s.valor_base,
    'ativo', s.ativo
  )
  INTO fee
  FROM public.servicos_escola s
  WHERE s.escola_id = p_escola_id
    AND s.codigo = 'SERV_REMATRICULA'
    AND s.ativo
  ORDER BY s.nome, s.id
  LIMIT 1;

  result := jsonb_build_object(
    'ok', true,
    'escola_id', p_escola_id,
    'aluno_id', p_aluno_id,
    'ano_destino', p_ano_destino,
    'eligible', (source_row.id IS NOT NULL AND NOT target_exists),
    'already_enrolled_in_target', target_exists,
    'source', CASE WHEN source_row.id IS NULL THEN NULL ELSE jsonb_build_object(
      'matricula_id', source_row.id,
      'ano_letivo', source_row.ano_letivo,
      'status', source_row.status,
      'turma_id', source_row.turma_id,
      'ativo', source_row.ativo
    ) END,
    'servico_rematricula', coalesce(fee, 'null'::jsonb),
    'snapshot_version', now()
  );

  RETURN result;
END;
$fn$;

REVOKE ALL ON FUNCTION public.get_rematriculation_eligibility(uuid, uuid, integer)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_rematriculation_eligibility(uuid, uuid, integer) TO authenticated;
