-- Forward-only candidate; no execution against school data on installation.
BEGIN;
DO $preflight$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.financeiro_reaplicar_preco_v1(uuid,uuid,uuid,numeric,text,text,text,date)'))
   IS DISTINCT FROM 'ffd97965533ed225d281a4c33ecfd176'
 THEN RAISE EXCEPTION 'FINANCIAL_START_WRITER_DRIFT'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('financeiro.gerar_carnet_anual(uuid,date)'))
   IS DISTINCT FROM '0275079fbe21cb81cfd3d2d1e5ce207b'
 THEN RAISE EXCEPTION 'FINANCIAL_START_GENERATOR_DRIFT'; END IF;
END $preflight$;
CREATE OR REPLACE FUNCTION public.financeiro_reaplicar_preco_v1(p_escola_id uuid, p_session_id uuid, p_tabela_id uuid, p_valor numeric, p_scope text, p_confirmacao text, p_motivo text, p_inicio_financeiro date,p_start_only boolean,p_curso_id uuid,p_classe_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
 v_year public.anos_letivos%ROWTYPE;
 v_price public.financeiro_tabelas%ROWTYPE;
 v_ids uuid[]; v_count int; v_total int; v_token text; v_student uuid;
 v_changed int; v_month date := date_trunc('month',now() AT TIME ZONE 'Africa/Luanda')::date;
 v_delta numeric;
 v_course uuid; v_class uuid; v_confirmed int:=0; v_generate jsonb; v_pending int; v_item jsonb; v_generated int:=0; v_generation jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false) OR p_escola_id IS NULL OR p_session_id IS NULL OR p_tabela_id IS NULL
  OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
  OR NOT coalesce(public.user_has_role_in_school(p_escola_id,ARRAY['admin','admin_escola','staff_admin','admin_financeiro','financeiro']),false)
 THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE='42501'; END IF;
 IF p_start_only IS NULL OR (p_start_only AND (p_scope IS DISTINCT FROM 'future' OR p_inicio_financeiro IS NULL OR p_curso_id IS NULL OR p_classe_id IS NULL)) OR (NOT p_start_only AND (p_curso_id IS NOT NULL OR p_classe_id IS NOT NULL)) THEN RAISE EXCEPTION 'FINANCIAL_START_SCOPE_INVALID' USING ERRCODE='22023'; END IF;
 IF p_scope IS NULL OR p_scope NOT IN ('future','all') OR p_valor IS NULL OR p_valor::text IN ('NaN','Infinity','-Infinity')
  OR (p_valor<0.01 AND NOT (p_start_only AND p_valor=0)) OR p_valor>99999999999.99 OR p_valor<>round(p_valor,2)
 THEN RAISE EXCEPTION 'Valor ou âmbito inválido.' USING ERRCODE='22023'; END IF;
 IF p_confirmacao IS NOT NULL AND p_scope='all' AND length(btrim(coalesce(p_motivo,''))) NOT BETWEEN 10 AND 300
 THEN RAISE EXCEPTION 'Indique o motivo para incluir competências vencidas.' USING ERRCODE='22023'; END IF;

 SELECT * INTO STRICT v_year FROM public.anos_letivos WHERE id=p_session_id AND escola_id=p_escola_id AND ativo=true;
 IF p_inicio_financeiro IS NOT NULL AND
    (p_inicio_financeiro IS DISTINCT FROM date_trunc('month',p_inicio_financeiro)::date
      OR p_inicio_financeiro NOT BETWEEN date_trunc('month',v_year.data_inicio)::date AND date_trunc('month',v_year.data_fim)::date
      OR (p_scope='future' AND p_inicio_financeiro<v_month))
 THEN RAISE EXCEPTION 'Confirme um mês de cobrança válido no âmbito escolhido.' USING ERRCODE='22023'; END IF;
 SELECT * INTO STRICT v_price FROM public.financeiro_tabelas WHERE id=p_tabela_id AND escola_id=p_escola_id
  AND ano_letivo=v_year.ano AND (session_id=p_session_id OR session_id IS NULL)
  AND (p_start_only OR (curso_id IS NOT NULL AND classe_id IS NOT NULL));
 v_course:=CASE WHEN p_start_only THEN p_curso_id ELSE v_price.curso_id END;
 v_class:=CASE WHEN p_start_only THEN p_classe_id ELSE v_price.classe_id END;
 IF p_start_only AND (v_price.valor_mensalidade IS DISTINCT FROM p_valor OR (p_valor=0 AND NOT coalesce(v_price.propina_zero_confirmada,false)) OR v_price.dia_vencimento IS NULL
   OR v_price.dia_vencimento NOT BETWEEN 1 AND 31 OR v_price.session_id IS DISTINCT FROM p_session_id
   OR NOT EXISTS(SELECT 1 FROM public.financeiro_resolver_preco_v1(p_escola_id,v_year.ano,v_course,v_class) f WHERE f.id=v_price.id))
 THEN RAISE EXCEPTION 'FINANCIAL_START_PRICE_CHANGED' USING ERRCODE='40001'; END IF;
 IF p_start_only AND (SELECT f.id FROM public.financeiro_tabelas f
   WHERE f.escola_id=p_escola_id AND f.ano_letivo=v_year.ano AND (f.session_id=p_session_id OR f.session_id IS NULL)
   AND ((f.curso_id=v_course AND (f.classe_id=v_class OR f.classe_id IS NULL)) OR (f.curso_id IS NULL AND f.classe_id IS NULL))
   ORDER BY CASE WHEN f.classe_id IS NOT NULL THEN 1 WHEN f.curso_id IS NOT NULL THEN 2 ELSE 3 END,
     (f.session_id IS NOT NULL) DESC,f.id LIMIT 1) IS DISTINCT FROM v_price.id
 THEN RAISE EXCEPTION 'FINANCIAL_START_GENERATOR_PRICE_MISMATCH' USING ERRCODE='40001'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.classes c WHERE c.id=v_class AND c.escola_id=p_escola_id
  AND c.curso_id=v_course AND (c.ano_letivo_id IS NULL OR c.ano_letivo_id=p_session_id))
 THEN RAISE EXCEPTION 'Classe fora do ano seleccionado.'; END IF;
 IF EXISTS(SELECT 1 FROM public.financeiro_tabelas f WHERE f.escola_id=p_escola_id AND f.ano_letivo=v_year.ano
   AND f.classe_id=v_class AND f.curso_id=v_course AND f.id<>v_price.id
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
      AND t.session_id=p_session_id AND t.curso_id=v_course AND t.classe_id=v_class
    ORDER BY m.aluno_id
   LOOP
     IF NOT pg_try_advisory_xact_lock(hashtextextended('financeiro:student:'||p_escola_id::text||':'||v_student::text,0))
     THEN RAISE EXCEPTION 'Existe uma operação financeira concorrente. Actualize a pré-visualização.' USING ERRCODE='40001'; END IF;
   END LOOP;
   PERFORM 1 FROM public.matriculas m JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id
    WHERE m.escola_id=p_escola_id AND m.session_id=p_session_id AND m.ano_letivo=v_year.ano
    AND t.session_id=p_session_id AND t.curso_id=v_course AND t.classe_id=v_class
    ORDER BY m.id FOR UPDATE OF m NOWAIT;
   PERFORM 1 FROM public.mensalidades b JOIN public.matriculas m ON m.id=b.matricula_id AND m.escola_id=b.escola_id AND m.aluno_id=b.aluno_id
     JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id
    WHERE b.escola_id=p_escola_id AND b.ano_letivo=v_year.ano::text AND m.session_id=p_session_id
    AND t.session_id=p_session_id AND t.curso_id=v_course AND t.classe_id=v_class
    AND b.status IN ('pendente','atrasado') ORDER BY b.id FOR UPDATE OF b NOWAIT;
   PERFORM 1 FROM public.anos_letivos WHERE id=p_session_id AND escola_id=p_escola_id AND ativo=true FOR SHARE NOWAIT;
   IF NOT FOUND THEN RAISE EXCEPTION 'O ano lectivo foi alterado.'; END IF;
   PERFORM 1 FROM public.financeiro_tabelas f WHERE f.id=v_price.id AND f.escola_id=p_escola_id
    AND f.updated_at IS NOT DISTINCT FROM v_price.updated_at AND f.valor_mensalidade IS NOT DISTINCT FROM v_price.valor_mensalidade FOR UPDATE NOWAIT;
   IF NOT FOUND THEN RAISE EXCEPTION 'O preço foi alterado. Reveja a pré-visualização.'; END IF;
   IF p_start_only AND NOT EXISTS(SELECT 1 FROM public.financeiro_resolver_preco_v1(p_escola_id,v_year.ano,v_course,v_class) f WHERE f.id=v_price.id)
   THEN RAISE EXCEPTION 'FINANCIAL_START_PRICE_CHANGED' USING ERRCODE='40001'; END IF;
 END IF;

 WITH scoped AS MATERIALIZED (
  SELECT b.*,m.ativo AS enrollment_active,m.percentagem_desconto,m.bolsa_integral,m.bolsa_parcial_percentagem,m.bolsa_parcial_periodos,
    m.turma_id AS enrollment_turma
  FROM public.mensalidades b
  JOIN public.matriculas m ON m.id=b.matricula_id AND m.escola_id=b.escola_id AND m.aluno_id=b.aluno_id
  JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id
  WHERE b.escola_id=p_escola_id AND b.ano_letivo=v_year.ano::text AND m.ano_letivo=v_year.ano AND m.session_id=p_session_id
   AND t.session_id=p_session_id AND t.curso_id=v_course AND t.classe_id=v_class
   AND b.status IN ('pendente','atrasado')
   AND (p_scope='all' OR (b.ano_referencia*100+b.mes_referencia)>=extract(year from v_month)::int*100+extract(month from v_month)::int)
 ), eligible AS MATERIALIZED (
  SELECT b.id,b.valor,b.aluno_id FROM scoped b
  WHERE b.enrollment_active IS TRUE AND b.turma_id=b.enrollment_turma AND b.tabela_id=v_price.id
   AND b.valor_pago_total=0 AND b.valor>0 AND b.valor=v_price.valor_mensalidade AND b.valor_previsto=b.valor
   AND b.valor_original=b.valor AND coalesce(b.desconto_aplicado,0)=0
   AND b.data_vencimento IS NOT NULL
   AND coalesce(b.percentagem_desconto,0)=0 AND NOT coalesce(b.bolsa_integral,false)
   AND coalesce(b.bolsa_parcial_percentagem,0)=0 AND coalesce(b.bolsa_parcial_periodos,'[]'::jsonb)='[]'::jsonb
   AND NOT coalesce(b.bolsa_isencao_integral,false)
   AND b.fiscal_documento_id IS NULL AND coalesce(b.status_fiscal,'pending')='pending'
   AND NOT p_start_only AND b.valor<>p_valor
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

 -- Recovery is limited to active enrollments with no existing obligations in
 -- this academic year. Existing titles continue through the protected update path.
 WITH missing AS MATERIALIZED (
   SELECT m.id,m.aluno_id,m.data_inicio_financeiro,m.import_id,m.percentagem_desconto,m.bolsa_integral,
          m.bolsa_integral_inicio,m.bolsa_parcial_periodos,t.id turma_id,
          public.is_turma_classe_exame(t.id) is_exame,
          (SELECT jsonb_agg(to_jsonb(j) ORDER BY j.id) FROM public.turma_janelas_cobranca j WHERE j.escola_id=m.escola_id AND j.turma_id=t.id AND j.ano_letivo_id=p_session_id) janelas,
          greatest(date_trunc('month',coalesce(m.data_inicio_financeiro,CASE WHEN m.import_id IS NOT NULL THEN p_inicio_financeiro END))::date,
            CASE WHEN p_scope='future' THEN v_month ELSE date_trunc('month',v_year.data_inicio)::date END) inicio
   FROM public.matriculas m
   JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id
   WHERE m.escola_id=p_escola_id AND m.session_id=p_session_id AND m.ano_letivo=v_year.ano
     AND m.ativo IS TRUE AND m.status IN ('ativo','ativa')
     AND (NOT p_start_only OR (m.import_id IS NOT NULL AND m.data_inicio_financeiro IS NULL))
     AND t.session_id=p_session_id AND t.ano_letivo_id=p_session_id
     AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
     AND t.curso_id=v_course AND t.classe_id=v_class
     AND NOT EXISTS (SELECT 1 FROM public.mensalidades b WHERE b.escola_id=p_escola_id AND b.aluno_id=m.aluno_id
       AND (b.matricula_id=m.id OR b.ano_letivo=v_year.ano::text OR make_date(b.ano_referencia,b.mes_referencia,1)
       BETWEEN date_trunc('month',v_year.data_inicio)::date AND date_trunc('month',v_year.data_fim)::date))
 ), eligible_missing AS (
   SELECT x.* FROM missing x WHERE (x.data_inicio_financeiro IS NOT NULL OR (x.import_id IS NOT NULL AND p_inicio_financeiro IS NOT NULL))
     AND x.inicio BETWEEN date_trunc('month',v_year.data_inicio)::date AND date_trunc('month',v_year.data_fim)::date
     AND (x.is_exame OR x.inicio < date_trunc('month',v_year.data_fim)::date)
     AND coalesce(x.percentagem_desconto,0) BETWEEN 0 AND 100
     AND (NOT p_start_only OR (coalesce(x.percentagem_desconto,0)=0 AND NOT coalesce(x.bolsa_integral,false)
       AND coalesce(x.bolsa_parcial_periodos,'[]'::jsonb)='[]'::jsonb
       AND NOT EXISTS(SELECT 1 FROM public.matriculas m WHERE m.id=x.id AND coalesce(m.bolsa_parcial_percentagem,0)<>0)))
     AND NOT EXISTS (SELECT 1 FROM public.financeiro_contratos c WHERE c.escola_id=p_escola_id AND c.matricula_id=x.id AND coalesce(c.desconto_percentual,0)<>0)
     AND NOT EXISTS (SELECT 1 FROM public.financeiro_lancamentos l WHERE l.escola_id=p_escola_id AND l.aluno_id=x.aluno_id
       AND l.origem='mensalidade' AND (l.ano_referencia*100+l.mes_referencia)
         BETWEEN extract(year from v_year.data_inicio)::int*100+extract(month from v_year.data_inicio)::int
             AND extract(year from v_year.data_fim)::int*100+extract(month from v_year.data_fim)::int)
     AND NOT EXISTS (SELECT 1 FROM public.pagamento_intents p WHERE p.escola_id=p_escola_id AND p.aluno_id=x.aluno_id
       AND coalesce(p.status,'') NOT IN ('settled','canceled','cancelado','cancelled','failed','expired'))
 )
 SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.id),'[]'::jsonb),
   (SELECT count(*) FROM missing)-count(*) INTO v_generate,v_pending FROM eligible_missing x;
 IF jsonb_array_length(v_generate)>500 THEN RAISE EXCEPTION 'A geração excede 500 matrículas; solicite uma revisão de lote.'; END IF;
 v_token:=md5(jsonb_build_array(auth.uid(),p_escola_id,p_session_id,p_tabela_id,v_price.updated_at,v_price.valor_mensalidade,p_valor,p_scope,v_ids,v_total,v_delta,v_generate,v_pending,v_year.data_inicio,v_year.data_fim,v_month,v_price.dia_vencimento,p_inicio_financeiro)::text);
 IF p_start_only THEN v_token:=md5(jsonb_build_array(v_token,'start-only-v1',v_course,v_class)::text); END IF;
 IF p_confirmacao IS NULL THEN RETURN jsonb_build_object('ok',true,'token',v_token,'matched',v_count,'protected',v_total-v_count,'old_price',coalesce(v_price.valor_mensalidade,0),'new_price',p_valor,'delta',v_delta,'generation_enrollments',jsonb_array_length(v_generate),'generation_protected',v_pending,'start_only',p_start_only); END IF;
 IF p_confirmacao IS DISTINCT FROM v_token THEN RAISE EXCEPTION 'As condições mudaram. Faça nova pré-visualização.' USING ERRCODE='40001'; END IF;
 IF p_start_only AND jsonb_array_length(v_generate)=0 THEN RAISE EXCEPTION 'FINANCIAL_START_NO_ELIGIBLE_ENROLLMENTS' USING ERRCODE='40001'; END IF;
 IF NOT p_start_only THEN
 UPDATE public.financeiro_tabelas SET valor_mensalidade=p_valor,updated_at=now() WHERE id=v_price.id AND escola_id=p_escola_id;
 UPDATE public.mensalidades SET valor=p_valor,valor_previsto=p_valor,valor_original=p_valor,desconto_aplicado=0
 WHERE escola_id=p_escola_id AND id=ANY(v_ids) AND status IN ('pendente','atrasado') AND valor_pago_total=0;
 GET DIAGNOSTICS v_changed=ROW_COUNT;
 IF v_changed<>v_count OR EXISTS(SELECT 1 FROM public.mensalidades b WHERE b.escola_id=p_escola_id AND b.id=ANY(v_ids)
   AND (b.valor IS DISTINCT FROM p_valor OR b.valor_previsto IS DISTINCT FROM p_valor OR b.valor_original IS DISTINCT FROM p_valor
    OR b.valor_pago_total IS DISTINCT FROM 0 OR b.status NOT IN ('pendente','atrasado')))
 THEN RAISE EXCEPTION 'A integridade dos títulos mudou; operação revertida.'; END IF;
 ELSE v_changed:=0; END IF;
 FOR v_item IN SELECT value FROM jsonb_array_elements(v_generate) LOOP
   IF (v_item->>'data_inicio_financeiro') IS NULL THEN
     UPDATE public.matriculas SET data_inicio_financeiro=p_inicio_financeiro,updated_at=now()
       WHERE id=(v_item->>'id')::uuid AND escola_id=p_escola_id AND session_id=p_session_id
       AND import_id IS NOT NULL AND data_inicio_financeiro IS NULL;
     IF NOT FOUND THEN RAISE EXCEPTION 'FINANCIAL_START_CHANGED' USING ERRCODE='40001'; END IF;
     v_confirmed:=v_confirmed+1;
   END IF;
   v_generation:=financeiro.gerar_carnet_anual((v_item->>'id')::uuid,(v_item->>'inicio')::date);
   IF p_start_only THEN
     IF (v_generation->>'ok') IS DISTINCT FROM 'true' OR (p_valor>0 AND NOT EXISTS(SELECT 1 FROM public.mensalidades b
       WHERE b.escola_id=p_escola_id AND b.matricula_id=(v_item->>'id')::uuid)) OR (p_valor=0 AND EXISTS(SELECT 1 FROM public.mensalidades b WHERE b.escola_id=p_escola_id AND b.matricula_id=(v_item->>'id')::uuid))
       OR EXISTS(SELECT 1 FROM public.mensalidades b WHERE b.escola_id=p_escola_id AND b.matricula_id=(v_item->>'id')::uuid
         AND (make_date(b.ano_referencia,b.mes_referencia,1)<p_inicio_financeiro OR b.tabela_id IS DISTINCT FROM v_price.id
           OR b.valor_original IS DISTINCT FROM v_price.valor_mensalidade))
     THEN RAISE EXCEPTION 'FINANCIAL_START_GENERATION_INVALID'; END IF;
     SELECT v_generated+count(*)::int INTO v_generated FROM public.mensalidades b
       WHERE b.escola_id=p_escola_id AND b.matricula_id=(v_item->>'id')::uuid;
   ELSE v_generated:=v_generated+coalesce((v_generation->>'mensalidades')::int,0); END IF;
 END LOOP;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details,before,after)
 VALUES(p_escola_id,auth.uid(),CASE WHEN p_start_only THEN 'INICIO_COBRANCA_CONFIRMADO' ELSE 'PROPINA_REAPLICADA' END,'financeiro_tabelas',v_price.id::text,'financeiro',
  jsonb_build_object('session_id',p_session_id,'scope',p_scope,'motivo',p_motivo,'titulos',v_ids,'protegidos',v_total-v_count,'delta',v_delta,'inicio_financeiro_confirmado',p_inicio_financeiro,'curso_id',v_course,'classe_id',v_class,'matriculas_confirmadas',v_confirmed,'matriculas_geracao',jsonb_array_length(v_generate),'titulos_gerados',v_generated,'geracao_protegida',v_pending),
  jsonb_build_object('valor_mensalidade',v_price.valor_mensalidade),jsonb_build_object('valor_mensalidade',p_valor));
 RETURN jsonb_build_object('ok',true,'updated',v_changed,'protected',v_total-v_count,'new_price',p_valor,'delta',v_delta,'generated',v_generated,'generation_protected',v_pending,'start_only',p_start_only,'confirmed_enrollments',v_confirmed);
END;
$function$;
REVOKE ALL ON FUNCTION public.financeiro_reaplicar_preco_v1(uuid,uuid,uuid,numeric,text,text,text,date,boolean,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.financeiro_reaplicar_preco_v1(uuid,uuid,uuid,numeric,text,text,text,date,boolean,uuid,uuid) TO authenticated;
CREATE OR REPLACE FUNCTION public.financeiro_reaplicar_preco_v1(p_escola_id uuid,p_session_id uuid,p_tabela_id uuid,p_valor numeric,p_scope text,p_confirmacao text,p_motivo text,p_inicio_financeiro date)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=''
AS $$ SELECT public.financeiro_reaplicar_preco_v1(p_escola_id,p_session_id,p_tabela_id,p_valor,p_scope,p_confirmacao,p_motivo,p_inicio_financeiro,false,NULL::uuid,NULL::uuid) $$;
REVOKE ALL ON FUNCTION public.financeiro_reaplicar_preco_v1(uuid,uuid,uuid,numeric,text,text,text,date) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.financeiro_reaplicar_preco_v1(uuid,uuid,uuid,numeric,text,text,text,date) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
