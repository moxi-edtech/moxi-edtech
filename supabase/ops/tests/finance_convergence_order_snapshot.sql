-- Installed homologation catalog snapshot, not a migration.
CREATE OR REPLACE FUNCTION public.financeiro_validar_ordem_pagamento_mensalidade(p_escola_id uuid, p_aluno_id uuid, p_mensalidade_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_target public.mensalidades%ROWTYPE;
  v_blocking public.mensalidades%ROWTYPE;
  v_target_ref text;
  v_blocking_ref text;
BEGIN
  IF p_mensalidade_id IS NULL THEN
    RETURN jsonb_build_object('ok', true);
  END IF;

  SELECT *
    INTO v_target
  FROM public.mensalidades
  WHERE id = p_mensalidade_id
    AND escola_id = p_escola_id
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error_code', 'mensalidade_not_found',
      'message', 'Mensalidade não encontrada.'
    );
  END IF;

  IF v_target.aluno_id IS DISTINCT FROM p_aluno_id THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error_code', 'mensalidade_aluno_mismatch',
      'message', 'A mensalidade informada não pertence ao aluno selecionado.'
    );
  END IF;

  SELECT *
    INTO v_blocking
  FROM public.mensalidades m
  WHERE m.escola_id = v_target.escola_id
    AND m.aluno_id = v_target.aluno_id
    AND m.id <> v_target.id
    AND COALESCE(lower(m.status), 'pendente') NOT IN ('pago', 'cancelado', 'isento')
    AND (
      ROW(
        COALESCE(m.ano_referencia, EXTRACT(YEAR FROM m.data_vencimento)::int),
        COALESCE(m.mes_referencia, EXTRACT(MONTH FROM m.data_vencimento)::int),
        m.data_vencimento,
        m.created_at,
        m.id
      ) < ROW(
        COALESCE(v_target.ano_referencia, EXTRACT(YEAR FROM v_target.data_vencimento)::int),
        COALESCE(v_target.mes_referencia, EXTRACT(MONTH FROM v_target.data_vencimento)::int),
        v_target.data_vencimento,
        v_target.created_at,
        v_target.id
      )
    )
  ORDER BY
    COALESCE(m.ano_referencia, EXTRACT(YEAR FROM m.data_vencimento)::int),
    COALESCE(m.mes_referencia, EXTRACT(MONTH FROM m.data_vencimento)::int),
    m.data_vencimento,
    m.created_at,
    m.id
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', true);
  END IF;

  v_target_ref := lpad(
    COALESCE(v_target.mes_referencia, EXTRACT(MONTH FROM v_target.data_vencimento)::int)::text,
    2,
    '0'
  ) || '/' || COALESCE(v_target.ano_referencia, EXTRACT(YEAR FROM v_target.data_vencimento)::int)::text;

  v_blocking_ref := lpad(
    COALESCE(v_blocking.mes_referencia, EXTRACT(MONTH FROM v_blocking.data_vencimento)::int)::text,
    2,
    '0'
  ) || '/' || COALESCE(v_blocking.ano_referencia, EXTRACT(YEAR FROM v_blocking.data_vencimento)::int)::text;

  RETURN jsonb_build_object(
    'ok', false,
    'error_code', 'mensalidade_anterior_em_aberto',
    'message', format(
      'Regularize primeiro a mensalidade %s antes de receber %s.',
      v_blocking_ref,
      v_target_ref
    ),
    'blocking_mensalidade_id', v_blocking.id,
    'blocking_status', v_blocking.status,
    'blocking_data_vencimento', v_blocking.data_vencimento
  );
END;
$function$
