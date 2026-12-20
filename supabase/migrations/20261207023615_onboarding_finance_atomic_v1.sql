-- Only the server-side onboarding operation may invoke this writer.
-- Existing school pricing and penalties are preserved unless explicitly edited.
CREATE OR REPLACE FUNCTION public.klasse_onboarding_finance_v1(
  p_escola_id uuid,p_ano integer,p_iban text,p_matricula numeric,p_mensalidade numeric,
  p_dia integer,p_prices jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=''
AS $$
DECLARE v_session uuid; v_price_id uuid; v_count integer; r record;
BEGIN
  IF auth.jwt()->>'role' IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501';
  END IF;
  IF p_escola_id IS NULL OR p_ano IS NULL OR p_dia NOT BETWEEN 1 AND 31
     OR p_matricula<0 OR p_mensalidade<0
     OR jsonb_typeof(p_prices) IS DISTINCT FROM 'array' OR jsonb_array_length(p_prices)>1000
  THEN RAISE EXCEPTION 'INVALID_PRICING' USING ERRCODE='22023'; END IF;
  PERFORM 1 FROM public.escolas WHERE id=p_escola_id AND status::text NOT IN ('excluida','suspensa') FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SCHOOL_UNAVAILABLE' USING ERRCODE='42501'; END IF;
  SELECT id INTO v_session FROM public.anos_letivos WHERE escola_id=p_escola_id AND ano=p_ano AND ativo;
  IF v_session IS NULL THEN RAISE EXCEPTION 'ACADEMIC_YEAR_NOT_ACTIVE' USING ERRCODE='22023'; END IF;
  IF nullif(btrim(p_iban),'') IS NOT NULL THEN
    UPDATE public.escolas SET dados_pagamento=coalesce(dados_pagamento,'{}'::jsonb)||jsonb_build_object('iban',btrim(p_iban)) WHERE id=p_escola_id;
  END IF;
  IF p_dia IS NOT NULL OR p_matricula IS NOT NULL OR p_mensalidade IS NOT NULL OR jsonb_array_length(p_prices)>0 THEN
    SELECT count(*),min(id::text)::uuid INTO v_count,v_price_id FROM public.financeiro_tabelas
    WHERE escola_id=p_escola_id AND ano_letivo=p_ano AND curso_id IS NULL AND classe_id IS NULL;
    IF v_count>1 THEN RAISE EXCEPTION 'PRICING_RECONCILIATION_REQUIRED' USING ERRCODE='23514'; END IF;
    IF v_count=0 THEN
      INSERT INTO public.financeiro_tabelas(escola_id,ano_letivo,session_id,curso_id,classe_id,dia_vencimento,valor_matricula,valor_mensalidade)
      VALUES(p_escola_id,p_ano,v_session,NULL,NULL,coalesce(p_dia,10),coalesce(p_matricula,0),coalesce(p_mensalidade,0));
    ELSE
      UPDATE public.financeiro_tabelas SET dia_vencimento=coalesce(p_dia,dia_vencimento),
        valor_matricula=coalesce(p_matricula,valor_matricula),valor_mensalidade=coalesce(p_mensalidade,valor_mensalidade),
        session_id=v_session,updated_at=now() WHERE id=v_price_id AND escola_id=p_escola_id;
    END IF;
    INSERT INTO public.configuracoes_financeiro(escola_id,dia_vencimento_padrao,moeda,multa_atraso_percent,juros_diarios_percent)
    VALUES(p_escola_id,coalesce(p_dia,10),'AOA',0,0)
    ON CONFLICT(escola_id) DO UPDATE SET dia_vencimento_padrao=coalesce(p_dia,configuracoes_financeiro.dia_vencimento_padrao),updated_at=now();
  END IF;
  FOR r IN SELECT * FROM jsonb_to_recordset(p_prices) AS x(curso_id uuid,classe_id uuid,valor_matricula numeric,valor_mensalidade numeric)
  LOOP
    IF r.valor_matricula IS NULL OR r.valor_mensalidade IS NULL OR r.valor_matricula<0 OR r.valor_mensalidade<0 OR NOT EXISTS (
      SELECT 1 FROM public.classes c JOIN public.cursos cu ON cu.id=c.curso_id AND cu.escola_id=c.escola_id
      WHERE c.id=r.classe_id AND c.curso_id=r.curso_id AND c.escola_id=p_escola_id
    ) THEN RAISE EXCEPTION 'INVALID_CLASS_PRICE' USING ERRCODE='22023'; END IF;
    INSERT INTO public.financeiro_tabelas(escola_id,ano_letivo,session_id,curso_id,classe_id,dia_vencimento,valor_matricula,valor_mensalidade)
    VALUES(p_escola_id,p_ano,v_session,r.curso_id,r.classe_id,coalesce(p_dia,10),r.valor_matricula,r.valor_mensalidade)
    ON CONFLICT(escola_id,ano_letivo,curso_id,classe_id) DO UPDATE SET
      session_id=EXCLUDED.session_id,dia_vencimento=coalesce(p_dia,financeiro_tabelas.dia_vencimento),
      valor_matricula=EXCLUDED.valor_matricula,valor_mensalidade=EXCLUDED.valor_mensalidade,updated_at=now();
  END LOOP;
  RETURN jsonb_build_object('ok',true);
END;
$$;
REVOKE ALL ON FUNCTION public.klasse_onboarding_finance_v1(uuid,integer,text,numeric,numeric,integer,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.klasse_onboarding_finance_v1(uuid,integer,text,numeric,numeric,integer,jsonb) TO service_role;
