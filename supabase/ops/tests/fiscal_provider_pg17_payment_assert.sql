-- Disposable PostgreSQL only; never execute on a hosted database.
-- Atomic payment -> fiscal outbox (migration 20280326000400), one transaction rolled back.
-- Payments are written as `authenticated`, which has no fiscal privileges at all.
\set ON_ERROR_STOP 1
BEGIN;
INSERT INTO public.fiscal_empresas VALUES
 ('00000000-0000-4000-8000-000000000013'),
 ('00000000-0000-4000-8000-000000000014');
INSERT INTO public.fiscal_provider_connections(id,empresa_id,provider_code,environment,status) VALUES
 ('00000000-0000-4000-8000-00000000c013','00000000-0000-4000-8000-000000000013','mock','sandbox','active');
INSERT INTO public.fiscal_escola_bindings(escola_id,empresa_id,is_primary,effective_from,effective_to) VALUES
 ('00000000-0000-4000-8000-0000000005c1','00000000-0000-4000-8000-000000000013',true,current_date - 30,NULL),
 ('00000000-0000-4000-8000-0000000005c2','00000000-0000-4000-8000-000000000014',true,current_date - 30,NULL),
 ('00000000-0000-4000-8000-0000000005c4','00000000-0000-4000-8000-000000000013',true,current_date - 30,current_date - 1),
 ('00000000-0000-4000-8000-0000000005c5','00000000-0000-4000-8000-000000000013',true,current_date + 1,NULL);

DO $$
BEGIN
  IF has_function_privilege('authenticated','public.fiscal_provider_payment_outbox_sandbox()','EXECUTE')
     OR has_function_privilege('anon','public.fiscal_provider_payment_outbox_sandbox()','EXECUTE')
     OR has_function_privilege('service_role','public.fiscal_provider_payment_outbox_sandbox()','EXECUTE') THEN
    RAISE EXCEPTION 'P1 payment outbox trigger function is callable directly';
  END IF;
  IF has_table_privilege('authenticated','public.fiscal_operations','SELECT,INSERT') THEN
    RAISE EXCEPTION 'P1 fixture caller must not have fiscal privileges';
  END IF;
END $$;

DO $$
DECLARE
  e13 constant uuid := '00000000-0000-4000-8000-000000000013';
  s_connected constant uuid := '00000000-0000-4000-8000-0000000005c1';
  s_no_connection constant uuid := '00000000-0000-4000-8000-0000000005c2';
  s_unbound constant uuid := '00000000-0000-4000-8000-0000000005c3';
  s_ended constant uuid := '00000000-0000-4000-8000-0000000005c4';
  s_future constant uuid := '00000000-0000-4000-8000-0000000005c5';
  p uuid; p2 uuid; p3 uuid;
  n int;
  o record;
