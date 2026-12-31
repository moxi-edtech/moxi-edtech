-- Disposable PG17 only; run by fiscal_module_pg17_run.sh after the main assertions.
-- Every way a payment is born must lead to one catalogue entry, or to a visible hold.
-- Counter carts, documents at the counter and the sale route are covered end to end, through
-- the real HTTP handlers, in fiscal-module-sources-pg.spec.ts.
\set ON_ERROR_STOP 1
SET lock_timeout='10s';
SET statement_timeout='30s';
\set s '10000000-0000-4000-8000-00000000000c'
\set st '30000000-0000-4000-8000-0000000000c1'
\set mat '40000000-0000-4000-8000-0000000000c1'
INSERT INTO public.fiscal_empresas(id,nome,nif,status) VALUES('20000000-0000-4000-8000-00000000000c','Empresa C','500000003','active');
INSERT INTO public.fiscal_escola_bindings(escola_id,empresa_id,is_primary,effective_from) VALUES(:'s','20000000-0000-4000-8000-00000000000c',true,current_date-10);
INSERT INTO public.fiscal_provider_connections(empresa_id,provider_code,environment,status) VALUES('20000000-0000-4000-8000-00000000000c','mock','sandbox','active');
INSERT INTO public.test_roles VALUES('00000000-0000-4000-8000-0000000000d1',:'s','financeiro',NULL),('00000000-0000-4000-8000-0000000000d2',:'s','professor',NULL);
INSERT INTO public.alunos VALUES(:'st',:'s',NULL,NULL),('30000000-0000-4000-8000-0000000000c2',:'s',NULL,NULL);
INSERT INTO public.matriculas(id,escola_id,aluno_id,ano_letivo,turma_id) VALUES(:'mat',:'s',:'st',2027,NULL),('40000000-0000-4000-8000-0000000000c2',:'s','30000000-0000-4000-8000-0000000000c2',2027,NULL);
INSERT INTO public.servicos_escola(id,escola_id,codigo,nome,valor_base) VALUES
 ('70000000-0000-4000-8000-0000000000c1',:'s','DOC_BOLETIM_TRIMESTRAL','Boletim com notas',500),
 ('70000000-0000-4000-8000-0000000000c2',:'s','DOC_CERTIFICADO_HABILITACOES','Certificado',2000),
 ('70000000-0000-4000-8000-0000000000c3',:'s','DOC_DECLARACAO_NOTAS','Declaração com notas',1000);
SELECT public.t_as('00000000-0000-4000-8000-0000000000a1');
SELECT public.fiscal_module_command_sandbox(:'s',gen_random_uuid(),'entitlement_set',
  jsonb_build_object('status','active','contract_reference','CTR-C','valid_from',current_date-1,'expected_revision',0),'Contrato de teste');

