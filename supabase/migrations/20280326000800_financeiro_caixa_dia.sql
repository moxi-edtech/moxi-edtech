-- Caixa de um dia, somado na base de dados.
-- SECURITY DEFINER, como financeiro_fecho_variacao: a RLS esconde ao Director-Geral os pagamentos com
-- comprovativo e as propinas, e a soma sairia incompleta sem aviso. Só devolve totais; repete os
-- mesmos limites da RLS (escola activa, papel, sessão viva, Direcção Pedagógica fora).
--   conferencia = o que o fecho de caixa conta nesse dia (pagamentos liquidados, por day_key);
--   recebido    = conferencia + pagamentos desse dia que foram estornados depois;
--   estornado   = estornos feitos nesse dia (razão financeira, hora de Luanda), mesmo de pagamentos de outros dias.
BEGIN;

CREATE OR REPLACE FUNCTION public.financeiro_caixa_dia(p_escola_id uuid, p_dia date, p_ano_letivo_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v jsonb;
BEGIN
  -- Recusar, nunca devolver zero.
  IF p_escola_id IS NULL OR p_dia IS NULL
     OR public.klasse_auth_session_live() IS NOT TRUE
     OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
     OR (klasse_private.is_pedagogical_principal() AND klasse_private.pedagogical_domain_restricted(p_escola_id))
     OR NOT public.user_has_role_in_school(p_escola_id, ARRAY['secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin','diretor']) THEN
    RAISE EXCEPTION 'not_allowed' USING ERRCODE = '42501';
  END IF;

  WITH liquidados AS (
    SELECT p.valor_pago, p.mensalidade_id, ma.session_id
    FROM public.pagamentos p
    LEFT JOIN public.mensalidades me ON me.id = p.mensalidade_id AND me.escola_id = p.escola_id
    LEFT JOIN public.matriculas ma ON ma.id = me.matricula_id AND ma.escola_id = p.escola_id
    WHERE p.escola_id = p_escola_id AND p.day_key = p_dia AND p.status = 'settled'
  ), estornos AS (
    SELECT l.valor, p.day_key, (l.data_movimento AT TIME ZONE 'Africa/Luanda')::date AS dia
    FROM public.financeiro_ledger l
    JOIN public.pagamentos p ON p.id = l.referencia_id AND p.escola_id = l.escola_id
    WHERE l.escola_id = p_escola_id AND l.referencia_tabela = 'pagamentos' AND l.tipo = 'debito'
  ), a AS (
    SELECT count(*) AS n, coalesce(sum(valor_pago), 0) AS total,
      coalesce(sum(valor_pago) FILTER (WHERE mensalidade_id IS NULL), 0) AS servicos,
      coalesce(sum(valor_pago) FILTER (WHERE session_id = p_ano_letivo_id), 0) AS do_ano,
      coalesce(sum(valor_pago) FILTER (WHERE mensalidade_id IS NOT NULL AND session_id IS DISTINCT FROM p_ano_letivo_id), 0) AS outros_anos
    FROM liquidados
  ), e AS (
    SELECT count(*) FILTER (WHERE day_key = p_dia) AS n_do_dia, coalesce(sum(valor) FILTER (WHERE day_key = p_dia), 0) AS do_dia,
      count(*) FILTER (WHERE dia = p_dia) AS n_feitos, coalesce(sum(valor) FILTER (WHERE dia = p_dia), 0) AS feitos,
      coalesce(sum(valor) FILTER (WHERE dia = p_dia AND day_key <> p_dia), 0) AS de_outros_dias
    FROM estornos
  ), pend AS (
    SELECT count(*) AS n, coalesce(sum(valor_pago), 0) AS total
    FROM public.pagamentos WHERE escola_id = p_escola_id AND status = 'pending'
  )
  SELECT jsonb_build_object(
    'dia', p_dia,
    'recebido', a.total + e.do_dia, 'recebimentos', a.n + e.n_do_dia,
    'estornado', e.feitos, 'estornos', e.n_feitos, 'estornado_de_outros_dias', e.de_outros_dias,
    'liquido', a.total + e.do_dia - e.feitos,
    'conferencia', a.total,
    'origem', CASE WHEN p_ano_letivo_id IS NOT NULL THEN jsonb_build_object('propinas_do_ano', a.do_ano, 'propinas_de_outros_anos', a.outros_anos, 'servicos', a.servicos) END,
    'por_confirmar', jsonb_build_object('quantidade', pend.n, 'valor', pend.total))
  INTO v FROM a, e, pend;
  RETURN v;
END; $$;

REVOKE ALL ON FUNCTION public.financeiro_caixa_dia(uuid, date, uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.financeiro_caixa_dia(uuid, date, uuid) TO authenticated;
COMMIT;
