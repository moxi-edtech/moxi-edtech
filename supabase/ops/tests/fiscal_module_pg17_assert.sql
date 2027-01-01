-- Disposable PG17 only; run through fiscal_module_pg17_run.sh.
\set ON_ERROR_STOP 1
SET lock_timeout='10s';
SET statement_timeout='30s';
CREATE FUNCTION public.t_as(p uuid) RETURNS void LANGUAGE sql AS $$ SELECT set_config('request.jwt.claim.sub',coalesce(p::text,''),false) $$;
CREATE FUNCTION public.t_ok(p boolean,p_msg text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF p IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAIL %',p_msg; END IF; END $$;
-- Runs a statement that must fail with this exact message.
CREATE FUNCTION public.t_fails(p_sql text,p_error text,p_msg text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE p_sql; EXCEPTION WHEN OTHERS THEN
    IF position(p_error in SQLERRM||' '||SQLSTATE)=0 THEN RAISE EXCEPTION 'FAIL %: got % %',p_msg,SQLSTATE,SQLERRM; END IF; RETURN;
  END;
  RAISE EXCEPTION 'FAIL %: accepted',p_msg;
END $$;

-- a1 super admin; b1 finance at school A; b2 finance at school B; c1 student; c2 guardian; c3 other student
INSERT INTO public.escolas VALUES('10000000-0000-4000-8000-00000000000a'),('10000000-0000-4000-8000-00000000000b'),('10000000-0000-4000-8000-00000000000c');
INSERT INTO public.test_roles VALUES
 ('00000000-0000-4000-8000-0000000000a1',NULL,'super_admin',NULL),
 ('00000000-0000-4000-8000-0000000000b1','10000000-0000-4000-8000-00000000000a','financeiro',NULL),
 ('00000000-0000-4000-8000-0000000000b2','10000000-0000-4000-8000-00000000000b','financeiro',NULL),
 ('00000000-0000-4000-8000-0000000000c1','10000000-0000-4000-8000-00000000000a','aluno',NULL),
 ('00000000-0000-4000-8000-0000000000c2','10000000-0000-4000-8000-00000000000a','encarregado',NULL),
 ('00000000-0000-4000-8000-0000000000c3','10000000-0000-4000-8000-00000000000a','aluno',NULL);
INSERT INTO public.fiscal_empresas(id,nome,nif,status) VALUES
 ('20000000-0000-4000-8000-00000000000a','Empresa A','500000001','active'),('20000000-0000-4000-8000-00000000000b','Empresa B','500000002','active');
INSERT INTO public.fiscal_escola_bindings(escola_id,empresa_id,is_primary,effective_from) VALUES
 ('10000000-0000-4000-8000-00000000000a','20000000-0000-4000-8000-00000000000a',true,current_date-400),
 ('10000000-0000-4000-8000-00000000000b','20000000-0000-4000-8000-00000000000b',true,current_date-400);
INSERT INTO public.alunos VALUES
 ('30000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-00000000000a','00000000-0000-4000-8000-0000000000c1',NULL),
 ('30000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-00000000000a','00000000-0000-4000-8000-0000000000c3',NULL),
 ('30000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-00000000000b',NULL,NULL);
INSERT INTO public.encarregados VALUES('31000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-00000000000a','guardian@example.invalid');
INSERT INTO public.aluno_encarregados VALUES('10000000-0000-4000-8000-00000000000a','30000000-0000-4000-8000-000000000001','31000000-0000-4000-8000-000000000001');
INSERT INTO public.matriculas(id,escola_id,aluno_id,ano_letivo,turma_id) VALUES('40000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-00000000000a','30000000-0000-4000-8000-000000000001',2027,NULL);
INSERT INTO public.servicos_escola(id,escola_id,codigo,nome,valor_base) VALUES('70000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-00000000000a','UNIFORME','Uniforme',100);
INSERT INTO public.anos_letivos VALUES(gen_random_uuid(),'10000000-0000-4000-8000-00000000000a',2027,true,'2027-01-01');
INSERT INTO public.mensalidades(id,escola_id,aluno_id,matricula_id,ano_letivo,ano_referencia,mes_referencia,data_vencimento,valor,valor_previsto)
 SELECT ('60000000-0000-4000-8000-0000000000'||lpad(i::text,2,'0'))::uuid,'10000000-0000-4000-8000-00000000000a','30000000-0000-4000-8000-000000000001',
  '40000000-0000-4000-8000-000000000001','2027',2027,i,make_date(2027,i,5),15000,15000 FROM generate_series(1,12) i;

-- 1. Privileges: nothing is reachable except the intended functions -------------------------
DO $$
DECLARE r text; t text; f record;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    FOREACH t IN ARRAY ARRAY['fiscal_school_entitlements_sandbox','fiscal_tax_rules_sandbox','fiscal_held_payments_sandbox',
      'fiscal_module_decisions_sandbox','fiscal_external_documents_sandbox','fiscal_credit_notes_sandbox'] LOOP
      PERFORM public.t_ok(NOT has_table_privilege(r,'public.'||t,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE'),r||' can touch '||t);
    END LOOP;
  END LOOP;
  FOR f IN SELECT p.oid,p.proname FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname IN (
      'fiscal_native_issuer_guard_sandbox','fiscal_external_issuer_lock_sandbox','fiscal_school_entitled_sandbox','fiscal_operation_entitlement_guard_sandbox',
      'fiscal_payment_admit_sandbox','fiscal_service_catalog_sandbox','fiscal_payment_service_sandbox','fiscal_module_command_sandbox','fiscal_external_document_record_sandbox','fiscal_credit_note_advance_one_sandbox',
      'fiscal_payment_void_sandbox','fiscal_credit_notes_advance_sandbox','fiscal_module_read_sandbox','fiscal_portal_documents_sandbox','fiscal_saft_external_issuers_sandbox',
      'fiscal_school_active_sandbox','fiscal_portal_document_source_sandbox','fiscal_receipt_documents_sandbox') LOOP
    PERFORM public.t_ok(NOT has_function_privilege('anon',f.oid,'EXECUTE'),'anon can call '||f.proname);
    PERFORM public.t_ok(has_function_privilege('authenticated',f.oid,'EXECUTE')=(f.proname IN ('fiscal_module_command_sandbox','fiscal_module_read_sandbox','fiscal_portal_documents_sandbox','fiscal_portal_document_source_sandbox','fiscal_receipt_documents_sandbox')),'authenticated grant '||f.proname);
    PERFORM public.t_ok(has_function_privilege('service_role',f.oid,'EXECUTE')=(f.proname IN ('fiscal_credit_notes_advance_sandbox','fiscal_saft_external_issuers_sandbox')),'service_role grant '||f.proname);
  END LOOP;
END $$;

-- 2. Payments keep working, with no fiscal effect, before anything is configured --------------
SET ROLE authenticated;
SELECT public.t_as('00000000-0000-4000-8000-0000000000b1');
SELECT id AS p0 FROM public.financeiro_registrar_pagamento_secretaria('10000000-0000-4000-8000-00000000000a','30000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000001',15000,'cash') \gset
SELECT public.t_fails($q$SELECT public.fiscal_module_read_sandbox('10000000-0000-4000-8000-00000000000a',current_date,current_date)$q$,'FISCAL_MODULE_FORBIDDEN','school finance reads control plane');
SELECT public.t_fails($q$SELECT public.fiscal_module_command_sandbox('10000000-0000-4000-8000-00000000000a',gen_random_uuid(),'entitlement_set','{"status":"active","contract_reference":"X","valid_from":"2026-01-01","expected_revision":0}','Tentativa indevida')$q$,'FISCAL_MODULE_FORBIDDEN','school grants itself the module');
RESET ROLE;
SELECT public.t_ok(NOT EXISTS(SELECT 1 FROM public.fiscal_operations),'unconfigured school produced a fiscal request');

-- School portal: no subscription, no menu/documents; exact session/school/role checked.
SELECT public.t_ok(has_function_privilege('authenticated','public.fiscal_module_school_read_sandbox(uuid,boolean)','EXECUTE'),'staff projection grant');
SELECT public.t_ok(NOT has_function_privilege('anon','public.fiscal_module_school_read_sandbox(uuid,boolean)','EXECUTE') AND NOT has_function_privilege('service_role','public.fiscal_module_school_read_sandbox(uuid,boolean)','EXECUTE'),'no anon/service projection grants');
SET ROLE authenticated; SELECT public.t_as('00000000-0000-4000-8000-0000000000b1');
SELECT public.t_ok(public.fiscal_module_school_read_sandbox('10000000-0000-4000-8000-00000000000a',true)='{"active":false}'::jsonb,'inactive school hidden');
SELECT public.t_fails($q$SELECT public.fiscal_module_school_read_sandbox('10000000-0000-4000-8000-00000000000b',true)$q$,'FISCAL_SCHOOL_FORBIDDEN','cross school denied');
RESET ROLE;

-- 3. A connection is not a subscription -------------------------------------------------------
INSERT INTO public.fiscal_provider_connections(id,empresa_id,provider_code,environment,status) VALUES
 ('50000000-0000-4000-8000-00000000000a','20000000-0000-4000-8000-00000000000a','mock','sandbox','active');
SET ROLE authenticated;
SELECT id AS p1 FROM public.financeiro_registrar_pagamento_secretaria('10000000-0000-4000-8000-00000000000a','30000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000002',15000,'cash') \gset
RESET ROLE;
SELECT public.t_ok(NOT EXISTS(SELECT 1 FROM public.fiscal_operations) AND NOT EXISTS(SELECT 1 FROM public.fiscal_held_payments_sandbox),'unsubscribed school produced a request');
SELECT public.t_fails($q$SELECT public.fiscal_provider_enqueue_sandbox('20000000-0000-4000-8000-00000000000a','50000000-0000-4000-8000-00000000000a','payment',gen_random_uuid(),'FR','direct','{}')$q$,'FISCAL_ENTITLEMENT_REQUIRED','direct enqueue without subscription');

-- 4. Subscription: optimistic revision, exact replay, conflicts -------------------------------
SET ROLE authenticated;
SELECT public.t_as('00000000-0000-4000-8000-0000000000a1');
DO $$
DECLARE s uuid:='10000000-0000-4000-8000-00000000000a'; k uuid:=gen_random_uuid(); r jsonb;
  p jsonb:=jsonb_build_object('status','active','contract_reference','CTR-1','valid_from',current_date-1,'expected_revision',0);
BEGIN
  r:=public.fiscal_module_command_sandbox(s,k,'entitlement_set',p,'Contrato assinado QA');
  PERFORM public.t_ok(r->>'revision'='1','first revision');
  PERFORM public.t_ok(public.fiscal_module_command_sandbox(s,k,'entitlement_set',p,'Contrato assinado QA')=r,'replay');
  PERFORM public.t_fails(format('SELECT public.fiscal_module_command_sandbox(%L,%L,''entitlement_set'',%L,''Outro motivo longo'')',s,k,p),'FISCAL_MODULE_REPLAY_CONFLICT','changed replay');
  PERFORM public.t_fails(format('SELECT public.fiscal_module_command_sandbox(%L,%L,''entitlement_set'',%L,''Contrato assinado QA'')',s,gen_random_uuid(),p),'FISCAL_MODULE_STALE','stale revision');
  PERFORM public.t_fails(format('SELECT public.fiscal_module_command_sandbox(%L,%L,''entitlement_set'',%L,''curto'')',s,gen_random_uuid(),p),'FISCAL_MODULE_INVALID','reason required');
  PERFORM public.t_fails(format('SELECT public.fiscal_module_command_sandbox(%L,%L,''entitlement_set'',%L,''Escola sem vínculo'')','10000000-0000-4000-8000-00000000000c',gen_random_uuid(),p),'FISCAL_MODULE_NO_BINDING','no binding');
END $$;

-- 5. No tax rule: the payment settles and is held, visibly ------------------------------------
SELECT public.t_as('00000000-0000-4000-8000-0000000000b1');
SELECT id AS p2 FROM public.financeiro_registrar_pagamento_secretaria('10000000-0000-4000-8000-00000000000a','30000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000003',15000,'cash') \gset
SELECT id AS p_nosvc FROM public.financeiro_registrar_pagamento_secretaria('10000000-0000-4000-8000-00000000000a','30000000-0000-4000-8000-000000000001',NULL,700,'cash') \gset
SELECT id AS p_svc FROM public.financeiro_registrar_pagamento_secretaria('10000000-0000-4000-8000-00000000000a','30000000-0000-4000-8000-000000000001',NULL,100,'cash',NULL,NULL,NULL,'{"itens":[{"id":"70000000-0000-4000-8000-000000000001","tipo":"servico","nome":"Nome vindo do cliente","preco":100}]}') \gset
RESET ROLE;
SELECT public.t_ok((SELECT array_agg(reason ORDER BY reason) FROM public.fiscal_held_payments_sandbox WHERE closed_at IS NULL)=ARRAY['SERVICE_UNIDENTIFIED','TAX_RULE_MISSING','TAX_RULE_MISSING'],'held reasons');
SELECT public.t_ok(NOT EXISTS(SELECT 1 FROM public.fiscal_operations),'unclassified payment was enqueued');

SET ROLE authenticated;
SELECT public.t_as('00000000-0000-4000-8000-0000000000a1');
DO $$
DECLARE s uuid:='10000000-0000-4000-8000-00000000000a'; q text:='SELECT public.fiscal_module_command_sandbox(''10000000-0000-4000-8000-00000000000a'',gen_random_uuid(),''tax_rule_publish'',%L,''Classificação QA'')';
  m21 jsonb:=jsonb_build_object('service_key','propina','tax_rate','0','exemption_code','M21','legal_basis','Fixture QA','evidence_reference','fixture://m21','effective_from',current_date-10);
BEGIN
  PERFORM public.t_fails(format(q,m21-'exemption_code'),'23514','zero tax without exemption');
  PERFORM public.t_fails(format(q,m21||'{"tax_rate":"14"}'),'23514','taxed with exemption');
  PERFORM public.t_fails(format(q,m21-'evidence_reference'),'23502','rule without evidence');
  PERFORM public.t_fails(format(q,m21||'{"service_key":"servico:INVENTADO"}'),'FISCAL_MODULE_SERVICE_UNKNOWN','service outside the school catalogue');
  PERFORM public.fiscal_module_command_sandbox(s,gen_random_uuid(),'tax_rule_publish',m21,'Classificação QA');
  PERFORM public.fiscal_module_command_sandbox(s,gen_random_uuid(),'tax_rule_publish',
    jsonb_build_object('service_key','servico:UNIFORME','tax_rate','14','legal_basis','Fixture QA','evidence_reference','fixture://iva','effective_from',current_date-10),'Classificação QA');
  PERFORM public.t_fails(format(q,m21||jsonb_build_object('effective_from',current_date)),'FISCAL_MODULE_RULE_RETROACTIVE','rewrite of a published period');
  PERFORM public.fiscal_module_command_sandbox(s,gen_random_uuid(),'tax_rule_publish',m21||jsonb_build_object('effective_from',current_date+30,'legal_basis','Fixture QA 2'),'Nova versão futura');
END $$;
-- Release uses the rule in force on the payment date; other schools' payments are out of reach.
SELECT public.fiscal_module_command_sandbox('10000000-0000-4000-8000-00000000000a',gen_random_uuid(),'held_release',jsonb_build_object('payment_id',:'p2'),'Regra publicada');
SELECT public.fiscal_module_command_sandbox('10000000-0000-4000-8000-00000000000a',gen_random_uuid(),'held_release',jsonb_build_object('payment_id',:'p_svc'),'Regra publicada');
SELECT public.t_fails(format('SELECT public.fiscal_module_command_sandbox(%L,gen_random_uuid(),''held_release'',jsonb_build_object(''payment_id'',%L),''Regra publicada'')','10000000-0000-4000-8000-00000000000a',:'p2'),'FISCAL_MODULE_NOT_HELD','second release');
SELECT public.t_fails(format('SELECT public.fiscal_module_command_sandbox(%L,gen_random_uuid(),''held_release'',jsonb_build_object(''payment_id'',%L),''Regra publicada'')','10000000-0000-4000-8000-00000000000a',:'p_nosvc'),'FISCAL_MODULE_STILL_HELD','unidentified service released');
SELECT public.t_fails(format('SELECT public.fiscal_module_command_sandbox(%L,gen_random_uuid(),''held_release'',jsonb_build_object(''payment_id'',%L),''Outra escola QA'')','10000000-0000-4000-8000-00000000000b',:'p_nosvc'),'FISCAL_MODULE_PAYMENT_SCOPE','cross-school release');
RESET ROLE;
SELECT public.t_ok((SELECT request_payload-'lines' FROM public.fiscal_operations WHERE source_id=:'p2')=
  jsonb_build_object('contractVersion','school-payment-v1','currency','AOA','issueDate',to_char(current_date,'YYYY-MM-DD'),'expectedNet','15000.00','expectedTax','0.00','expectedTotal','15000.00',
   'customer','{"name":"Consumidor final","nif":"999999999"}'::jsonb),'tuition snapshot');
SELECT public.t_ok((SELECT (l->>'taxRate',l->>'exemptionCode',l->>'unitPrice')=('0.00','M21','15000.00') FROM (SELECT request_payload->'lines'->0 l FROM public.fiscal_operations WHERE source_id=:'p2') x),'tuition line');
SELECT public.t_ok((SELECT (request_payload->>'expectedNet',request_payload->>'expectedTax',request_payload->>'expectedTotal',request_payload->'lines'->0->>'unitPrice')=('87.72','12.28','100.00','87.719298')
  AND NOT request_payload->'lines'->0 ? 'exemptionCode' FROM public.fiscal_operations WHERE source_id=:'p_svc'),'taxed service split');
-- The net price always returns to the exact amount received.
SELECT public.t_ok(bool_and(round(round(g*100/114,6)*1.14,2)=g),'gross round trip') FROM (SELECT (i*7+1)/100.0 g FROM generate_series(1,60000) i UNION ALL SELECT 99999999.99-i/100.0 FROM generate_series(0,20000) i) x;

-- 6. Every ledger channel: identified checkout, batch, and pending proof approved later --------
SET ROLE authenticated;
SELECT public.t_as('00000000-0000-4000-8000-0000000000b1');
DO $$
DECLARE s uuid:='10000000-0000-4000-8000-00000000000a'; a uuid:='30000000-0000-4000-8000-000000000001'; k uuid:='70000000-0000-4000-8000-000000000001'; r jsonb;
  buyer jsonb:='{"role":"sponsor","kind":"organization","name":"Empresa Patrocinadora","nif":"5417000001","save_default":false}';
  items jsonb:='[{"id":"60000000-0000-4000-8000-000000000004","tipo":"mensalidade","preco":15000},{"id":"60000000-0000-4000-8000-000000000005","tipo":"mensalidade","preco":15000}]';
BEGIN
  r:=public.financeiro_registrar_pagamentos_fiscal_batch_sandbox(s,a,items,'cash',k::text,k,buyer);
  PERFORM public.t_ok(r->>'ok'='true','batch');
  r:=public.financeiro_registrar_pagamentos_fiscal_batch_sandbox(s,a,items,'cash',k::text,k,buyer);
  PERFORM public.t_ok(r->>'idempotent'='true','batch replay');
  r:=public.financeiro_registrar_pagamentos_secretaria_batch(s,a,'[{"id":"60000000-0000-4000-8000-000000000006","tipo":"mensalidade","preco":15000}]','cash','plain-batch');
  PERFORM public.t_ok(r->>'ok'='true','plain batch');
END $$;
SELECT id AS p_tpa FROM public.financeiro_registrar_pagamento_secretaria('10000000-0000-4000-8000-00000000000a','30000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000007',15000,'tpa','REF-1') \gset
RESET ROLE;
SELECT public.t_ok((SELECT count(*) FROM public.fiscal_operations WHERE request_payload->'customer'->>'nif'='5417000001')=2,'identified batch');
SELECT public.t_ok(NOT EXISTS(SELECT 1 FROM public.fiscal_operations WHERE source_id=:'p_tpa'),'pending payment documented');
UPDATE public.pagamentos SET status='settled',settled_at=now() WHERE id=:'p_tpa';
UPDATE public.pagamentos SET updated_at=now() WHERE id=:'p_tpa';
SELECT public.t_ok((SELECT count(*) FROM public.fiscal_operations WHERE source_id=:'p_tpa')=1,'approval did not enqueue exactly once');

-- 7. Issue, then void with the PUBLISHED reversal function --------------------------------------
CREATE FUNCTION public.t_run(p_outcome text,p_only uuid DEFAULT NULL) RETURNS int LANGUAGE plpgsql AS $$
DECLARE l record; n int:=0;
BEGIN
  IF p_only IS NOT NULL THEN UPDATE public.fiscal_operation_processing SET next_attempt_at=now()+interval '1 day' WHERE status IN ('queued','retry','reconcile') AND operation_id<>p_only;
    UPDATE public.fiscal_operation_processing SET next_attempt_at=now() WHERE operation_id=p_only; END IF;
  FOR l IN SELECT * FROM public.fiscal_provider_claim_sandbox('t',60,50) LOOP
    IF p_outcome<>'hold' THEN PERFORM public.fiscal_provider_complete_sandbox(l.operation_id,l.fencing_token,p_outcome,
      CASE WHEN p_outcome='issued' THEN 'mock-'||l.operation_id END,CASE WHEN p_outcome='issued' THEN 'SIM/'||l.operation_id END,CASE WHEN p_outcome<>'issued' THEN 'T' END); END IF;
    n:=n+1;
  END LOOP;
  UPDATE public.fiscal_operation_processing SET next_attempt_at=now() WHERE status IN ('queued','retry','reconcile');
  RETURN n;
END $$;
SELECT id AS op2 FROM public.fiscal_operations WHERE source_id=:'p2' \gset
SELECT public.t_ok(public.t_run('issued',:'op2')=1,'issue one');
SELECT public.t_ok((SELECT (simulated,agt_status,total_amount,payment_id)=(true,'not_transmitted',15000.00,:'p2'::uuid) FROM public.fiscal_external_documents_sandbox WHERE operation_id=:'op2'),'catalogue entry');
-- The exact same projection behind both school portals, no borrower identity or control-plane data.
INSERT INTO public.test_roles VALUES
 ('fc510000-0000-4000-8000-0000000000d1','10000000-0000-4000-8000-00000000000a','admin_financeiro',NULL),
 ('fc510000-0000-4000-8000-0000000000d2','10000000-0000-4000-8000-00000000000a','diretor',NULL),
 ('fc510000-0000-4000-8000-0000000000d3','10000000-0000-4000-8000-00000000000a','diretor_pedagogico',NULL);
SET ROLE authenticated;
SELECT public.t_as('00000000-0000-4000-8000-0000000000b1');
SELECT public.t_ok(public.fiscal_module_school_read_sandbox('10000000-0000-4000-8000-00000000000a',false) @> '{"active":true,"role":"financeiro","documents":[]}'::jsonb,'finance navigation only');
SELECT public.t_ok(public.fiscal_module_school_read_sandbox('10000000-0000-4000-8000-00000000000a',true)->'documents' @> jsonb_build_array(jsonb_build_object('id',:'op2','type','FR','total','15000.00')),'finance issued document');
SELECT public.t_ok(NOT (public.fiscal_module_school_read_sandbox('10000000-0000-4000-8000-00000000000a',true)->'documents'->0 ?| ARRAY['customer_name','customer_nif','external_document_id','connection_id','lines']),'no purchaser/provider data');
SELECT public.t_as('fc510000-0000-4000-8000-0000000000d1');
SELECT public.t_ok(public.fiscal_module_school_read_sandbox('10000000-0000-4000-8000-00000000000a',true) @> '{"active":true,"role":"admin_financeiro"}'::jsonb,'general director legacy');
SELECT public.t_as('fc510000-0000-4000-8000-0000000000d2');
SELECT public.t_ok(public.fiscal_module_school_read_sandbox('10000000-0000-4000-8000-00000000000a',true) @> '{"active":true,"role":"diretor"}'::jsonb,'general director exact');
SELECT public.t_as('fc510000-0000-4000-8000-0000000000d3');
SELECT public.t_fails($q$SELECT public.fiscal_module_school_read_sandbox('10000000-0000-4000-8000-00000000000a',true)$q$,'FISCAL_SCHOOL_FORBIDDEN','pedagogical director denied');
SELECT public.t_as('00000000-0000-4000-8000-0000000000c1');
SELECT public.t_fails($q$SELECT public.fiscal_module_school_read_sandbox('10000000-0000-4000-8000-00000000000a',true)$q$,'FISCAL_SCHOOL_FORBIDDEN','student denied');
SELECT public.t_as('00000000-0000-4000-8000-0000000000b2');
SELECT public.t_fails($q$SELECT public.fiscal_module_school_read_sandbox('10000000-0000-4000-8000-00000000000a',true)$q$,'FISCAL_SCHOOL_FORBIDDEN','school B denied A');
SELECT public.t_ok(public.fiscal_module_school_read_sandbox('10000000-0000-4000-8000-00000000000b',true)='{"active":false}'::jsonb,'school B still inactive');
SELECT public.t_as('00000000-0000-4000-8000-0000000000a1');
SELECT public.t_fails($q$SELECT public.fiscal_module_school_read_sandbox('10000000-0000-4000-8000-00000000000a',true)$q$,'FISCAL_SCHOOL_FORBIDDEN','super admin must use own control plane');
RESET ROLE;
-- Keep the synthetic portal actors isolated from the following source fixtures.
DELETE FROM public.test_roles WHERE user_id IN ('fc510000-0000-4000-8000-0000000000d1','fc510000-0000-4000-8000-0000000000d2','fc510000-0000-4000-8000-0000000000d3');
SELECT public.t_as('00000000-0000-4000-8000-0000000000b1');
SELECT public.t_fails(format('UPDATE public.fiscal_external_documents_sandbox SET agt_status=''accepted'',agt_reference=''x'' WHERE operation_id=%L',:'op2'),'23514','simulated document accepted by AGT');
SET ROLE authenticated;
SELECT public.t_as('00000000-0000-4000-8000-0000000000b1');
SELECT public.t_ok(public.reverter_pagamento_realizado(:'p2','Cobrança em duplicado')->>'ok'='true','reversal');
SELECT public.t_ok(public.reverter_pagamento_realizado(:'p2','Cobrança em duplicado')->>'idempotent'='true','reversal replay');
RESET ROLE;
SELECT public.t_ok((SELECT count(*)=1 AND bool_and(document_type='NC' AND connection_id='50000000-0000-4000-8000-00000000000a' AND request_payload->>'originalDocumentId'='mock-'||:'op2'
  AND request_payload->>'creditReason'='Cobrança em duplicado' AND request_payload->>'expectedTotal'='15000.00') FROM public.fiscal_operations WHERE source_kind='credit_note'),'exactly one credit note');

-- Never sent: cancelled, no credit note.
SELECT id AS op_svc FROM public.fiscal_operations WHERE source_id=:'p_svc' \gset
SET ROLE authenticated; SELECT public.reverter_pagamento_realizado(:'p_svc','Engano no balcão'); RESET ROLE;
SELECT public.t_ok((SELECT (status,last_error_code)=('failed','SOURCE_VOIDED_BEFORE_ISSUE') FROM public.fiscal_operation_processing WHERE operation_id=:'op_svc')
  AND (SELECT state='not_required' FROM public.fiscal_credit_notes_sandbox WHERE original_operation_id=:'op_svc'),'unsent request not cancelled');
-- Held: closed with the payment.
SET ROLE authenticated; SELECT public.reverter_pagamento_realizado(:'p_nosvc','Engano no balcão'); RESET ROLE;
SELECT public.t_ok((SELECT closed_as='voided' FROM public.fiscal_held_payments_sandbox WHERE payment_id=:'p_nosvc'),'held not closed by void');
-- In flight: outcome unknown, so the credit waits for the truth, then follows it.
SELECT id AS op_tpa FROM public.fiscal_operations WHERE source_id=:'p_tpa' \gset
SELECT public.t_ok(public.t_run('unknown',:'op_tpa')=1,'unknown outcome');
SET ROLE authenticated; SELECT public.reverter_pagamento_realizado(:'p_tpa','Estorno do TPA'); RESET ROLE;
SELECT public.t_ok((SELECT (state,blocked_code)=('pending','ORIGINAL_UNRESOLVED') FROM public.fiscal_credit_notes_sandbox WHERE original_operation_id=:'op_tpa'),'credit did not wait');
SET ROLE service_role; SELECT public.t_ok(public.fiscal_credit_notes_advance_sandbox(10)=0,'advanced without evidence'); RESET ROLE;
SELECT public.t_run('issued',:'op_tpa');
UPDATE public.fiscal_provider_connections SET status='disabled' WHERE id='50000000-0000-4000-8000-00000000000a';
SET ROLE service_role; SELECT public.fiscal_credit_notes_advance_sandbox(10); RESET ROLE;
SELECT public.t_ok((SELECT blocked_code='ORIGINAL_CONNECTION_INACTIVE' FROM public.fiscal_credit_notes_sandbox WHERE original_operation_id=:'op_tpa'),'credit redirected');
UPDATE public.fiscal_provider_connections SET status='active' WHERE id='50000000-0000-4000-8000-00000000000a';
-- Suspension stops new sales, never the correction of old ones.
SET ROLE authenticated; SELECT public.t_as('00000000-0000-4000-8000-0000000000a1');
SELECT public.fiscal_module_command_sandbox('10000000-0000-4000-8000-00000000000a',gen_random_uuid(),'entitlement_set',jsonb_build_object('status','suspended','contract_reference','CTR-1','valid_from',current_date-1,'expected_revision',1),'Suspensão comercial QA');
SELECT public.t_as('00000000-0000-4000-8000-0000000000b1');
SELECT id AS p_susp FROM public.financeiro_registrar_pagamento_secretaria('10000000-0000-4000-8000-00000000000a','30000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000008',15000,'cash') \gset
RESET ROLE;
SELECT public.t_ok(NOT EXISTS(SELECT 1 FROM public.fiscal_operations WHERE source_id=:'p_susp'),'suspended school issued');
SET ROLE authenticated; SELECT public.t_as('00000000-0000-4000-8000-0000000000b1');
SELECT public.t_ok(public.fiscal_module_school_read_sandbox('10000000-0000-4000-8000-00000000000a',true)='{"active":false}'::jsonb,'suspended workspace and docs hidden');
RESET ROLE;

SET ROLE service_role; SELECT public.t_ok(public.fiscal_credit_notes_advance_sandbox(10)=1,'credit blocked by suspension'); RESET ROLE;
SELECT public.t_ok((SELECT count(*) FROM public.fiscal_operations WHERE source_kind='credit_note')=2,'credit notes');
SELECT public.t_run('issued');
SELECT public.t_ok((SELECT count(*)=2 AND bool_and(o.document_type='FR' AND n.total_amount=o.total_amount) FROM public.fiscal_external_documents_sandbox n JOIN public.fiscal_external_documents_sandbox o ON o.operation_id=n.original_operation_id WHERE n.document_type='NC'),'NC not linked to its original');
SET ROLE authenticated; SELECT public.t_as('00000000-0000-4000-8000-0000000000a1');
SELECT public.fiscal_module_command_sandbox('10000000-0000-4000-8000-00000000000a',gen_random_uuid(),'entitlement_set',jsonb_build_object('status','active','contract_reference','CTR-1','valid_from',current_date-1,'expected_revision',2),'Reactivação QA');
RESET ROLE;

-- 8. A provider that reuses a number is refused and stays unresolved --------------------------
SET ROLE authenticated; SELECT public.t_as('00000000-0000-4000-8000-0000000000b1');
SELECT id AS p9 FROM public.financeiro_registrar_pagamento_secretaria('10000000-0000-4000-8000-00000000000a','30000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000009',15000,'cash') \gset
RESET ROLE;
SELECT operation_id AS lop,fencing_token AS lft FROM public.fiscal_provider_claim_sandbox('t',60,1) \gset
SELECT public.t_fails(format('SELECT public.fiscal_provider_complete_sandbox(%L,%s,''issued'',''novo'',''SIM/%s'')',:'lop',:'lft',:'op2'),'FISCAL_DOCUMENT_DUPLICATE','reused document number');
SELECT public.t_ok(public.fiscal_provider_complete_sandbox(:'lop',:lft,'unknown',NULL,NULL,'PROVIDER_DOCUMENT_DUPLICATE')='reconcile','duplicate not reconciled');

-- 9. One issuer: native documents refused while external is active, both orders of a real race --
INSERT INTO public.fiscal_series(id,empresa_id,tipo_documento,prefixo,origem_documento) VALUES
 ('80000000-0000-4000-8000-00000000000a','20000000-0000-4000-8000-00000000000a','FR','FR','integrado'),('80000000-0000-4000-8000-00000000000b','20000000-0000-4000-8000-00000000000b','FR','FR','integrado');
INSERT INTO public.fiscal_chaves(empresa_id,key_version,public_key_pem,key_fingerprint,status) VALUES
 ('20000000-0000-4000-8000-00000000000a',1,'x','x','active'),('20000000-0000-4000-8000-00000000000b',1,'x','x','active');
CREATE FUNCTION public.t_native(p_suffix text,p_num int) RETURNS text LANGUAGE sql AS $$
 SELECT format('INSERT INTO public.fiscal_documentos(empresa_id,serie_id,tipo_documento,numero,numero_formatado,cliente_nome,invoice_date,total_bruto_aoa,total_impostos_aoa,total_liquido_aoa,assinatura_base64,hash_control,key_version,status) VALUES(%L,%L,''FR'',%s,''FR-%s'',''QA'',current_date,1,0,1,''s'',''h'',1,''emitido'')',
  '20000000-0000-4000-8000-00000000000'||p_suffix,'80000000-0000-4000-8000-00000000000'||p_suffix,p_num,p_num) $$;
SELECT public.t_fails(public.t_native('a',1),'FISCAL_ISSUER_EXCLUSIVE','native issue next to active provider');
CREATE EXTENSION IF NOT EXISTS dblink;
\getenv dbuser PGUSER
\getenv dbpass PGPASSWORD
SELECT set_config('t.conn',format('host=localhost dbname=%s user=%s password=%s options=''-c statement_timeout=20s''',current_database(),:'dbuser',:'dbpass'),false);
DO $$
DECLARE pid int; stop timestamptz; first text; second text;
  act text:='INSERT INTO public.fiscal_provider_connections(empresa_id,provider_code,environment,status) VALUES(''20000000-0000-4000-8000-00000000000b'',''mock'',''sandbox'',''active'')';
BEGIN
  FOR i IN 1..2 LOOP
    first:=CASE i WHEN 1 THEN public.t_native('b',1) ELSE act END; second:=CASE i WHEN 1 THEN act ELSE public.t_native('b',2) END;
    PERFORM dblink_connect('a',current_setting('t.conn')); PERFORM dblink_connect('b',current_setting('t.conn'));
    SELECT p INTO pid FROM dblink('b','SELECT pg_backend_pid()') x(p int);
    PERFORM dblink_exec('a','BEGIN'); PERFORM dblink_exec('a',first); PERFORM dblink_send_query('b',second);
    stop:=clock_timestamp()+interval '5 s';
    LOOP EXIT WHEN cardinality(pg_blocking_pids(pid))>0; IF clock_timestamp()>stop THEN RAISE EXCEPTION 'FAIL issuer race did not serialize (%)',i; END IF; PERFORM pg_sleep(.02); END LOOP;
    PERFORM dblink_exec('a','COMMIT'); PERFORM * FROM dblink_get_result('b',false) x(t text);
    IF i=2 AND position('FISCAL_ISSUER_EXCLUSIVE' in dblink_error_message('b'))=0 THEN RAISE EXCEPTION 'FAIL native won after activation: %',dblink_error_message('b'); END IF;
    PERFORM dblink_disconnect('a'); PERFORM dblink_disconnect('b');
    IF i=1 THEN PERFORM public.t_ok((SELECT count(*)=1 FROM public.fiscal_provider_connections WHERE empresa_id='20000000-0000-4000-8000-00000000000b' AND status='active'),'activation after native history');
      -- Through its own connection, so that it is committed before the second race.
      PERFORM dblink_exec(current_setting('t.conn'),'DELETE FROM public.fiscal_provider_connections WHERE empresa_id=''20000000-0000-4000-8000-00000000000b'''); END IF;
  END LOOP;
END $$;
SELECT public.t_ok((SELECT count(*) FROM public.fiscal_documentos)=1,'native history altered');

-- 10. Void racing the worker: whichever order, never an issued document without a credit -------
SET ROLE authenticated; SELECT public.t_as('00000000-0000-4000-8000-0000000000b1');
SELECT id AS p10 FROM public.financeiro_registrar_pagamento_secretaria('10000000-0000-4000-8000-00000000000a','30000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000010',15000,'cash') \gset
RESET ROLE;
SELECT id AS op10 FROM public.fiscal_operations WHERE source_id=:'p10' \gset
UPDATE public.fiscal_operation_processing SET next_attempt_at=now()+interval '1 day' WHERE status IN ('queued','retry','reconcile') AND operation_id<>:'op10';
SELECT set_config('t.op10',:'op10',false),set_config('t.p10',:'p10',false);
DO $$
DECLARE pid int; tok bigint; stop timestamptz;
BEGIN
  SELECT fencing_token INTO tok FROM public.fiscal_provider_claim_sandbox('race',60,1);
  PERFORM set_config('t.tok',tok::text,false);
END $$;
DO $$
DECLARE pid int; stop timestamptz;
BEGIN
  PERFORM dblink_connect('w',current_setting('t.conn')); PERFORM dblink_connect('v',current_setting('t.conn'));
  SELECT p INTO pid FROM dblink('v','SELECT pg_backend_pid()') x(p int);
  PERFORM dblink_exec('w','BEGIN');
  PERFORM * FROM dblink('w',format('SELECT public.fiscal_provider_complete_sandbox(%L,%s,''issued'',''mock-race'',''SIM/race'')',current_setting('t.op10'),current_setting('t.tok'))) x(t text);
  PERFORM dblink_send_query('v',format('UPDATE public.pagamentos SET status=''voided'',settled_at=NULL WHERE id=%L',current_setting('t.p10')));
  stop:=clock_timestamp()+interval '5 s';
  LOOP EXIT WHEN cardinality(pg_blocking_pids(pid))>0; IF clock_timestamp()>stop THEN RAISE EXCEPTION 'FAIL void did not wait for the worker'; END IF; PERFORM pg_sleep(.02); END LOOP;
  PERFORM dblink_exec('w','COMMIT'); PERFORM * FROM dblink_get_result('v') x(t text);
  PERFORM dblink_disconnect('w'); PERFORM dblink_disconnect('v');
END $$;
SELECT public.t_ok((SELECT state='enqueued' FROM public.fiscal_credit_notes_sandbox WHERE original_operation_id=:'op10'),'issued during void without a credit note');

-- 11. Reconciliation adds up to the ledger ------------------------------------------------------
UPDATE public.pagamentos SET status='settled',settled_at=now() WHERE id=:'p10';
SET ROLE authenticated; SELECT public.t_as('00000000-0000-4000-8000-0000000000a1');
DO $$
DECLARE r jsonb:=public.fiscal_module_read_sandbox('10000000-0000-4000-8000-00000000000a',current_date-5,current_date+5); n int; t numeric;
BEGIN
  SELECT sum((value->>'count')::int),sum((value->>'total')::numeric) INTO n,t FROM jsonb_each(r->'report'->'buckets');
  PERFORM public.t_ok(n=(r->'report'->'ledger'->>'count')::int AND t=(r->'report'->'ledger'->>'total')::numeric,'buckets do not add up: '||(r->'report')::text);
  PERFORM public.t_ok(r->'report'->'buckets'->'uncovered'->>'count'='3','uncovered: '||(r->'report'->'buckets')::text);
  PERFORM public.t_ok(r->'report'->'buckets'->'resettled'->>'count'='1','resettled payment hidden');
  PERFORM public.t_ok(r->'entitlement'->>'effective'='true' AND jsonb_array_length(r->'rules')=3,'entitlement and rules');
  PERFORM public.t_ok(EXISTS(SELECT 1 FROM jsonb_array_elements(r->'documents') d WHERE d->>'document_type'='NC' AND d->>'simulated'='true'),'NC totals');
  r:=public.fiscal_module_read_sandbox('10000000-0000-4000-8000-00000000000b',current_date-5,current_date+5);
  PERFORM public.t_ok(r->'report'->'ledger'->>'count'='0' AND r->'documents'='[]'::jsonb AND r->'history'='[]'::jsonb,'other school leaked');
END $$;

-- 12. Portal: own student and guardian only, never the purchaser's identity --------------------
SELECT public.t_as('00000000-0000-4000-8000-0000000000c1');
DO $$
DECLARE s uuid:='10000000-0000-4000-8000-00000000000a'; r jsonb;
BEGIN
  r:=public.fiscal_portal_documents_sandbox(s,'30000000-0000-4000-8000-000000000001');
  PERFORM public.t_ok(jsonb_array_length(r)>3 AND EXISTS(SELECT 1 FROM jsonb_array_elements(r) d WHERE (d->>'identified_purchaser')::boolean) AND EXISTS(SELECT 1 FROM jsonb_array_elements(r) d WHERE (d->>'credited')::boolean),'portal list');
  PERFORM public.t_ok(position('5417000001' in r::text)=0 AND position('Patrocinadora' in r::text)=0,'purchaser identity exposed');
  PERFORM public.t_fails(format('SELECT public.fiscal_portal_documents_sandbox(%L,%L)',s,'30000000-0000-4000-8000-000000000002'),'DOCUMENT_STUDENT_FORBIDDEN','other student');
  PERFORM public.t_as('00000000-0000-4000-8000-0000000000c3');
  PERFORM public.t_ok(public.fiscal_portal_documents_sandbox(s,'30000000-0000-4000-8000-000000000002')='[]'::jsonb,'other student sees documents');
  PERFORM public.t_as('00000000-0000-4000-8000-0000000000c2');
  PERFORM public.t_fails(format('SELECT public.fiscal_portal_documents_sandbox(%L,%L)',s,'30000000-0000-4000-8000-000000000001'),'DOCUMENT_STUDENT_FORBIDDEN','guardian without verified email');
  PERFORM set_config('request.jwt.claims','{"email":"guardian@example.invalid"}',true);
  PERFORM public.t_ok(jsonb_array_length(public.fiscal_portal_documents_sandbox(s,'30000000-0000-4000-8000-000000000001'))>3,'guardian');
  PERFORM public.t_fails(format('SELECT public.fiscal_portal_documents_sandbox(%L,%L)','10000000-0000-4000-8000-00000000000b','30000000-0000-4000-8000-000000000003'),'DOCUMENT_STUDENT_FORBIDDEN','other school');
END $$;
RESET ROLE;

-- 13. SAF-T completeness ignores simulations and sees official external documents ---------------
SET ROLE service_role;
SELECT public.t_ok(public.fiscal_saft_external_issuers_sandbox('20000000-0000-4000-8000-00000000000a',current_date-5,current_date+5)='[]'::jsonb,'simulated counted as official');
RESET ROLE;
UPDATE public.fiscal_external_documents_sandbox SET simulated=false WHERE operation_id=:'op2';
SELECT public.t_ok(public.fiscal_saft_external_issuers_sandbox('20000000-0000-4000-8000-00000000000a',current_date-5,current_date+5)='[{"provider_name":"Simulador KLASSE","documents":1,"saft_available":false}]'::jsonb,'official document missed');

UPDATE public.fiscal_external_documents_sandbox SET simulated=true WHERE operation_id=:'op2';

-- 14. Plug catalogue: nobody approves a provider at run time, a draft cannot be activated --------
SELECT public.t_ok(NOT has_table_privilege('service_role','public.fiscal_provider_plugs','INSERT,UPDATE,DELETE,TRUNCATE')
  AND NOT has_table_privilege('authenticated','public.fiscal_provider_plugs','SELECT,INSERT,UPDATE,DELETE'),'plug catalogue is writable or public');
SELECT public.t_fails($q$INSERT INTO public.fiscal_provider_plugs VALUES('novo','Novo','production','{issue,lookup,reconcile}')$q$,'23514','production state');
SELECT public.t_fails($q$INSERT INTO public.fiscal_provider_plugs VALUES('novo','Novo','sandbox','{issue}')$q$,'23514','ready without reconcile');
SELECT public.t_fails($q$INSERT INTO public.fiscal_provider_plugs VALUES('native','Motor','draft')$q$,'23514','native engine as a plug');
INSERT INTO public.fiscal_provider_connections(id,empresa_id,provider_code,environment) VALUES('50000000-0000-4000-8000-0000000000d1','20000000-0000-4000-8000-00000000000a','ulemo','sandbox');
UPDATE public.fiscal_provider_connections SET status='disabled' WHERE id='50000000-0000-4000-8000-00000000000a';
SELECT public.t_fails($q$UPDATE public.fiscal_provider_connections SET status='active' WHERE id='50000000-0000-4000-8000-0000000000d1'$q$,'FISCAL_PLUG_NOT_READY','draft activated');

-- 15. Another provider is only a catalogue row; it takes over and history stays where it was -----
INSERT INTO public.fiscal_provider_plugs VALUES('exemplo','Fornecedor Exemplo','sandbox','{issue,lookup,reconcile,pdf}');
INSERT INTO public.fiscal_provider_connections(id,empresa_id,provider_code,environment,status) VALUES('50000000-0000-4000-8000-0000000000e1','20000000-0000-4000-8000-00000000000a','exemplo','sandbox','active');
SET ROLE authenticated; SELECT public.t_as('00000000-0000-4000-8000-0000000000b1');
SELECT id AS p15 FROM public.financeiro_registrar_pagamento_secretaria('10000000-0000-4000-8000-00000000000a','30000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000011',15000,'cash') \gset
RESET ROLE;
SELECT id AS op15 FROM public.fiscal_operations WHERE source_id=:'p15' \gset
INSERT INTO public.documentos_emitidos(id,escola_id,aluno_id,mensalidade_id,tipo,dados_snapshot) VALUES
 ('70000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-00000000000a','30000000-0000-4000-8000-000000000001',NULL,'recibo',jsonb_build_object('pagamento_id',:'p15')),
 ('70000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-00000000000a','30000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000011','recibo','{}'),
 ('70000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-00000000000a','30000000-0000-4000-8000-000000000001',NULL,'recibo',
   jsonb_build_object('pagamento_id',:'p15','itens_pagamento',jsonb_build_array(jsonb_build_object('pagamento_id',:'p15'),jsonb_build_object('pagamento_id',:'p10')))),
 ('70000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-00000000000a','30000000-0000-4000-8000-000000000002',NULL,'recibo',jsonb_build_object('pagamento_id',:'p15')),
 ('70000000-0000-4000-8000-000000000005','10000000-0000-4000-8000-00000000000a','30000000-0000-4000-8000-000000000001',NULL,'recibo',jsonb_build_object('pagamento_id',:'p0'));
SET ROLE authenticated;
SELECT public.t_ok(public.fiscal_receipt_documents_sandbox('70000000-0000-4000-8000-000000000001')->0->>'state'='pending','queued payment is not pending on the receipt');
RESET ROLE;
UPDATE public.fiscal_operation_processing SET next_attempt_at=now()+interval '1 day' WHERE status IN ('queued','retry','reconcile') AND operation_id<>:'op15';
SELECT public.fiscal_provider_complete_sandbox(operation_id,fencing_token,'issued','ex-1','EX/1') FROM public.fiscal_provider_claim_sandbox('plug',60,1);
SELECT public.t_ok((SELECT provider_name='Fornecedor Exemplo' AND simulated FROM public.fiscal_external_documents_sandbox WHERE operation_id=:'op15'),'issuer not recorded, or a partner sandbox document looks official');
SELECT public.t_ok((SELECT provider_name='Simulador KLASSE' AND connection_id='50000000-0000-4000-8000-00000000000a' FROM public.fiscal_external_documents_sandbox WHERE operation_id=:'op10'),'history moved to the new provider');
SELECT public.t_ok(public.fiscal_school_active_sandbox('10000000-0000-4000-8000-00000000000a') AND NOT public.fiscal_school_active_sandbox('10000000-0000-4000-8000-00000000000b'),'fiscal active signal');

-- 16. Receipt and portal name the document, never the provider; each keeps its own authority ------
SELECT set_config('t.op15',:'op15',false);
SET ROLE authenticated; SELECT public.t_as('00000000-0000-4000-8000-0000000000b1');
DO $$
DECLARE r jsonb; s uuid:='10000000-0000-4000-8000-00000000000a'; a uuid:='30000000-0000-4000-8000-000000000001';
BEGIN
  r:=public.fiscal_receipt_documents_sandbox('70000000-0000-4000-8000-000000000001');
  PERFORM public.t_ok(jsonb_array_length(r)=1 AND r->0->>'document_number'='EX/1' AND r->0->>'state'='issued' AND r->0->>'simulated'='true','receipt: '||r::text);
  PERFORM public.t_ok(public.fiscal_receipt_documents_sandbox('70000000-0000-4000-8000-000000000002')=r,'older receipt by monthly fee');
  PERFORM public.t_ok(jsonb_array_length(public.fiscal_receipt_documents_sandbox('70000000-0000-4000-8000-000000000003'))=2,'batch receipt');
  PERFORM public.t_ok(public.fiscal_receipt_documents_sandbox('70000000-0000-4000-8000-000000000004')='[]'::jsonb,'payment of another student');
  PERFORM public.t_ok(public.fiscal_receipt_documents_sandbox('70000000-0000-4000-8000-000000000005')='[]'::jsonb,'receipt from before the module mentions fiscal');
  PERFORM public.t_as('00000000-0000-4000-8000-0000000000b2');
  PERFORM public.t_fails('SELECT public.fiscal_receipt_documents_sandbox(''70000000-0000-4000-8000-000000000001'')','DOCUMENT_STUDENT_FORBIDDEN','other school reads receipt');
  PERFORM public.t_as('00000000-0000-4000-8000-0000000000c3');
  PERFORM public.t_fails('SELECT public.fiscal_receipt_documents_sandbox(''70000000-0000-4000-8000-000000000001'')','DOCUMENT_STUDENT_FORBIDDEN','other student reads receipt');
  PERFORM public.t_fails(format('SELECT public.fiscal_portal_document_source_sandbox(%L,%L,%L)',s,'30000000-0000-4000-8000-000000000002',current_setting('t.op15')),'FISCAL_DOCUMENT_NOT_FOUND','other student opens document');
  PERFORM public.t_as('00000000-0000-4000-8000-0000000000c1');
  PERFORM public.t_ok(public.fiscal_receipt_documents_sandbox('70000000-0000-4000-8000-000000000001')=r,'own receipt');
  PERFORM public.t_ok(public.fiscal_portal_document_source_sandbox(s,a,current_setting('t.op15')::uuid)->>'external_document_id'='ex-1','own document');
  r:=public.fiscal_portal_documents_sandbox(s,a);
  PERFORM public.t_ok((SELECT count(*)=1 FROM jsonb_array_elements(r) d WHERE (d->>'pdf_available')::boolean),'pdf offered by the wrong plug');
  PERFORM public.t_ok(position('Fornecedor' in r::text)=0 AND position('Simulador' in r::text)=0,'provider named in the portal');
END $$;
RESET ROLE;

-- 17. A plug that cannot credit leaves the credit pending with its reason ------------------------
UPDATE public.pagamentos SET status='voided',settled_at=NULL WHERE id=:'p15';
SELECT public.t_ok((SELECT state='pending' AND blocked_code='PLUG_WITHOUT_CREDIT_NOTE' FROM public.fiscal_credit_notes_sandbox WHERE original_operation_id=:'op15'),'credit sent to a plug that cannot issue it');
UPDATE public.fiscal_provider_plugs SET capabilities=capabilities||'{creditNote}' WHERE code='exemplo';
SELECT public.fiscal_credit_notes_advance_sandbox(50);
SELECT public.t_ok((SELECT state='enqueued' FROM public.fiscal_credit_notes_sandbox WHERE original_operation_id=:'op15'),'credit not released once approved');

-- 18. Withdrawing a plug stops new requests at once and never blocks a payment --------------------
UPDATE public.fiscal_provider_plugs SET state='draft' WHERE code='exemplo';
UPDATE public.fiscal_operation_processing SET next_attempt_at=now() WHERE status IN ('queued','retry','reconcile');
SELECT public.t_ok(NOT EXISTS(SELECT 1 FROM public.fiscal_provider_claim_sandbox('plug',60,50)),'work claimed for a withdrawn plug');
SET ROLE authenticated; SELECT public.t_as('00000000-0000-4000-8000-0000000000b1');
SELECT id AS p18 FROM public.financeiro_registrar_pagamento_secretaria('10000000-0000-4000-8000-00000000000a','30000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000012',15000,'cash') \gset
RESET ROLE;
SELECT public.t_ok(NOT EXISTS(SELECT 1 FROM public.fiscal_operations WHERE source_id=:'p18') AND NOT public.fiscal_school_active_sandbox('10000000-0000-4000-8000-00000000000a'),'request sent to a withdrawn plug');
