-- Incremental. Optional idempotency key for import finance reconciliation.
-- Never deletes prior diagnostics. Duplicate key within the same import returns replay.

DO $guard$
BEGIN
  IF to_regprocedure('public.reconcile_import_finance_pendencias(uuid,uuid,integer,jsonb)') IS NULL
  THEN RAISE EXCEPTION 'ASSIST_IDEMPOTENCY_SOURCE_MISSING: reconcile_import_finance_pendencias required'; END IF;
END $guard$;

-- Lightweight ledger of idempotent reconcile attempts (tenant-scoped).
CREATE TABLE IF NOT EXISTS klasse_private.import_finance_reconcile_keys (
  escola_id uuid NOT NULL,
  import_id uuid NOT NULL,
  idempotency_key text NOT NULL,
  result jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (escola_id, import_id, idempotency_key)
);

REVOKE ALL ON TABLE klasse_private.import_finance_reconcile_keys FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.reconcile_import_finance_pendencias(
  p_escola_id uuid,
  p_import_id uuid,
  p_expected_imported integer,
  p_pendencias jsonb DEFAULT '[]'::jsonb,
  p_idempotency_key text DEFAULT NULL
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
  replay jsonb;
  result jsonb;
  key text;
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

  key := nullif(trim(p_idempotency_key), '');
  IF key IS NOT NULL THEN
    IF char_length(key) > 128 THEN
      RAISE EXCEPTION 'INVALID_IDEMPOTENCY_KEY' USING ERRCODE = '22023';
    END IF;
    SELECT r.result INTO replay
    FROM klasse_private.import_finance_reconcile_keys r
    WHERE r.escola_id = p_escola_id AND r.import_id = p_import_id AND r.idempotency_key = key;
    IF FOUND THEN
      RETURN coalesce(replay, jsonb_build_object('ok', true, 'code', 'IDEMPOTENCY_REPLAY'));
    END IF;
  END IF;

  SELECT count(*) INTO prev_count
  FROM public.import_financeiro_pendencias
  WHERE escola_id = p_escola_id AND import_id = p_import_id;

  IF prev_count > 0 THEN
    result := jsonb_build_object(
      'ok', false,
      'code', 'IMPORT_FINANCE_REPORT_RECONCILIATION_REQUIRED',
      'existing_count', prev_count,
      'message', 'Já existe relatório financeiro para este lote. Reconciliação explícita necessária.'
    );
    IF key IS NOT NULL THEN
      INSERT INTO klasse_private.import_finance_reconcile_keys (escola_id, import_id, idempotency_key, result)
      VALUES (p_escola_id, p_import_id, key, result)
      ON CONFLICT DO NOTHING;
    END IF;
    RETURN result;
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

  result := jsonb_build_object(
    'ok', true,
    'inserted', inserted,
    'existing_count', 0,
    'snapshot_version', now()
  );

  IF key IS NOT NULL THEN
    INSERT INTO klasse_private.import_finance_reconcile_keys (escola_id, import_id, idempotency_key, result)
    VALUES (p_escola_id, p_import_id, key, result)
    ON CONFLICT DO NOTHING;
    -- If a concurrent writer won the key, return their stored result.
    SELECT r.result INTO replay
    FROM klasse_private.import_finance_reconcile_keys r
    WHERE r.escola_id = p_escola_id AND r.import_id = p_import_id AND r.idempotency_key = key;
    IF FOUND THEN
      RETURN replay;
    END IF;
  END IF;

  RETURN result;
END;
$fn$;

REVOKE ALL ON FUNCTION public.reconcile_import_finance_pendencias(uuid, uuid, integer, jsonb, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reconcile_import_finance_pendencias(uuid, uuid, integer, jsonb, text) TO authenticated;

-- Keep 4-arg signature callable by existing clients (defaults key to null).
CREATE OR REPLACE FUNCTION public.reconcile_import_finance_pendencias(
  p_escola_id uuid,
  p_import_id uuid,
  p_expected_imported integer,
  p_pendencias jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path TO ''
AS $fn$
  SELECT public.reconcile_import_finance_pendencias(
    p_escola_id, p_import_id, p_expected_imported, p_pendencias, NULL::text
  );
$fn$;

REVOKE ALL ON FUNCTION public.reconcile_import_finance_pendencias(uuid, uuid, integer, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reconcile_import_finance_pendencias(uuid, uuid, integer, jsonb) TO authenticated;
