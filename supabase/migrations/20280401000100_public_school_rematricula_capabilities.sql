BEGIN;

-- ---------------------------------------------------------------------------
-- Public-school rematriculation capability alignment.
--
-- RAA remains the academic authority. Financial debt/payment is only an
-- additional gate when the school operating profile enables that capability.
-- ---------------------------------------------------------------------------

-- Origin-debt trigger: main owns the function body (REM-GR-001/002: only
-- overdue debt blocks). Patch the CURRENT definition instead of replacing it,
-- so main's logic is preserved. Idempotent; fails closed if the anchor moves.
DO $patch_origin_debt$
DECLARE
  v_definition text;
  v_anchor text := E'     AND OLD.status IS DISTINCT FROM ''granted'' THEN';
  v_gate text := E'     AND OLD.status IS DISTINCT FROM ''granted''\n     AND public.school_finance_allows_operation(NEW.escola_id, ''financial_suspension'') THEN';
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO v_definition
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'prevent_rematricula_grant_with_origin_debt';

  IF v_definition IS NULL THEN
    RAISE NOTICE 'skip: prevent_rematricula_grant_with_origin_debt ausente (nada a proteger neste banco)'; RETURN;
  END IF;

  IF position(v_gate IN v_definition) > 0 THEN
    RETURN; -- already patched
  END IF;

  IF (length(v_definition) - length(replace(v_definition, v_anchor, ''))) / length(v_anchor) <> 1 THEN
    RAISE EXCEPTION 'DATA: guard de origem de prevent_rematricula_grant_with_origin_debt não é único';
  END IF;

  EXECUTE replace(v_definition, v_anchor, v_gate);
END;
$patch_origin_debt$;

-- rematricula_em_massa: preserve the current implementation and only change
-- the financial-suspension predicate. Fail the migration if the expected
-- contract cannot be found, rather than silently leaving a bypass.
DO $patch_bulk$
DECLARE
  v_definition text;
  v_updated text;
BEGIN
  SELECT pg_get_functiondef(p.oid)
    INTO v_definition
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = 'rematricula_em_massa'
    AND pg_get_function_identity_arguments(p.oid) =
      'p_escola_id uuid, p_origem_turma_id uuid, p_destino_turma_id uuid';

  IF v_definition IS NULL THEN
    RAISE NOTICE 'skip: rematricula_em_massa ausente (nada a proteger neste banco)'; RETURN;
  END IF;

  -- Idempotent: already patched => nothing to do.
  IF position('financial_suspension'') AND v_balance > 0' IN v_definition) > 0 THEN
    RETURN;
  END IF;

  -- Scoped patch: the guard marker must occur EXACTLY once. replace() would
  -- silently rewrite every occurrence, including unrelated balance checks.
  IF (length(v_definition) - length(replace(v_definition, 'IF v_balance > 0 THEN', ''))) / length('IF v_balance > 0 THEN') <> 1 THEN
    RAISE EXCEPTION 'DATA: guard de dívida de rematricula_em_massa não é único (esperado 1 ocorrência)';
  END IF;

  v_updated := replace(
    v_definition,
    'IF v_balance > 0 THEN',
    'IF public.school_finance_allows_operation(p_escola_id, ''financial_suspension'') AND v_balance > 0 THEN'
  );

  EXECUTE v_updated;
END;
$patch_bulk$;

-- aluno_iniciar_rematricula:
-- For non-transactional schools the portal creates the academic renewal
-- candidatura and stops before service pricing/payment intent creation.
DO $patch_portal$
DECLARE
  v_definition text;
  v_updated text;
  v_service_marker text := '  SELECT * INTO v_servico_rematricula';
