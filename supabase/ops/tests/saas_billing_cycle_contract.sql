-- Run only on the isolated effective schema AFTER installing the billing candidate.
-- No auth user creation; database-owner fixture tests only generation and constraints.
BEGIN;
DO $test$
DECLARE s uuid:=gen_random_uuid(); a uuid; c uuid; c2 uuid; p1 uuid; p2 uuid; p3 uuid; balances record; first_due date; generated integer; before_count integer; next_due date;
BEGIN
 first_due:=make_date(extract(year FROM current_date)::integer-CASE WHEN extract(month FROM current_date)<4 THEN 1 ELSE 0 END,1,31);
 INSERT INTO public.escolas(id,nome,slug,login_sigla,tenant_type)
 VALUES(s,'CI billing disposable','ci-billing-'||left(s::text,8),upper(left(replace(s::text,'-',''),8)),'k12');
 INSERT INTO public.assinaturas(escola_id,plano,ciclo,status,metodo_pagamento,valor_kz,data_renovacao)
 VALUES(s,'profissional','mensal','pendente','transferencia',40000,first_due::timestamp AT TIME ZONE 'Africa/Luanda') RETURNING id INTO a;
 UPDATE public.assinaturas SET billing_first_due_on=first_due,billing_contract_start_on=first_due,billing_contract_months=12,billing_contract_end_on=(first_due+interval '12 months')::date WHERE id=a;
 generated:=klasse_private.saas_billing_issue(a);
 IF generated<>12 THEN RAISE EXCEPTION 'INSUFFICIENT_CHARGES: %',generated; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.saas_billing_charges WHERE assinatura_id=a AND sequence_no=1 AND due_on=(first_due+interval '1 month')::date AND amount_kz=40000)
 OR NOT EXISTS(SELECT 1 FROM public.saas_billing_charges WHERE assinatura_id=a AND sequence_no=2 AND due_on=(first_due+interval '2 months')::date)
 THEN RAISE EXCEPTION 'MONTH_END_ANCHOR_FAILED'; END IF;
 IF EXISTS(SELECT 1 FROM public.saas_billing_charges WHERE assinatura_id=a AND due_on>=(first_due+interval '12 months')::date) OR (SELECT max(period_end) FROM public.saas_billing_charges WHERE assinatura_id=a)<>(first_due+interval '12 months')::date-1 THEN RAISE EXCEPTION 'CONTRACT_END_OVERRUN'; END IF;
 SELECT count(*) INTO before_count FROM public.saas_billing_charges WHERE assinatura_id=a;
 IF klasse_private.saas_billing_issue(a)<>0 OR (SELECT count(*) FROM public.saas_billing_charges WHERE assinatura_id=a)<>before_count THEN RAISE EXCEPTION 'DUPLICATE_CHARGE'; END IF;
 PERFORM klasse_private.saas_billing_refresh_renewal(a);
 SELECT (data_renovacao AT TIME ZONE 'Africa/Luanda')::date INTO next_due FROM public.assinaturas WHERE id=a;
 IF next_due<>first_due THEN RAISE EXCEPTION 'RENEWAL_NOT_OLDEST_OPEN'; END IF;
 BEGIN
   UPDATE public.assinaturas SET valor_kz=90000 WHERE id=a;
   RAISE EXCEPTION 'PRICE_OVERWRITTEN';
 EXCEPTION WHEN check_violation THEN
   IF SQLERRM<>'SAAS_BILLING_CONTRACT_AMENDMENT_REQUIRED' THEN RAISE; END IF;
 END;
 BEGIN
   INSERT INTO public.assinaturas(escola_id,plano,ciclo,status,metodo_pagamento,valor_kz,data_renovacao)
   VALUES(s,'essencial','mensal','pendente','transferencia',60000,now());
   RAISE EXCEPTION 'DUPLICATE_CONTRACT';
 EXCEPTION WHEN check_violation THEN
   IF SQLERRM<>'SAAS_BILLING_CURRENT_CONTRACT_EXISTS' THEN RAISE; END IF;
 END;
 -- Exact December-to-December term: day 5, 12 instalments; no charge on expiry.
 s:=gen_random_uuid();
 INSERT INTO public.escolas(id,nome,slug,login_sigla,tenant_type)
 VALUES(s,'CI billing day five','ci-billing-'||left(s::text,8),upper(left(replace(s::text,'-',''),8)),'k12');
 INSERT INTO public.assinaturas(escola_id,plano,ciclo,status,metodo_pagamento,valor_kz,data_renovacao)
 VALUES(s,'profissional','mensal','pendente','transferencia',40000,'2026-12-05 00:00+01') RETURNING id INTO a;
 UPDATE public.assinaturas SET billing_first_due_on='2026-12-05',billing_contract_start_on='2026-12-05',billing_contract_months=12,billing_contract_end_on='2027-12-05' WHERE id=a;
 IF klasse_private.saas_billing_issue(a)<>12 OR (SELECT min(due_on) FROM public.saas_billing_charges WHERE assinatura_id=a)<>'2026-12-05' OR (SELECT max(due_on) FROM public.saas_billing_charges WHERE assinatura_id=a)<>'2027-11-05' OR (SELECT max(period_end) FROM public.saas_billing_charges WHERE assinatura_id=a)<>'2027-12-04' OR (SELECT sum(amount_kz) FROM public.saas_billing_charges WHERE assinatura_id=a)<>480000 THEN RAISE EXCEPTION 'FIXED_TERM_DAY_FIVE_FAILED'; END IF;
 IF klasse_private.saas_billing_issue(a)<>0 THEN RAISE EXCEPTION 'FIXED_TERM_DUPLICATE'; END IF;
 SELECT id INTO STRICT c FROM public.saas_billing_charges WHERE assinatura_id=a AND sequence_no=0;
 SELECT id INTO STRICT c2 FROM public.saas_billing_charges WHERE assinatura_id=a AND sequence_no=1;
 BEGIN
  INSERT INTO public.pagamentos_saas(assinatura_id,escola_id,valor_kz,metodo,status,periodo_inicio,periodo_fim) VALUES(a,s,15000,'transferencia','pendente','2026-12-05','2027-02-04') RETURNING id INTO p1;
  PERFORM klasse_private.saas_billing_allocate(p1,jsonb_build_array(jsonb_build_object('charge_id',c,'amount_kz',15000)));
  RAISE EXCEPTION 'UNEXPECTED_ACCEPTANCE';
 EXCEPTION WHEN check_violation THEN IF SQLERRM<>'SAAS_BILLING_FULL_AMOUNT_REQUIRED' THEN RAISE; END IF; END;
 BEGIN
  INSERT INTO public.pagamentos_saas(assinatura_id,escola_id,valor_kz,metodo,status,periodo_inicio,periodo_fim) VALUES(a,s,40001,'transferencia','pendente','2026-12-05','2027-02-04') RETURNING id INTO p1;
  PERFORM klasse_private.saas_billing_allocate(p1,jsonb_build_array(jsonb_build_object('charge_id',c,'amount_kz',40001)));
  RAISE EXCEPTION 'UNEXPECTED_ACCEPTANCE';
 EXCEPTION WHEN check_violation THEN IF SQLERRM<>'SAAS_BILLING_FULL_AMOUNT_REQUIRED' THEN RAISE; END IF; END;
 BEGIN
  INSERT INTO public.pagamentos_saas(assinatura_id,escola_id,valor_kz,metodo,status,periodo_inicio,periodo_fim) VALUES(a,s,40000,'transferencia','pendente','2026-12-05','2027-02-04') RETURNING id INTO p1;
  PERFORM klasse_private.saas_billing_allocate(p1,jsonb_build_array(jsonb_build_object('charge_id',c2,'amount_kz',40000)));
  RAISE EXCEPTION 'UNEXPECTED_ACCEPTANCE';
 EXCEPTION WHEN check_violation THEN IF SQLERRM<>'SAAS_BILLING_OLDEST_FIRST' THEN RAISE; END IF; END;

 INSERT INTO public.pagamentos_saas(assinatura_id,escola_id,valor_kz,metodo,status,periodo_inicio,periodo_fim) VALUES(a,s,40000,'transferencia','pendente','2026-12-05','2027-02-04') RETURNING id INTO p2;
 PERFORM klasse_private.saas_billing_allocate(p2,jsonb_build_array(jsonb_build_object('charge_id',c,'amount_kz',40000)));
 SELECT * INTO balances FROM klasse_private.saas_billing_balance(c);
 IF balances.confirmed<>0 OR balances.reserved<>40000 THEN RAISE EXCEPTION 'RESERVATION_FAILED'; END IF;
 BEGIN
  INSERT INTO public.pagamentos_saas(assinatura_id,escola_id,valor_kz,metodo,status,periodo_inicio,periodo_fim) VALUES(a,s,40000,'transferencia','pendente','2026-12-05','2027-02-04') RETURNING id INTO p1;
  PERFORM klasse_private.saas_billing_allocate(p1,jsonb_build_array(jsonb_build_object('charge_id',c2,'amount_kz',40000)));
  RAISE EXCEPTION 'UNEXPECTED_ACCEPTANCE';
 EXCEPTION WHEN check_violation THEN IF SQLERRM<>'SAAS_BILLING_OLDEST_FIRST' THEN RAISE; END IF; END;
 BEGIN
  INSERT INTO public.pagamentos_saas(assinatura_id,escola_id,valor_kz,metodo,status,periodo_inicio,periodo_fim) VALUES(a,s,40000,'transferencia','pendente','2026-12-05','2027-02-04') RETURNING id INTO p1;
  PERFORM klasse_private.saas_billing_allocate(p1,jsonb_build_array(jsonb_build_object('charge_id',c,'amount_kz',40000)));
  RAISE EXCEPTION 'UNEXPECTED_ACCEPTANCE';
 EXCEPTION WHEN check_violation THEN IF SQLERRM<>'SAAS_BILLING_CHARGE_UNAVAILABLE' THEN RAISE; END IF; END;

 UPDATE public.pagamentos_saas SET status='falhado' WHERE id=p2;
 SELECT * INTO balances FROM klasse_private.saas_billing_balance(c);
 IF balances.confirmed<>0 OR balances.reserved<>0 THEN RAISE EXCEPTION 'REJECTION_RELEASE_FAILED'; END IF;
 BEGIN
  INSERT INTO public.pagamentos_saas(assinatura_id,escola_id,valor_kz,metodo,status,periodo_inicio,periodo_fim) VALUES(a,s,80001,'transferencia','pendente','2026-12-05','2027-02-04') RETURNING id INTO p1;
  PERFORM klasse_private.saas_billing_allocate(p1,jsonb_build_array(jsonb_build_object('charge_id',c,'amount_kz',40000),jsonb_build_object('charge_id',c2,'amount_kz',40000)));
  RAISE EXCEPTION 'UNEXPECTED_ACCEPTANCE';
 EXCEPTION WHEN check_violation THEN IF SQLERRM<>'SAAS_BILLING_ALLOCATION_TOTAL_MISMATCH' THEN RAISE; END IF; END;

 SELECT * INTO balances FROM klasse_private.saas_billing_balance(c);
 IF balances.confirmed<>0 OR balances.reserved<>0 THEN RAISE EXCEPTION 'ALLOCATION_ROLLBACK_FAILED'; END IF;
 INSERT INTO public.pagamentos_saas(assinatura_id,escola_id,valor_kz,metodo,status,periodo_inicio,periodo_fim) VALUES(a,s,80000,'transferencia','confirmado','2026-12-05','2027-02-04') RETURNING id INTO p3;
 PERFORM klasse_private.saas_billing_allocate(p3,jsonb_build_array(jsonb_build_object('charge_id',c,'amount_kz',40000),jsonb_build_object('charge_id',c2,'amount_kz',40000)));
 PERFORM klasse_private.saas_billing_refresh_renewal(a);
 SELECT (data_renovacao AT TIME ZONE 'Africa/Luanda')::date INTO next_due FROM public.assinaturas WHERE id=a;
 IF next_due<>'2027-02-05' THEN RAISE EXCEPTION 'FULL_PAYMENT_RENEWAL_CURSOR_FAILED'; END IF;
 SELECT * INTO balances FROM klasse_private.saas_billing_balance(c2);
 IF balances.confirmed<>40000 OR balances.reserved<>0 THEN RAISE EXCEPTION 'MULTI_CHARGE_PAYMENT_FAILED'; END IF;
 IF has_function_privilege('authenticated','klasse_private.saas_billing_allocate(uuid,jsonb)','EXECUTE') THEN RAISE EXCEPTION 'UNSAFE_ALLOCATOR_GRANT'; END IF;
 IF has_table_privilege('authenticated','public.saas_billing_charges','INSERT') OR has_table_privilege('anon','public.saas_billing_allocations','INSERT')
 THEN RAISE EXCEPTION 'UNSAFE_DIRECT_GRANTS'; END IF;
END $test$;
ROLLBACK;
