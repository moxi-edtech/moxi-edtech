\set ON_ERROR_STOP on
CREATE FUNCTION public.receber(mes int,valor numeric,chave text,metodo public.pagamento_metodo DEFAULT 'cash') RETURNS uuid LANGUAGE sql AS $$
 SELECT (public.financeiro_registrar_pagamento_secretaria(public.current_tenant_escola_id(),('4'||substr(public.current_tenant_escola_id()::text,2))::uuid,
  (mes::text||'0'||substr(public.current_tenant_escola_id()::text,3))::uuid,valor,metodo,'REF','prova',NULL,jsonb_build_object('idempotency_key',chave))).id $$;
CREATE FUNCTION public.propina(mes int) RETURNS public.mensalidades LANGUAGE sql AS $$
 SELECT * FROM public.mensalidades WHERE id=(mes::text||'0'||substr(public.current_tenant_escola_id()::text,3))::uuid $$;
CREATE FUNCTION public.recibo(mes int) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE r jsonb; BEGIN r:=public.emitir_recibo((public.propina(mes)).id); ASSERT r->'ok'='true'::jsonb,r::text;
 RETURN (SELECT dados_snapshot||jsonb_build_object('doc',id,'preso',mensalidade_id) FROM public.documentos_emitidos WHERE id=(r->>'doc_id')::uuid); END $$;
SELECT set_config('t.user','10000000-0000-4000-8000-000000000001',false),set_config('t.escola','20000000-0000-4000-8000-000000000001',false),set_config('t.papel','financeiro',false);

-- Parte, outra parte e o resto, cada uma com o seu recibo.
BEGIN;
DO $$ DECLARE r1 jsonb; r2 jsonb; r3 jsonb; p1 uuid; BEGIN
 p1:=public.receber(1,4000,'a');
 ASSERT (public.propina(1)).status='pago_parcial' AND (public.propina(1)).valor_pago_total=4000;
 ASSERT (SELECT total FROM public.vw_mensalidades_operacional_status_ano_ativo WHERE escola_id=public.current_tenant_escola_id() AND status_operacional='inadimplente')=3;
 r1:=public.recibo(1);
 ASSERT (r1->>'valor_pago')::numeric=4000 AND (r1->>'em_falta')::numeric=6000 AND r1->>'preso' IS NULL AND r1->'itens_pagamento'->0->>'descricao' LIKE '%(parte)',r1::text;
 ASSERT public.recibo(1)->>'doc'=r1->>'doc','pedir outra vez devolve o mesmo';
 -- O mês seguinte espera pelo resto deste.
 BEGIN PERFORM public.receber(2,10000,'x'); ASSERT false; EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM LIKE 'Regularize primeiro%',SQLERRM; END;
 -- Nunca se recebe mais do que falta.
 BEGIN PERFORM public.receber(1,6001,'y'); ASSERT false; EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM LIKE '%excede%',SQLERRM; END;
 -- Transferência por confirmar não mexe no que falta; confirmada, conta.
 PERFORM public.financeiro_settle_pagamento(public.current_tenant_escola_id(),public.receber(1,1000,'b','transfer'));
 UPDATE public.pagamentos SET settled_at=settled_at+interval '1 minute' WHERE idempotency_key='b';
 PERFORM public.receber(1,5000,'c'); UPDATE public.pagamentos SET settled_at=settled_at+interval '2 minutes' WHERE idempotency_key='c';
 ASSERT (public.propina(1)).status='pago' AND (public.propina(1)).valor_pago_total=10000;
 r3:=public.recibo(1);
 ASSERT (r3->>'valor_pago')::numeric=5000 AND (r3->>'em_falta')::numeric=0 AND r3->'itens_pagamento'->0->>'descricao' LIKE '%(restante)',r3::text;
 -- A segunda parte não tinha pedido recibo: ficou com ele agora. Três recibos somam o que se recebeu.
 ASSERT (SELECT count(*)=3 AND sum((dados_snapshot->>'valor_pago')::numeric)=10000 FROM public.documentos_emitidos);
 -- Anular a primeira parte anula só o recibo dela e reabre a dívida.
 PERFORM set_config('t.papel','admin_financeiro',true);
 PERFORM public.reverter_pagamento_realizado(p1,'engano','rev');
 ASSERT (public.propina(1)).status='pago_parcial' AND (public.propina(1)).valor_pago_total=6000;
 ASSERT (SELECT count(*)=1 AND bool_and(id::text=r1->>'doc') FROM public.documentos_emitidos WHERE revoked_at IS NOT NULL);
 ASSERT public.recibo(1)->>'doc'=r3->>'doc';
 PERFORM public.receber(1,4000,'d'); UPDATE public.pagamentos SET settled_at=settled_at+interval '3 minutes' WHERE idempotency_key='d';
 ASSERT (public.recibo(1)->>'valor_pago')::numeric=4000 AND (public.propina(1)).status='pago';
END $$;
ROLLBACK;

-- Paga de uma vez: o recibo é o de sempre.
BEGIN;
DO $$ DECLARE r jsonb; BEGIN
 PERFORM public.receber(1,10000,'a'); r:=public.recibo(1);
 ASSERT (r->>'valor_pago')::numeric=10000 AND (r->>'preso')::uuid=(public.propina(1)).id AND NOT r ? 'em_falta',r::text;