BEGIN
  PERFORM set_config('role','authenticated',true);

  -- P2 A settled payment of a connected school enqueues one exact FR in the same transaction.
  INSERT INTO public.pagamentos(escola_id,mensalidade_id,valor_pago,status,data_pagamento,settled_at)
  VALUES (s_connected,gen_random_uuid(),15000,'settled','2026-12-19',now()) RETURNING id INTO p;
  PERFORM set_config('role','none',true);
  SELECT * INTO o FROM public.fiscal_operations WHERE source_kind = 'payment' AND source_id = p;
  IF NOT FOUND OR o.empresa_id <> e13 OR o.document_type <> 'FR' OR o.idempotency_key <> 'payment:' || p || ':FR'
     OR o.request_payload <> jsonb_build_object(
          'issueDate','2026-12-19','currency','AOA',
          'customer',jsonb_build_object('name','Consumidor final','nif','999999999'),
          'lines',jsonb_build_array(jsonb_build_object('description','Pagamento de mensalidade','quantity','1',
                                                       'unitPrice','15000.00','taxRate','0')),
          'expectedTotal','15000.00') THEN
    RAISE EXCEPTION 'P2 settled payment not enqueued exactly: %', to_jsonb(o);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.fiscal_operation_processing WHERE operation_id = o.id AND status = 'queued') THEN
    RAISE EXCEPTION 'P2 enqueued payment has no processing state';
  END IF;

  -- P3 Atomicity: a rolled-back payment leaves no fiscal request behind.
  PERFORM set_config('role','authenticated',true);
  p2 := gen_random_uuid();
  BEGIN
    INSERT INTO public.pagamentos(id,escola_id,valor_pago,status,settled_at) VALUES (p2,s_connected,500,'settled',now());
    RAISE EXCEPTION 'rollback payment';
  EXCEPTION WHEN raise_exception THEN NULL; END;
  PERFORM set_config('role','none',true);
  IF EXISTS (SELECT 1 FROM public.fiscal_operations WHERE source_id = p2) THEN
    RAISE EXCEPTION 'P3 fiscal request survived a rolled-back payment';
  END IF;

  -- P4 Only the transition to settled enqueues; re-settlement never duplicates nor blocks.
  PERFORM set_config('role','authenticated',true);
  INSERT INTO public.pagamentos(escola_id,valor_pago,status,day_key) VALUES (s_connected,2500.5,'pending','2026-12-18') RETURNING id INTO p3;
  PERFORM set_config('role','none',true);
  IF EXISTS (SELECT 1 FROM public.fiscal_operations WHERE source_id = p3) THEN RAISE EXCEPTION 'P4 pending payment enqueued'; END IF;
  PERFORM set_config('role','authenticated',true);
  UPDATE public.pagamentos SET status = 'settled', settled_at = '2026-12-20 23:30:00+00' WHERE id = p3;
  UPDATE public.pagamentos SET valor_pago = valor_pago WHERE id = p3;
  UPDATE public.pagamentos SET status = 'voided' WHERE id = p3;
  UPDATE public.pagamentos SET status = 'settled' WHERE id = p3;
  PERFORM set_config('role','none',true);
  SELECT count(*) INTO n FROM public.fiscal_operations WHERE source_id = p3;
  IF n <> 1 THEN RAISE EXCEPTION 'P4 expected exactly one request, found %', n; END IF;
  -- Luanda date of settlement when no payment date; amount keeps its two decimals.
  IF (SELECT request_payload->>'issueDate' || '|' || (request_payload->>'expectedTotal') || '|' || (request_payload->'lines'->0->>'description')
      FROM public.fiscal_operations WHERE source_id = p3) <> '2026-12-21|2500.50|Pagamento' THEN
    RAISE EXCEPTION 'P4 snapshot date/amount wrong';
  END IF;

  -- P5 Schools without an active sandbox Plug are untouched.
  PERFORM set_config('role','authenticated',true);
  INSERT INTO public.pagamentos(escola_id,valor_pago,status,settled_at) VALUES
    (s_no_connection,100,'settled',now()), (s_unbound,100,'settled',now()),
    (s_ended,100,'settled',now()), (s_future,100,'settled',now()),
    (s_connected,0,'settled',now());
  PERFORM set_config('role','none',true);
  SELECT count(*) INTO n FROM public.fiscal_operations fo JOIN public.pagamentos x ON x.id = fo.source_id
  WHERE x.escola_id IN (s_no_connection,s_unbound,s_ended,s_future) OR x.valor_pago = 0;
  IF n <> 0 THEN RAISE EXCEPTION 'P5 % requests for schools without Plug or zero amounts', n; END IF;

  -- P6 A disabled connection stops new requests; existing ones stay.
  UPDATE public.fiscal_provider_connections SET status = 'disabled' WHERE empresa_id = e13;
  PERFORM set_config('role','authenticated',true);
  INSERT INTO public.pagamentos(escola_id,valor_pago,status,settled_at) VALUES (s_connected,100,'settled',now()) RETURNING id INTO p2;
  PERFORM set_config('role','none',true);
  IF EXISTS (SELECT 1 FROM public.fiscal_operations WHERE source_id = p2) THEN RAISE EXCEPTION 'P6 disabled connection enqueued'; END IF;
  UPDATE public.fiscal_provider_connections SET status = 'active' WHERE empresa_id = e13;

  -- P7 Amounts are never rounded: for a connected school the settlement fails closed.
  PERFORM set_config('role','authenticated',true);
  BEGIN
    INSERT INTO public.pagamentos(escola_id,valor_pago,status,settled_at) VALUES (s_connected,10.005,'settled',now());
    RAISE EXCEPTION 'P7 sub-cent amount accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  INSERT INTO public.pagamentos(escola_id,valor_pago,status,settled_at) VALUES (s_unbound,10.005,'settled',now());
  PERFORM set_config('role','none',true);

  RAISE NOTICE 'fiscal provider payment outbox: P1-P7 passed';
END $$;
ROLLBACK;