CREATE FUNCTION public.t_key(p uuid) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce((SELECT service_key FROM public.fiscal_held_payments_sandbox WHERE payment_id=p AND closed_at IS NULL AND reason='TAX_RULE_MISSING'),
    (SELECT reason FROM public.fiscal_held_payments_sandbox WHERE payment_id=p AND closed_at IS NULL),
    (SELECT request_payload#>>'{lines,0,serviceKey}' FROM public.fiscal_operations WHERE source_id=p AND document_type='FR'),'NOTHING') $$;

-- A. Paid documents requested in the portal: proof approved by the school ---------------------
-- The ledger row is written by the production trigger, which carries no service code.
INSERT INTO public.servico_pedidos(id,escola_id,aluno_id,matricula_id,servico_escola_id,status,servico_codigo,servico_nome,valor_cobrado)
  SELECT ('71000000-0000-4000-8000-0000000000'||right(id::text,2))::uuid,escola_id,:'st',:'mat',id,'pending_payment',codigo,nome,valor_base FROM public.servicos_escola WHERE escola_id=:'s';
INSERT INTO public.pagamento_intents(id,escola_id,aluno_id,servico_pedido_id,amount,method,status,evidence_url)
  SELECT ('72000000-0000-4000-8000-0000000000'||right(id::text,2))::uuid,escola_id,aluno_id,id,valor_cobrado,'transfer','pending','proof://'||servico_codigo FROM public.servico_pedidos WHERE escola_id=:'s';
SET ROLE authenticated;
SELECT public.t_as('00000000-0000-4000-8000-0000000000d1');
SELECT public.validar_pagamento(id,true,NULL) FROM public.pagamento_intents WHERE escola_id=:'s' ORDER BY id;
SELECT public.validar_pagamento('72000000-0000-4000-8000-0000000000c1',true,NULL);
RESET ROLE;
SELECT public.t_ok((SELECT array_agg(public.t_key(p.id) ORDER BY n.id) FROM public.pagamentos p JOIN public.pagamento_intents n ON n.id=p.pagamento_intent_id WHERE p.escola_id=:'s')
  =ARRAY['servico:DOC_BOLETIM_TRIMESTRAL','servico:DOC_CERTIFICADO_HABILITACOES','servico:DOC_DECLARACAO_NOTAS'],'portal documents not identified, or paid twice');

-- B. Admission: the enrolment fee item is the enrolment itself ----------------------------------
CREATE FUNCTION public.t_pay(p_meta jsonb,p_value numeric DEFAULT 10) RETURNS uuid LANGUAGE sql AS $$
  SELECT (public.financeiro_registrar_pagamento_secretaria('10000000-0000-4000-8000-00000000000c','30000000-0000-4000-8000-0000000000c1',NULL,p_value,'cash',NULL,NULL,NULL,p_meta)).id $$;
SELECT public.t_ok(public.t_key(public.t_pay(jsonb_build_object('itens_pagamento',jsonb_build_array(jsonb_build_object('id',:'mat','codigo','SERV_MATRICULA','tipo','servico')),'parcial',true)))='servico:SERV_MATRICULA','partial enrolment fee');
SELECT jsonb_build_array(jsonb_build_object('id','70000000-0000-4000-8000-0000000000c2','tipo','servico','nome','x','preco',2000),
  jsonb_build_object('id',:'mat','tipo','servico','nome','Matrícula','preco',5000)) AS cart \gset
SELECT (public.financeiro_registrar_pagamentos_secretaria_batch(:'s',:'st',:'cart','cash','adm:1:pagamento',NULL,NULL,NULL,jsonb_build_object('origem','admissao','itens_pagamento',:'cart'::jsonb)))->>'ok' AS ok \gset
SELECT public.t_ok(:'ok'='true' AND (SELECT array_agg(public.t_key(id) ORDER BY valor_pago) FROM public.pagamentos WHERE meta->>'batch_idempotency_key'='adm:1:pagamento')
  =ARRAY['servico:DOC_CERTIFICADO_HABILITACOES','servico:SERV_MATRICULA'],'admission batch');

-- C. Nothing is guessed, and a malformed or foreign reference never blocks the payment -----------
SELECT public.t_ok(public.t_key(public.t_pay(m))='SERVICE_UNIDENTIFIED',n) FROM (VALUES
  ('no reference','{}'::jsonb),
  ('code typed by a client','{"servico_codigo":"DOC_BOLETIM_TRIMESTRAL"}'),
  ('malformed ids','{"itens":[{"id":"x"}],"lancamento_id":"y","pedido_id":"z"}'),
  ('items is not a list','{"itens":{"id":"70000000-0000-4000-8000-0000000000c1"}}'),
  ('several items, no line number','{"itens":[{"id":"70000000-0000-4000-8000-0000000000c1"},{"id":"70000000-0000-4000-8000-0000000000c2"}]}'),
  ('line outside the cart','{"batch_index":"9","itens":[{"id":"70000000-0000-4000-8000-0000000000c1"}]}'),
  ('service of another school','{"itens":[{"id":"70000000-0000-4000-8000-000000000001"}]}'),
  ('enrolment of another student','{"itens":[{"id":"40000000-0000-4000-8000-0000000000c2"}]}'),
  ('unknown line must not borrow the shared request','{"itens":[{"id":"99999999-0000-4000-8000-000000000000"}],"pedido_id":"71000000-0000-4000-8000-0000000000c1"}')
) AS x(n,m);
SELECT public.t_ok(public.t_key(public.t_pay('{"pedido_id":"71000000-0000-4000-8000-0000000000c2"}'))='servico:DOC_CERTIFICADO_HABILITACOES','request without a cart');

-- D. Item sales: one writer, one payment, exact stock ------------------------------------------
INSERT INTO public.financeiro_itens(id,escola_id,nome,categoria,preco,controla_estoque,estoque_atual) VALUES
 ('73000000-0000-4000-8000-0000000000c1',:'s','Camisola','uniforme',57,true,5),('73000000-0000-4000-8000-0000000000aa','10000000-0000-4000-8000-00000000000a','Outra escola','outros',1,false,0);
CREATE FUNCTION public.t_sale(k text,q int,total numeric,m public.pagamento_metodo DEFAULT 'cash',ref text DEFAULT NULL,proof text DEFAULT NULL,item uuid DEFAULT '73000000-0000-4000-8000-0000000000c1',student uuid DEFAULT '30000000-0000-4000-8000-0000000000c2')
RETURNS jsonb LANGUAGE sql AS $$ SELECT public.registrar_venda_avulsa('10000000-0000-4000-8000-00000000000c',student,item,q,0,total,m,k,ref,proof) $$;
CREATE FUNCTION public.t_stock() RETURNS int LANGUAGE sql AS $$ SELECT estoque_atual FROM public.financeiro_itens WHERE id='73000000-0000-4000-8000-0000000000c1' $$;
-- Balance the family sees: charges minus payments in the student's ledger.
CREATE FUNCTION public.t_debt() RETURNS numeric LANGUAGE sql AS $$ SELECT coalesce(sum(CASE tipo WHEN 'debito' THEN valor ELSE -valor END),0) FROM public.financeiro_ledger WHERE aluno_id='30000000-0000-4000-8000-0000000000c2' $$;
SELECT public.t_ok(NOT has_function_privilege('anon',o,'EXECUTE') AND NOT has_function_privilege('service_role',o,'EXECUTE') AND has_function_privilege('authenticated',o,'EXECUTE'),'sale grants')
  FROM (SELECT oid AS o FROM pg_proc WHERE proname='registrar_venda_avulsa') f;
SELECT public.t_ok((SELECT count(*)=1 FROM pg_proc WHERE proname='registrar_venda_avulsa'),'a second sale writer exists');
SET ROLE authenticated;
SELECT public.t_as('00000000-0000-4000-8000-0000000000d2');
SELECT public.t_fails($q$SELECT public.t_sale('sale-0001',1,57)$q$,'SALE_FORBIDDEN','teacher sells');
SELECT public.t_as('00000000-0000-4000-8000-0000000000b1');
SELECT public.t_fails($q$SELECT public.t_sale('sale-0001',1,57)$q$,'SALE_FORBIDDEN','other school sells');
SELECT public.t_as('00000000-0000-4000-8000-0000000000d1');
SELECT public.t_fails($q$SELECT public.t_sale('sale-0001',1,57,'cash',NULL,NULL,'73000000-0000-4000-8000-0000000000aa')$q$,'SALE_ITEM_NOT_FOUND','item of another school');
SELECT public.t_fails($q$SELECT public.t_sale('sale-0001',1,57,'cash',NULL,NULL,'73000000-0000-4000-8000-0000000000c1','30000000-0000-4000-8000-000000000001')$q$,'SALE_STUDENT_NOT_FOUND','student of another school');
SELECT public.t_fails($q$SELECT public.t_sale('sale-0001',1,10)$q$,'SALE_PRICE_CHANGED','price chosen by the client');
SELECT public.t_fails($q$SELECT public.t_sale('sale-0001',6,342)$q$,'SALE_OUT_OF_STOCK','oversold');
SELECT public.t_fails($q$SELECT public.t_sale('sale-0001',1,57,'tpa')$q$,'reference_required_for_tpa','card without reference');
SELECT public.t_fails($q$SELECT public.t_sale('sale-0001',1,57,'transfer')$q$,'evidence_required_for_transfer','transfer without proof');
RESET ROLE;
SELECT public.t_ok(public.t_stock()=5 AND public.t_debt()=0 AND NOT EXISTS(SELECT 1 FROM public.financeiro_lancamentos WHERE escola_id=:'s'),'a refused sale left something behind');

SET ROLE authenticated;
SELECT public.t_sale('sale-0001',2,114) AS sale \gset
SELECT public.t_sale('sale-0001',2,114) AS again \gset
SELECT public.t_fails($q$SELECT public.t_sale('sale-0001',1,57)$q$,'SALE_REPLAY_CONFLICT','key reused for another sale');
SELECT public.t_fails($q$SELECT public.t_sale('sale-0001',2,114,NULL)$q$,'SALE_REPLAY_CONFLICT','paid sale replayed as unpaid');
RESET ROLE;
SELECT :'sale'::jsonb->>'pagamento_id' AS sale_pay,:'sale'::jsonb->>'lancamento_id' AS sale_id \gset
SELECT public.t_ok(:'again'::jsonb->>'pagamento_id'=:'sale_pay' AND (:'again'::jsonb->>'replayed')::boolean AND public.t_stock()=3,'retry sold twice');
SELECT public.t_ok((SELECT count(*)=1 AND sum(valor_pago)=114 FROM public.pagamentos WHERE meta->>'lancamento_id'=:'sale_id' AND status='settled')
  AND (SELECT status='pago' AND data_pagamento IS NOT NULL FROM public.financeiro_lancamentos WHERE id=:'sale_id') AND public.t_debt()=0,'cash sale: payment, charge and ledger disagree');
SELECT public.t_ok(public.t_key(:'sale_pay')='artigo:73000000-0000-4000-8000-0000000000c1','sale not identified');

-- With a rule: exact tax document, and its credit note once reversed.
SET ROLE authenticated; SELECT public.t_as('00000000-0000-4000-8000-0000000000a1');
SELECT public.t_ok((SELECT count(*)=6 FROM jsonb_array_elements(public.fiscal_module_read_sandbox(:'s',current_date,current_date)->'services')),'catalogue offered to the Super Admin');
SELECT public.fiscal_module_command_sandbox(:'s',gen_random_uuid(),'tax_rule_publish',jsonb_build_object('service_key','artigo:73000000-0000-4000-8000-0000000000c1',
  'tax_rate','14','legal_basis','Fixture QA','evidence_reference','fixture://iva','effective_from',current_date-1),'Classificação QA');
SELECT public.fiscal_module_command_sandbox(:'s',gen_random_uuid(),'held_release',jsonb_build_object('payment_id',:'sale_pay'),'Regra publicada');
RESET ROLE;
SELECT public.t_ok((SELECT request_payload->>'expectedTotal'='114.00' AND request_payload->>'expectedTax'='14.00' AND request_payload#>>'{lines,0,description}'='2 x Camisola'
  FROM public.fiscal_operations WHERE source_id=:'sale_pay'),'sale document');

-- Card: nothing is paid or documented until it is confirmed.
SET ROLE authenticated; SELECT public.t_as('00000000-0000-4000-8000-0000000000d1');
SELECT x->>'pagamento_id' AS card,x->>'lancamento_id' AS card_sale FROM (SELECT public.t_sale('sale-0002',1,57,'tpa','TPA-1') AS x) q \gset
RESET ROLE;
SELECT public.t_ok(public.t_key(:'card')='NOTHING' AND public.t_stock()=2 AND public.t_debt()=57 AND (SELECT status='pendente' FROM public.financeiro_lancamentos WHERE id=:'card_sale'),'unconfirmed card sale');
SET ROLE authenticated;
SELECT public.financeiro_settle_pagamento(:'s',:'card','{}');
RESET ROLE;
SELECT public.t_ok(public.t_key(:'card')='artigo:73000000-0000-4000-8000-0000000000c1' AND public.t_debt()=0 AND (SELECT status='pago' FROM public.financeiro_lancamentos WHERE id=:'card_sale'),'confirmed card sale');
SET ROLE authenticated;
SELECT public.reverter_pagamento_realizado(:'card','Devolução do artigo');
SELECT x->>'pagamento_id' IS NULL AS unpaid,x->>'lancamento_id' AS owed FROM (SELECT public.t_sale('sale-0003',1,57,NULL) AS x) q \gset
RESET ROLE;
SELECT public.t_ok((SELECT status='voided' FROM public.pagamentos WHERE id=:'card') AND NOT EXISTS(SELECT 1 FROM public.fiscal_operations o JOIN public.fiscal_operation_processing pr ON pr.operation_id=o.id
  WHERE o.source_id=:'card' AND pr.status IN ('queued','retry')),'reversed sale still going to the provider');
SELECT public.t_ok(public.t_debt()=114,'reversed sale (57) plus unpaid sale (57) must both be owed');
-- Delivered, not paid: a debt, no payment, no document.
SELECT public.t_ok(:'unpaid' AND public.t_stock()=1 AND (SELECT status='pendente' FROM public.financeiro_lancamentos WHERE id=:'owed')
  AND NOT EXISTS(SELECT 1 FROM public.pagamentos WHERE meta->>'lancamento_id'=:'owed'),'sale on credit');
-- A forged link does not mark somebody else's sale as paid.
SELECT public.t_as('00000000-0000-4000-8000-0000000000d1');
SELECT public.t_ok(public.t_key(public.t_pay(jsonb_build_object('lancamento_id',:'owed'),57))='SERVICE_UNIDENTIFIED'
  AND (SELECT status='pendente' FROM public.financeiro_lancamentos WHERE id=:'owed'),'sale of another student paid by link');