END $$;
ROLLBACK;

-- Três meses escolhidos e dinheiro para dois e meio: um recibo, o último mês fica em parte e recebe-se o resto depois.
BEGIN;
DO $$ DECLARE r jsonb; v jsonb; BEGIN
 v:=public.financeiro_registrar_pagamentos_secretaria_batch(public.current_tenant_escola_id(),(public.propina(1)).aluno_id,
  (SELECT jsonb_agg(jsonb_build_object('id',(public.propina(m)).id,'tipo','mensalidade','nome','Mês '||m,'preco',CASE m WHEN 3 THEN 5000 ELSE 10000 END) ORDER BY m) FROM generate_series(1,3) m),'cash','lote');
 ASSERT v->'ok'='true'::jsonb,v::text;
 ASSERT (public.propina(2)).status='pago' AND (public.propina(3)).status='pago_parcial';
 r:=public.recibo(3);
 ASSERT (r->>'valor_pago')::numeric=25000 AND r->>'preso' IS NULL AND jsonb_array_length(r->'itens_pagamento')=3,r::text;
 PERFORM public.receber(3,5000,'resto'); UPDATE public.pagamentos SET settled_at=settled_at+interval '1 minute' WHERE idempotency_key='resto';
 r:=public.recibo(3);
 ASSERT (public.propina(3)).status='pago' AND (r->>'valor_pago')::numeric=5000 AND (r->>'em_falta')::numeric=0,r::text;
 ASSERT (SELECT count(*)=2 AND sum((dados_snapshot->>'valor_pago')::numeric)=30000 FROM public.documentos_emitidos);
END $$;
ROLLBACK;

-- O resto de um mês e o mês seguinte no mesmo recebimento, por qualquer ordem.
BEGIN;
DO $$ DECLARE v jsonb; r jsonb; BEGIN
 PERFORM public.receber(1,4000,'a'); PERFORM public.recibo(1);
 UPDATE public.pagamentos SET settled_at=settled_at-interval '1 minute',created_at=created_at-interval '1 minute';
 v:=public.financeiro_registrar_pagamentos_secretaria_batch(public.current_tenant_escola_id(),(public.propina(1)).aluno_id,
  jsonb_build_array(jsonb_build_object('id',(public.propina(2)).id,'tipo','mensalidade','nome','Outubro','preco',10000),
   jsonb_build_object('id',(public.propina(1)).id,'tipo','mensalidade','nome','Setembro','preco',6000)),'cash','lote');
 ASSERT v->'ok'='true'::jsonb,v::text;
 r:=public.recibo(1); ASSERT (r->>'valor_pago')::numeric=16000,r::text;
 ASSERT public.recibo(2)->>'doc'=r->>'doc';
 ASSERT (SELECT count(*)=2 AND sum((dados_snapshot->>'valor_pago')::numeric)=20000 FROM public.documentos_emitidos);
END $$;
ROLLBACK;

-- Escola que emite documentos fiscais: continua a precisar da factura antes de receber em partes.
BEGIN;
DO $$ BEGIN
 PERFORM set_config('t.escola','20000000-0000-4000-8000-000000000002',true);
 BEGIN PERFORM public.receber(1,4000,'f'); ASSERT false; EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM LIKE '%FT/ND%',SQLERRM; END;
 PERFORM public.receber(1,10000,'g'); ASSERT (public.propina(1)).status='pago';
END $$;
ROLLBACK;

-- Mês antigo pago duas vezes, com um recibo que não identifica os pagamentos: nunca nasce outro recibo.
BEGIN;
DO $$ DECLARE r jsonb; BEGIN
 PERFORM public.receber(1,4000,'a'); PERFORM public.receber(1,6000,'b');
 INSERT INTO public.documentos_emitidos(escola_id,aluno_id,mensalidade_id,tipo,dados_snapshot,created_at)
  SELECT escola_id,aluno_id,id,'recibo','{"valor_pago":5000,"itens_pagamento":[{"descricao":"Propina","valor":5000}]}',now()-interval '1 day' FROM public.propina(1);
 r:=public.emitir_recibo((public.propina(1)).id);
 ASSERT r->>'erro'='RECIBO_HISTORICO_REQUER_REVISAO',r::text;
 ASSERT (SELECT count(*)=1 FROM public.documentos_emitidos);
END $$;
ROLLBACK;

-- Só a função pública se pode chamar.
DO $$ BEGIN
 ASSERT has_function_privilege('authenticated','public.emitir_recibo(uuid)','EXECUTE') AND NOT has_function_privilege('anon','public.emitir_recibo(uuid)','EXECUTE');
 ASSERT NOT has_function_privilege('authenticated','internal.recibo_parcela_propina_v1(uuid,uuid)','EXECUTE') AND NOT has_function_privilege('service_role','internal.recibo_parcela_propina_v1(uuid,uuid)','EXECUTE');
 ASSERT (SELECT prosrc LIKE '%''pago_parcial'')%' FROM pg_proc WHERE proname='aluno_confirmar_rematricula');
 ASSERT (SELECT prosrc LIKE '%valor_pago_total%' FROM pg_proc WHERE proname='conciliar_transacoes_auto_match');
END $$;
