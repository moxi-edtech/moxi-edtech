BEGIN;
DO $test$
DECLARE s uuid:=gen_random_uuid(); a uuid; p uuid; t date:=(now() AT TIME ZONE 'Africa/Luanda')::date;
BEGIN
 INSERT INTO public.escolas(id,nome,slug,login_sigla,tenant_type) VALUES(s,'CI legacy subscription','ci-legacy-'||left(s::text,8),upper(left(replace(s::text,'-',''),8)),'k12');
 INSERT INTO public.assinaturas(escola_id,plano,ciclo,status,metodo_pagamento,valor_kz,data_renovacao) VALUES(s,'premium','mensal','activa','transferencia',140000,(t-30)::timestamp AT TIME ZONE 'Africa/Luanda') RETURNING id INTO a;
 BEGIN
  PERFORM klasse_private.saas_billing_check_legacy_window(s,t-30,false);
  RAISE EXCEPTION 'BACKDATED_LEGACY_ALLOWED';
 EXCEPTION WHEN check_violation THEN IF SQLERRM<>'SAAS_BILLING_LEGACY_BACKDATED' THEN RAISE; END IF; END;
 PERFORM klasse_private.saas_billing_check_legacy_window(s,t,false);
 PERFORM klasse_private.saas_billing_check_legacy_window(s,t-30,true);
 INSERT INTO public.pagamentos_saas(assinatura_id,escola_id,valor_kz,metodo,status,periodo_inicio,periodo_fim) VALUES(a,s,140000,'transferencia','confirmado',t-31,t-1) RETURNING id INTO p;
 PERFORM klasse_private.saas_billing_check_legacy_window(s,t,false);
 BEGIN
  PERFORM klasse_private.saas_billing_check_legacy_window(s,t-1,true);
  RAISE EXCEPTION 'DUPLICATE_PERIOD_ALLOWED';
 EXCEPTION WHEN check_violation THEN IF SQLERRM<>'SAAS_BILLING_LEGACY_OVERLAP' THEN RAISE; END IF; END;
 UPDATE public.pagamentos_saas SET status='pendente' WHERE id=p;
 BEGIN
  PERFORM klasse_private.saas_billing_check_legacy_window(s,t,false);
  RAISE EXCEPTION 'PENDING_LEGACY_ALLOWED';
 EXCEPTION WHEN check_violation THEN IF SQLERRM<>'SAAS_BILLING_LEGACY_PENDING' THEN RAISE; END IF; END;
 UPDATE public.pagamentos_saas SET status='falhado' WHERE id=p;
 PERFORM klasse_private.saas_billing_check_legacy_window(s,t,false);
 IF EXISTS(SELECT 1 FROM public.saas_billing_charges WHERE assinatura_id=a) THEN RAISE EXCEPTION 'INVENTED_CHARGES'; END IF;
 IF has_function_privilege('authenticated','klasse_private.saas_billing_check_legacy_window(uuid,date,boolean)','EXECUTE') THEN RAISE EXCEPTION 'LEGACY_HELPER_EXPOSED'; END IF;
END $test$;
ROLLBACK;