BEGIN
  SELECT pg_get_functiondef(p.oid)
    INTO v_definition
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = 'aluno_iniciar_rematricula'
    AND pg_get_function_identity_arguments(p.oid) =
      'p_matricula_id uuid, p_servicos_ids uuid[]';

  IF v_definition IS NULL THEN
    RAISE NOTICE 'skip: aluno_iniciar_rematricula ausente (nada a proteger neste banco)'; RETURN;
  END IF;

  v_updated := replace(
    v_definition,
    '  IF EXISTS (' || E'\n' ||
    '    SELECT 1' || E'\n' ||
    '    FROM public.mensalidades men' || E'\n' ||
    '    WHERE men.escola_id = v_escola_id',
    '  IF public.school_finance_allows_operation(v_escola_id, ''financial_suspension'') AND EXISTS (' || E'\n' ||
    '    SELECT 1' || E'\n' ||
    '    FROM public.mensalidades men' || E'\n' ||
    '    WHERE men.escola_id = v_escola_id'
  );

  IF v_updated = v_definition THEN
    RAISE EXCEPTION 'DATA: guard de dívida do portal de rematrícula não encontrado';
  END IF;

  IF position(v_service_marker IN v_updated) = 0 THEN
    RAISE EXCEPTION 'DATA: marker de monetização do portal de rematrícula não encontrado';
  END IF;

  v_updated := replace(
    v_updated,
    v_service_marker,
    '  IF NOT public.school_finance_allows_operation(v_escola_id, ''student_payment'') THEN' || E'\n' ||
    '    SELECT c.id INTO v_candidatura_id' || E'\n' ||
    '    FROM public.candidaturas c' || E'\n' ||
    '    WHERE c.escola_id = v_escola_id' || E'\n' ||
    '      AND c.aluno_id = v_mat.aluno_id' || E'\n' ||
    '      AND c.ano_letivo = v_ano_destino' || E'\n' ||
    '      AND c.source = ''PORTAL_ALUNO_REMATRICULA''' || E'\n' ||
    '      AND c.status <> ''rejeitada''' || E'\n' ||
    '    ORDER BY c.created_at DESC' || E'\n' ||
    '    LIMIT 1;' || E'\n\n' ||
    '    IF v_candidatura_id IS NULL THEN' || E'\n' ||
    '      INSERT INTO public.candidaturas (' || E'\n' ||
    '        escola_id, aluno_id, curso_id, ano_letivo, status, nome_candidato, source, dados_candidato' || E'\n' ||
    '      ) VALUES (' || E'\n' ||
    '        v_escola_id, v_mat.aluno_id, v_curso_destino_id, v_ano_destino, ''submetida'', v_aluno.nome,' || E'\n' ||
    '        ''PORTAL_ALUNO_REMATRICULA'',' || E'\n' ||
    '        jsonb_build_object(' || E'\n' ||
    '          ''nome_completo'', v_aluno.nome,' || E'\n' ||
    '          ''bi_numero'', v_aluno.bi_numero,' || E'\n' ||
    '          ''telefone'', v_aluno.telefone,' || E'\n' ||
    '          ''responsavel_nome'', v_aluno.responsavel_nome,' || E'\n' ||
    '          ''responsavel_contato'', v_aluno.responsavel_contato,' || E'\n' ||
    '          ''tipo'', ''rematricula'',' || E'\n' ||
    '          ''matricula_origem_id'', v_mat.id,' || E'\n' ||
    '          ''curso_destino_id'', v_curso_destino_id,' || E'\n' ||
    '          ''classe_destino_id'', v_classe_destino_id,' || E'\n' ||
    '          ''classe_destino_numero'', v_classe_destino_numero,' || E'\n' ||
    '          ''raa_decision'', v_raa->>''decision'',' || E'\n' ||
    '          ''raa_destino'', v_raa->>''destino'',' || E'\n' ||
    '          ''raa_disciplina_ids_pendentes'', coalesce(v_raa->''disciplina_ids_pendentes'', ''[]''::jsonb),' || E'\n' ||
    '          ''payment_required'', false' || E'\n' ||
    '        )' || E'\n' ||
    '      ) RETURNING id INTO v_candidatura_id;' || E'\n' ||
    '    END IF;' || E'\n\n' ||
    '    RETURN jsonb_build_object(' || E'\n' ||
    '      ''ok'', true,' || E'\n' ||
    '      ''candidatura_id'', v_candidatura_id,' || E'\n' ||
    '      ''pedido_id'', NULL,' || E'\n' ||
    '      ''pagamento_intent_id'', NULL,' || E'\n' ||
    '      ''next_ano'', v_ano_destino,' || E'\n' ||
    '      ''status'', ''submitted'',' || E'\n' ||
    '      ''payment_required'', false,' || E'\n' ||
    '      ''curso_destino_id'', v_curso_destino_id,' || E'\n' ||
    '      ''classe_destino_id'', v_classe_destino_id,' || E'\n' ||
    '      ''classe_destino_numero'', v_classe_destino_numero,' || E'\n' ||
    '      ''raa_decision'', v_raa->>''decision'',' || E'\n' ||
    '      ''raa_destino'', v_raa->>''destino'',' || E'\n' ||
    '      ''raa_disciplina_ids_pendentes'', coalesce(v_raa->''disciplina_ids_pendentes'', ''[]''::jsonb),' || E'\n' ||
    '      ''valor_total'', 0' || E'\n' ||
    '    );' || E'\n' ||
    '  END IF;' || E'\n\n' ||
    v_service_marker
  );

  EXECUTE v_updated;
END;
$patch_portal$;

COMMIT;
