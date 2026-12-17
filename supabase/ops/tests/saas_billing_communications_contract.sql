-- Database-owner fixture only. No email is sent and no real identity is simulated.
BEGIN;
DO $test$
DECLARE s uuid:=gen_random_uuid(); a uuid; c uuid; p uuid; ev uuid; snap jsonb; n integer; today date:=(now() AT TIME ZONE 'Africa/Luanda')::date;
BEGIN
 INSERT INTO public.escolas(id,nome,slug,login_sigla,tenant_type)
 VALUES(s,'CI communication disposable','ci-mail-'||left(s::text,8),upper(left(replace(s::text,'-',''),8)),'k12');
 INSERT INTO public.assinaturas(escola_id,plano,ciclo,status,metodo_pagamento,valor_kz,data_renovacao)
 VALUES(s,'profissional','mensal','pendente','transferencia',40000,(today+7)::timestamp AT TIME ZONE 'Africa/Luanda') RETURNING id INTO a;
 UPDATE public.assinaturas SET billing_first_due_on=today+7,billing_contract_start_on=today+7,billing_contract_months=12,billing_contract_end_on=(today+7+interval '12 months')::date WHERE id=a;
 PERFORM klasse_private.saas_billing_issue(a);
 SELECT id INTO STRICT c FROM public.saas_billing_charges WHERE assinatura_id=a AND sequence_no=0;
 INSERT INTO public.super_admin_commercial_settings(id,auto_reminders_enabled) VALUES(true,false) ON CONFLICT(id) DO UPDATE SET auto_reminders_enabled=false;
 IF public.saas_billing_queue_reminders()<>0 THEN RAISE EXCEPTION 'REMINDER_PREFERENCE_IGNORED'; END IF;
 UPDATE public.super_admin_commercial_settings SET auto_reminders_enabled=true WHERE id=true;
 PERFORM public.saas_billing_queue_reminders();
 PERFORM public.saas_billing_queue_reminders();
 SELECT count(*) INTO n FROM public.outbox_events WHERE escola_id=s AND event_type='saas_billing_email';
 IF n<>1 THEN RAISE EXCEPTION 'REMINDER_DEDUPE_FAILED'; END IF;
 SELECT id INTO STRICT ev FROM public.outbox_events WHERE escola_id=s AND event_type='saas_billing_email';
 INSERT INTO public.pagamentos_saas(assinatura_id,escola_id,valor_kz,metodo,status,periodo_inicio,periodo_fim,billing_paid_on)
 VALUES(a,s,40000,'transferencia','pendente',today+7,(today+7+interval '1 month')::date-1,today) RETURNING id INTO p;
 PERFORM klasse_private.saas_billing_allocate(p,jsonb_build_array(jsonb_build_object('charge_id',c,'amount_kz',40000)));
 UPDATE public.outbox_events SET status='processing',locked_by='outbox_worker',locked_at=now(),attempts=1 WHERE id=ev;
 IF public.saas_billing_email_context(ev)->>'skip' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'PENDING_PROOF_REMINDER_NOT_SUPPRESSED'; END IF;
 BEGIN
  PERFORM klasse_private.saas_billing_capture_confirmation(p);
  RAISE EXCEPTION 'PENDING_CONFIRMATION_ACCEPTED';
 EXCEPTION WHEN check_violation THEN IF SQLERRM<>'SAAS_BILLING_CONFIRMATION_INVALID' THEN RAISE; END IF; END;
 UPDATE public.pagamentos_saas SET status='confirmado',confirmado_em=now() WHERE id=p;
 PERFORM klasse_private.saas_billing_capture_confirmation(p);
 SELECT billing_confirmation_snapshot INTO snap FROM public.pagamentos_saas WHERE id=p;
 IF snap->>'amount_kz' IS DISTINCT FROM '40000' OR snap->>'reference' IS DISTINCT FROM ('KLS-'||upper(replace(p::text,'-',''))) OR jsonb_array_length(snap->'charges')<>1 THEN RAISE EXCEPTION 'CONFIRMATION_SNAPSHOT_INVALID'; END IF;
 UPDATE public.escolas SET nome='CI renamed school' WHERE id=s;
 PERFORM klasse_private.saas_billing_capture_confirmation(p);
 IF (SELECT billing_confirmation_snapshot FROM public.pagamentos_saas WHERE id=p) IS DISTINCT FROM snap THEN RAISE EXCEPTION 'SNAPSHOT_CHANGED_AFTER_RENAME'; END IF;
 BEGIN
   UPDATE public.pagamentos_saas SET billing_confirmation_snapshot='{}' WHERE id=p;
   RAISE EXCEPTION 'CONFIRMATION_MUTABLE';
 EXCEPTION WHEN check_violation THEN IF SQLERRM<>'SAAS_BILLING_CONFIRMATION_IMMUTABLE' THEN RAISE; END IF; END;
 IF public.saas_billing_email_context(ev)->>'skip' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'PAID_REMINDER_NOT_SUPPRESSED'; END IF;
 IF NOT klasse_private.saas_billing_queue_email(s,'confirmed',p,NULL) THEN RAISE EXCEPTION 'REVIEW_EMAIL_ENQUEUE_FAILED'; END IF;
 IF klasse_private.saas_billing_queue_email(s,'confirmed',p,NULL) THEN RAISE EXCEPTION 'REVIEW_EMAIL_DEDUPE_FAILED'; END IF;
 BEGIN
   PERFORM public.enqueue_outbox_event(s,'saas_billing_email','{}'::jsonb,gen_random_uuid(),NULL);
   RAISE EXCEPTION 'GENERIC_QUEUE_ACCEPTED_RESERVED_TOPIC';
 EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM<>'SAAS_BILLING_RESERVED_TOPIC' THEN RAISE; END IF; END;
 IF has_function_privilege('authenticated','public.saas_billing_email_context(uuid)','EXECUTE') OR has_function_privilege('anon','public.saas_billing_confirmation(uuid,uuid)','EXECUTE') OR has_function_privilege('authenticated','public.saas_billing_queue_reminders()','EXECUTE') THEN RAISE EXCEPTION 'UNSAFE_COMMUNICATION_GRANTS'; END IF;
END $test$;
ROLLBACK;
