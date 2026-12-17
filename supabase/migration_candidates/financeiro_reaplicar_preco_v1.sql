-- Incremental candidate: validate on PG17 against effective schema before installation.
-- One transaction for one explicit class price and untouched obligations.
-- No backfill, no automatic execution, no arbitrary update of historical titles.
BEGIN;
CREATE OR REPLACE FUNCTION public.financeiro_reaplicar_preco_v1(
 p_escola_id uuid, p_session_id uuid, p_tabela_id uuid, p_valor numeric,
 p_scope text, p_confirmacao text DEFAULT NULL, p_motivo text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE
 v_year public.anos_letivos%ROWTYPE;
 v_price public.financeiro_tabelas%ROWTYPE;
 v_ids uuid[]; v_count int; v_total int; v_token text; v_student uuid;
 v_changed int; v_month date := date_trunc('month',now() AT TIME ZONE 'Africa/Luanda')::date;
 v_delta numeric;
BEGIN
 IF auth.uid() IS NULL OR p_escola_id IS NULL OR p_session_id IS NULL OR p_tabela_id IS NULL
  OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
  OR NOT coalesce(public.user_has_role_in_school(p_escola_id,ARRAY['admin','admin_escola','staff_admin','admin_financeiro','financeiro']),false)
 THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE='42501'; END IF;
 IF p_scope IS NULL OR p_scope NOT IN ('future','all') OR p_valor IS NULL OR p_valor::text IN ('NaN','Infinity','-Infinity')
  OR p_valor<0.01 OR p_valor>99999999999.99 OR p_valor<>round(p_valor,2)
 THEN RAISE EXCEPTION 'Valor ou âmbito inválido.' USING ERRCODE='22023'; END IF;
 IF p_confirmacao IS NOT NULL AND p_scope='all' AND length(btrim(coalesce(p_motivo,''))) NOT BETWEEN 10 AND 300
 THEN RAISE EXCEPTION 'Indique o motivo para incluir competências vencidas.' USING ERRCODE='22023'; END IF;

 SELECT * INTO STRICT v_year FROM public.anos_letivos WHERE id=p_session_id AND escola_id=p_escola_id AND ativo=true;
 SELECT * INTO STRICT v_price FROM public.financeiro_tabelas WHERE id=p_tabela_id AND escola_id=p_escola_id
  AND ano_letivo=v_year.ano AND (session_id=p_session_id OR session_id IS NULL)
  AND curso_id IS NOT NULL AND classe_id IS NOT NULL AND valor_mensalidade>0;
 IF NOT EXISTS(SELECT 1 FROM public.classes c WHERE c.id=v_price.classe_id AND c.escola_id=p_escola_id
  AND c.curso_id=v_price.curso_id AND (c.ano_letivo_id IS NULL OR c.ano_letivo_id=p_session_id))
 THEN RAISE EXCEPTION 'Classe fora do ano seleccionado.'; END IF;
 IF EXISTS(SELECT 1 FROM public.financeiro_tabelas f WHERE f.escola_id=p_escola_id AND f.ano_letivo=v_year.ano
   AND f.classe_id=v_price.classe_id AND f.curso_id=v_price.curso_id AND f.id<>v_price.id
   AND (f.session_id IS NULL OR f.session_id=p_session_id))
 THEN RAISE EXCEPTION 'Preço ambíguo. Reveja a configuração.'; END IF;
 IF (SELECT count(*) FROM public.anos_letivos y WHERE y.escola_id=p_escola_id AND y.ano=v_year.ano)<>1
 THEN RAISE EXCEPTION 'Ano lectivo ambíguo.'; END IF;

 -- Serialize with the canonical student payment/transfer guard. Lock enrollments
 -- before billing rows; try-lock aborts rather than waiting on a payment.
 IF p_confirmacao IS NOT NULL THEN
   FOR v_student IN SELECT DISTINCT m.aluno_id FROM public.matriculas m
    JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id
    WHERE m.escola_id=p_escola_id AND m.session_id=p_session_id AND m.ano_letivo=v_year.ano
      AND t.session_id=p_session_id AND t.curso_id=v_price.curso_id AND t.classe_id=v_price.classe_id
    ORDER BY m.aluno_id
   LOOP
     IF NOT pg_try_advisory_xact_lock(hashtextextended('financeiro:student:'||p_escola_id::text||':'||v_student::text,0))
     THEN RAISE EXCEPTION 'Existe uma operação financeira concorrente. Actualize a pré-visualização.' USING ERRCODE='40001'; END IF;
   END LOOP;
   PERFORM 1 FROM public.matriculas m JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id
    WHERE m.escola_id=p_escola_id AND m.session_id=p_session_id AND m.ano_letivo=v_year.ano
    AND t.session_id=p_session_id AND t.curso_id=v_price.curso_id AND t.classe_id=v_price.classe_id
    ORDER BY m.id FOR UPDATE OF m NOWAIT;
   PERFORM 1 FROM public.mensalidades b JOIN public.matriculas m ON m.id=b.matricula_id AND m.escola_id=b.escola_id AND m.aluno_id=b.aluno_id
     JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id
    WHERE b.escola_id=p_escola_id AND b.ano_letivo=v_year.ano::text AND m.session_id=p_session_id
    AND t.session_id=p_session_id AND t.curso_id=v_price.curso_id AND t.classe_id=v_price.classe_id
    AND b.status IN ('pendente','atrasado') ORDER BY b.id FOR UPDATE OF b NOWAIT;
   PERFORM 1 FROM public.anos_letivos WHERE id=p_session_id AND escola_id=p_escola_id AND ativo=true FOR SHARE NOWAIT;
   IF NOT FOUND THEN RAISE EXCEPTION 'O ano lectivo foi alterado.'; END IF;
   PERFORM 1 FROM public.financeiro_tabelas f WHERE f.id=v_price.id AND f.escola_id=p_escola_id
    AND f.updated_at IS NOT DISTINCT FROM v_price.updated_at AND f.valor_mensalidade=v_price.valor_mensalidade FOR UPDATE NOWAIT;
   IF NOT FOUND THEN RAISE EXCEPTION 'O preço foi alterado. Reveja a pré-visualização.'; END IF;
 END IF;

 WITH scoped AS MATERIALIZED (
  SELECT b.*,m.ativo AS enrollment_active,m.percentagem_desconto,m.bolsa_integral,m.bolsa_parcial_percentagem,m.bolsa_parcial_periodos,
    m.turma_id AS enrollment_turma
  FROM public.mensalidades b
  JOIN public.matriculas m ON m.id=b.matricula_id AND m.escola_id=b.escola_id AND m.aluno_id=b.aluno_id
  JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id
  WHERE b.escola_id=p_escola_id AND b.ano_letivo=v_year.ano::text AND m.ano_letivo=v_year.ano AND m.session_id=p_session_id
   AND t.session_id=p_session_id AND t.curso_id=v_price.curso_id AND t.classe_id=v_price.classe_id
   AND b.status IN ('pendente','atrasado')
   AND (p_scope='all' OR (b.ano_referencia*100+b.mes_referencia)>=extract(year from v_month)::int*100+extract(month from v_month)::int)
 ), eligible AS MATERIALIZED (
  SELECT b.id,b.valor,b.aluno_id FROM scoped b
  WHERE b.enrollment_active IS TRUE AND b.turma_id=b.enrollment_turma AND b.tabela_id=v_price.id
   AND b.valor_pago_total=0 AND b.valor=v_price.valor_mensalidade AND b.valor_previsto=b.valor
   AND b.valor_original=b.valor AND coalesce(b.desconto_aplicado,0)=0
   AND b.data_vencimento IS NOT NULL
   AND coalesce(b.percentagem_desconto,0)=0 AND NOT coalesce(b.bolsa_integral,false)
   AND coalesce(b.bolsa_parcial_percentagem,0)=0 AND coalesce(b.bolsa_parcial_periodos,'[]'::jsonb)='[]'::jsonb
   AND NOT coalesce(b.bolsa_isencao_integral,false)
   AND b.fiscal_documento_id IS NULL AND coalesce(b.status_fiscal,'pending')='pending'
   AND b.valor<>p_valor
   AND NOT EXISTS(SELECT 1 FROM internal.mensalidade_transfer_holds h WHERE h.escola_id=p_escola_id AND h.mensalidade_id=b.id)
   AND NOT EXISTS(SELECT 1 FROM public.financeiro_contratos c WHERE c.escola_id=p_escola_id AND c.matricula_id=b.matricula_id AND coalesce(c.desconto_percentual,0)<>0)
   AND NOT EXISTS(SELECT 1 FROM public.pagamentos p WHERE p.escola_id=p_escola_id AND p.mensalidade_id=b.id)
   AND NOT EXISTS(SELECT 1 FROM public.financeiro_pagamento_alocacoes p WHERE p.escola_id=p_escola_id AND p.mensalidade_id=b.id)
   AND NOT EXISTS(SELECT 1 FROM public.financeiro_cobrancas p WHERE p.escola_id=p_escola_id AND p.mensalidade_id=b.id)
   AND NOT EXISTS(SELECT 1 FROM public.documentos_emitidos p WHERE p.escola_id=p_escola_id AND p.mensalidade_id=b.id)
   AND NOT EXISTS(SELECT 1 FROM public.payment_references p WHERE p.school_id=p_escola_id AND p.obligation_id=b.id)
   AND NOT EXISTS(SELECT 1 FROM public.finance_payment_intents p WHERE p.escola_id=p_escola_id AND p.mensalidade_id=b.id)
   AND NOT EXISTS(SELECT 1 FROM public.pagamento_intents p WHERE p.escola_id=p_escola_id AND p.aluno_id=b.aluno_id
     AND (p.meta->>'mensalidade_id'=b.id::text OR coalesce(p.status,'') NOT IN ('settled','canceled','cancelado','cancelled','failed','expired')))
   AND NOT EXISTS(SELECT 1 FROM public.financeiro_lancamentos l WHERE l.escola_id=p_escola_id AND l.aluno_id=b.aluno_id
     AND l.origem='mensalidade' AND l.ano_referencia IS NOT DISTINCT FROM b.ano_referencia AND l.mes_referencia IS NOT DISTINCT FROM b.mes_referencia)
 )
 SELECT coalesce(array_agg(e.id ORDER BY e.id),'{}'::uuid[]),count(*)::int,
    (SELECT count(*)::int FROM scoped),coalesce(sum(p_valor-e.valor),0)
 INTO v_ids,v_count,v_total,v_delta FROM eligible e;
 IF v_count>2000 THEN RAISE EXCEPTION 'A operação excede 2000 títulos; solicite uma revisão de lote.'; END IF;
 v_token:=md5(jsonb_build_array(auth.uid(),p_escola_id,p_session_id,p_tabela_id,v_price.updated_at,v_price.valor_mensalidade,p_valor,p_scope,v_ids,v_total,v_delta)::text);
 IF p_confirmacao IS NULL THEN RETURN jsonb_build_object('ok',true,'token',v_token,'matched',v_count,'protected',v_total-v_count,'old_price',v_price.valor_mensalidade,'new_price',p_valor,'delta',v_delta); END IF;
 IF p_confirmacao IS DISTINCT FROM v_token THEN RAISE EXCEPTION 'As condições mudaram. Faça nova pré-visualização.' USING ERRCODE='40001'; END IF;
 UPDATE public.financeiro_tabelas SET valor_mensalidade=p_valor,updated_at=now() WHERE id=v_price.id AND escola_id=p_escola_id;
 UPDATE public.mensalidades SET valor=p_valor,valor_previsto=p_valor,valor_original=p_valor,desconto_aplicado=0
 WHERE escola_id=p_escola_id AND id=ANY(v_ids) AND status IN ('pendente','atrasado') AND valor_pago_total=0;
 GET DIAGNOSTICS v_changed=ROW_COUNT;
 IF v_changed<>v_count OR EXISTS(SELECT 1 FROM public.mensalidades b WHERE b.escola_id=p_escola_id AND b.id=ANY(v_ids)
   AND (b.valor IS DISTINCT FROM p_valor OR b.valor_previsto IS DISTINCT FROM p_valor OR b.valor_original IS DISTINCT FROM p_valor
    OR b.valor_pago_total IS DISTINCT FROM 0 OR b.status NOT IN ('pendente','atrasado')))
 THEN RAISE EXCEPTION 'A integridade dos títulos mudou; operação revertida.'; END IF;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details,before,after)
 VALUES(p_escola_id,auth.uid(),'PROPINA_REAPLICADA','financeiro_tabelas',v_price.id::text,'financeiro',
  jsonb_build_object('session_id',p_session_id,'scope',p_scope,'motivo',p_motivo,'titulos',v_ids,'protegidos',v_total-v_count,'delta',v_delta),
  jsonb_build_object('valor_mensalidade',v_price.valor_mensalidade),jsonb_build_object('valor_mensalidade',p_valor));
 RETURN jsonb_build_object('ok',true,'updated',v_changed,'protected',v_total-v_count,'new_price',p_valor,'delta',v_delta);
END;
$fn$;
REVOKE ALL ON FUNCTION public.financeiro_reaplicar_preco_v1(uuid,uuid,uuid,numeric,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.financeiro_reaplicar_preco_v1(uuid,uuid,uuid,numeric,text,text,text) TO authenticated;
COMMIT;
