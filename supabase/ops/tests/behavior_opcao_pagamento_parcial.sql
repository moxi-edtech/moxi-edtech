\set ON_ERROR_STOP on
CREATE FUNCTION public.aceitar(v boolean) RETURNS void LANGUAGE sql AS $$
 INSERT INTO public.configuracoes_financeiro(escola_id,aceita_pagamento_parcial) VALUES(public.current_tenant_escola_id(),v)
 ON CONFLICT(escola_id) DO UPDATE SET aceita_pagamento_parcial=EXCLUDED.aceita_pagamento_parcial $$;
CREATE FUNCTION public.recusa(mes int,valor numeric,texto text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 BEGIN PERFORM public.receber(mes,valor,'recusa'); EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM LIKE texto,SQLERRM; RETURN; END;
 ASSERT false,'devia recusar';
END $$;
SELECT set_config('t.user','10000000-0000-4000-8000-000000000001',false),set_config('t.escola','20000000-0000-4000-8000-000000000001',false),set_config('t.papel','financeiro',false);

-- Nasce desligada: só entra o valor completo, com ou sem linha de configuração, sozinho ou em lote.
BEGIN;
DO $$ DECLARE v jsonb; v_msg text; BEGIN
 ASSERT (SELECT NOT bool_or(aceita_pagamento_parcial) FROM public.configuracoes_financeiro);
 PERFORM public.recusa(1,4000,'Esta escola só recebe o valor completo%');
 DELETE FROM public.configuracoes_financeiro;
 PERFORM public.recusa(1,9999,'Esta escola só recebe o valor completo%');
 BEGIN
  v:=public.financeiro_registrar_pagamentos_secretaria_batch(public.current_tenant_escola_id(),(public.propina(1)).aluno_id,
   jsonb_build_array(jsonb_build_object('id',(public.propina(1)).id,'tipo','mensalidade','nome','Setembro','preco',10000),
    jsonb_build_object('id',(public.propina(2)).id,'tipo','mensalidade','nome','Outubro','preco',5000)),'cash','lote');
  ASSERT v->'ok'='false'::jsonb,v::text;
 EXCEPTION WHEN raise_exception THEN v_msg:=SQLERRM; ASSERT v_msg LIKE 'Esta escola só recebe%',v_msg; END;
 -- Nada fica a meio: nem o mês completo do lote recusado.
 ASSERT (SELECT count(*)=0 FROM public.pagamentos);
 ASSERT (public.propina(1)).status='pendente';
 PERFORM public.receber(1,10000,'a'); ASSERT (public.propina(1)).status='pago';
END $$;
ROLLBACK;

-- Ligada, recebe em partes. Desligada a meio, só aceita tudo o que falta.
BEGIN;
DO $$ BEGIN
 PERFORM public.aceitar(true);
 PERFORM public.receber(1,4000,'a'); ASSERT (public.propina(1)).status='pago_parcial';
 PERFORM public.aceitar(false);
 PERFORM public.recusa(1,1000,'Esta escola só recebe%');
 PERFORM public.receber(1,6000,'b'); ASSERT (public.propina(1)).status='pago' AND (public.propina(1)).valor_pago_total=10000;
END $$;
ROLLBACK;

-- Uma transferência de valor menor não se confirma com a opção desligada.
BEGIN;
DO $$ DECLARE p uuid; BEGIN
 p:=public.receber(1,1000,'t','transfer');
 BEGIN PERFORM public.financeiro_settle_pagamento(public.current_tenant_escola_id(),p); ASSERT false;
 EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM LIKE 'Esta escola só recebe%',SQLERRM; END;
END $$;
ROLLBACK;

-- A opção de uma escola não vale para outra, e quem emite documentos fiscais continua a precisar da factura.
BEGIN;
DO $$ BEGIN
 PERFORM public.aceitar(true);
 PERFORM set_config('t.escola','20000000-0000-4000-8000-000000000002',true);
 PERFORM public.recusa(1,4000,'Esta escola só recebe%');
 PERFORM public.aceitar(true);
 PERFORM public.recusa(1,4000,'%FT/ND%');
END $$;
ROLLBACK;

-- Só quem gere o dinheiro muda a opção; os outros continuam a gravar o resto.
BEGIN;
DO $$ DECLARE papel text; BEGIN
 FOREACH papel IN ARRAY ARRAY['secretaria','professor','aluno'] LOOP
  PERFORM set_config('t.papel',papel,true);
  BEGIN PERFORM public.aceitar(true); ASSERT false,papel; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  UPDATE public.configuracoes_financeiro SET dia_vencimento_padrao=12;
 END LOOP;
 DELETE FROM public.configuracoes_financeiro;
 BEGIN PERFORM public.aceitar(true); ASSERT false; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM public.aceitar(false);
 PERFORM set_config('t.papel','admin_financeiro',true); PERFORM public.aceitar(true);
 ASSERT (SELECT aceita_pagamento_parcial FROM public.configuracoes_financeiro);
END $$;
ROLLBACK;
DO $$ BEGIN ASSERT NOT has_function_privilege('authenticated','internal.guard_aceita_pagamento_parcial()','EXECUTE'); END $$;
