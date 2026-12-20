-- Incremental legacy continuity patch; assumes #562 installed. No data backfill.
BEGIN;
-- Existing manual subscriptions have no proven historic debt. Start prospectively.
-- Confirmed legacy periods remain immutable history and must not be billed twice.
CREATE OR REPLACE FUNCTION klasse_private.saas_billing_check_legacy_window(p_school uuid,p_first_due date,p_published_calendar boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_first_due IS NULL OR (p_published_calendar IS DISTINCT FROM true AND p_first_due<(now() AT TIME ZONE 'Africa/Luanda')::date) THEN
   RAISE EXCEPTION 'SAAS_BILLING_LEGACY_BACKDATED' USING ERRCODE='23514';
 END IF;
 IF EXISTS(SELECT 1 FROM public.pagamentos_saas p WHERE p.escola_id=p_school AND p.status='pendente') THEN
   RAISE EXCEPTION 'SAAS_BILLING_LEGACY_PENDING' USING ERRCODE='23514';
 END IF;
 IF EXISTS(SELECT 1 FROM public.pagamentos_saas p WHERE p.escola_id=p_school AND p.status='confirmado' AND (p.periodo_fim IS NULL OR p.periodo_fim>=p_first_due)) THEN
   RAISE EXCEPTION 'SAAS_BILLING_LEGACY_OVERLAP' USING ERRCODE='23514';
 END IF;
END $$;
REVOKE ALL ON FUNCTION klasse_private.saas_billing_check_legacy_window(uuid,date,boolean) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION public.saas_billing_start(p_subscription uuid,p_first_due date,p_contract_start date,p_contract_months integer,p_crm_allocations jsonb DEFAULT '[]'::jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.assinaturas%ROWTYPE; r public.crm_payment_confirmations%ROWTYPE;
 n integer; pid uuid; v_commission jsonb; v_count integer; v_end date; v_request public.onboarding_requests%ROWTYPE; v_terms jsonb; v_calendar jsonb; entry record; mapping jsonb; expected jsonb; actual jsonb; ids uuid[]:='{}'; imported integer:=0; v_start date; v_finish date;
BEGIN
 IF NOT klasse_private.crm_admin() THEN RAISE EXCEPTION 'SAAS_BILLING_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT * INTO STRICT a FROM public.assinaturas WHERE id=p_subscription;
 PERFORM 1 FROM public.escolas WHERE id=a.escola_id FOR UPDATE;
 SELECT * INTO STRICT a FROM public.assinaturas WHERE id=p_subscription FOR UPDATE;
 IF p_contract_start IS NULL OR p_contract_months IS NULL OR p_contract_months NOT BETWEEN 1 AND 60 THEN RAISE EXCEPTION 'SAAS_BILLING_START_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
 IF jsonb_typeof(p_crm_allocations) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'SAAS_BILLING_INVALID_ALLOCATION' USING ERRCODE='22023'; END IF;
 IF jsonb_array_length(p_crm_allocations)>120 THEN RAISE EXCEPTION 'SAAS_BILLING_INVALID_ALLOCATION' USING ERRCODE='22023'; END IF;
 v_end:=(p_contract_start+make_interval(months=>p_contract_months))::date;
 IF NOT EXISTS(SELECT 1 FROM public.escolas e WHERE e.id=a.escola_id AND e.tenant_type='k12')
 OR a.status NOT IN ('activa','pendente') OR a.metodo_pagamento<>'transferencia' OR a.valor_kz<=0
 OR p_contract_start IS NULL OR p_contract_months IS NULL OR p_contract_months NOT BETWEEN 1 AND 60
 OR (a.ciclo='anual' AND p_contract_months%12<>0)
 OR p_first_due IS NULL OR p_first_due<p_contract_start OR p_first_due>=v_end
 OR p_first_due<(now() AT TIME ZONE 'Africa/Luanda')::date-365
 OR p_first_due>(now() AT TIME ZONE 'Africa/Luanda')::date+365
 THEN RAISE EXCEPTION 'SAAS_BILLING_START_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
 IF a.billing_first_due_on IS NOT NULL THEN
   IF a.billing_first_due_on IS DISTINCT FROM p_first_due OR a.billing_contract_start_on IS DISTINCT FROM p_contract_start OR a.billing_contract_months IS DISTINCT FROM p_contract_months
   THEN RAISE EXCEPTION 'SAAS_BILLING_START_CONFLICT' USING ERRCODE='23514'; END IF;
   SELECT coalesce(jsonb_agg(jsonb_build_object('payment_id',q.crm_payment_confirmation_id,'allocations',q.allocations) ORDER BY q.crm_payment_confirmation_id),'[]'::jsonb) INTO actual
   FROM (SELECT p.crm_payment_confirmation_id,jsonb_agg(jsonb_build_object('sequence_no',c.sequence_no,'amount_kz',al.amount_kz) ORDER BY c.sequence_no) allocations
    FROM public.pagamentos_saas p JOIN public.saas_billing_allocations al ON al.payment_id=p.id JOIN public.saas_billing_charges c ON c.id=al.charge_id
    WHERE p.assinatura_id=a.id AND p.crm_payment_confirmation_id IS NOT NULL GROUP BY p.crm_payment_confirmation_id) q;
   SELECT coalesce(jsonb_agg(jsonb_build_object('payment_id',x.payment_id,'allocations',(SELECT jsonb_agg(jsonb_build_object('sequence_no',v.sequence_no,'amount_kz',v.amount_kz) ORDER BY v.sequence_no) FROM jsonb_to_recordset(x.allocations) v(sequence_no integer,amount_kz integer))) ORDER BY x.payment_id),'[]'::jsonb) INTO expected FROM jsonb_to_recordset(p_crm_allocations) x(payment_id uuid,allocations jsonb);
   IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'SAAS_BILLING_START_CONFLICT' USING ERRCODE='23514'; END IF;
   RETURN jsonb_build_object('ok',true,'already_started',true);
 END IF;
 -- Linked CRM terms are authoritative. Do not permit a different schedule or price.
 SELECT count(*) INTO n FROM public.onboarding_requests o WHERE o.escola_id=a.escola_id AND o.status='activo' AND NOT o.crm_intake_only;
 IF n>1 THEN RAISE EXCEPTION 'SAAS_BILLING_CRM_RECONCILIATION_REQUIRED' USING ERRCODE='23514'; END IF;
 IF n=1 THEN
   SELECT * INTO STRICT v_request FROM public.onboarding_requests o WHERE o.escola_id=a.escola_id AND o.status='activo' AND NOT o.crm_intake_only;
   v_terms:=v_request.condicoes_publicadas; v_calendar:=v_terms->'calendario_contrato';
   IF jsonb_typeof(v_calendar) IS DISTINCT FROM 'object' OR v_terms->>'plano' IS DISTINCT FROM a.plano::text
   OR v_terms->>'mensalidade_kz' IS DISTINCT FROM a.valor_kz::text OR a.ciclo<>'mensal'
   OR v_calendar->>'inicio' IS DISTINCT FROM p_contract_start::text
   OR v_calendar->>'primeiro_vencimento' IS DISTINCT FROM p_first_due::text
   OR v_calendar->>'meses' IS DISTINCT FROM p_contract_months::text
   OR p_first_due<p_contract_start+coalesce((v_terms->>'dias_teste')::integer,0)
   THEN RAISE EXCEPTION 'SAAS_BILLING_CRM_TERMS_MISMATCH' USING ERRCODE='23514'; END IF;
 END IF;
 PERFORM 1 FROM public.crm_leads l WHERE EXISTS(SELECT 1 FROM public.onboarding_requests o WHERE o.escola_id=a.escola_id AND o.crm_lead_id=l.id) ORDER BY l.id FOR UPDATE;
 SELECT count(*) INTO n FROM public.assinaturas WHERE escola_id=a.escola_id AND status<>'cancelada';
 IF n<>1 THEN RAISE EXCEPTION 'SAAS_BILLING_LEGACY_RECONCILIATION_REQUIRED' USING ERRCODE='23514'; END IF;
 PERFORM klasse_private.saas_billing_check_legacy_window(a.escola_id,p_first_due,v_request.id IS NOT NULL);
 -- No automatic activation-fee invoicing; preserve all CRM records.
 SELECT count(*) INTO v_count FROM public.crm_payment_confirmations x
 WHERE x.kind='mensalidade' AND x.voided_at IS NULL AND EXISTS(SELECT 1 FROM public.onboarding_requests o WHERE o.escola_id=a.escola_id AND o.crm_lead_id=x.crm_lead_id);
 IF v_count<>jsonb_array_length(p_crm_allocations) THEN RAISE EXCEPTION 'SAAS_BILLING_CRM_RECONCILIATION_REQUIRED' USING ERRCODE='23514'; END IF;
 UPDATE public.assinaturas SET billing_first_due_on=p_first_due,billing_contract_start_on=p_contract_start,billing_contract_months=p_contract_months,billing_contract_end_on=v_end,billing_onboarding_id=v_request.id WHERE id=a.id;
 PERFORM klasse_private.saas_billing_issue(a.id);
 FOR entry IN SELECT x.* FROM jsonb_to_recordset(p_crm_allocations) x(payment_id uuid,allocations jsonb)
 ORDER BY (SELECT min(y.sequence_no) FROM jsonb_to_recordset(x.allocations) y(sequence_no integer)),x.payment_id LOOP
   IF entry.payment_id IS NULL OR entry.payment_id=ANY(ids) OR jsonb_typeof(entry.allocations) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'SAAS_BILLING_INVALID_ALLOCATION' USING ERRCODE='22023'; END IF;
   IF jsonb_array_length(entry.allocations) NOT BETWEEN 1 AND 60 THEN RAISE EXCEPTION 'SAAS_BILLING_INVALID_ALLOCATION' USING ERRCODE='22023'; END IF;
   ids:=array_append(ids,entry.payment_id);
   SELECT x.* INTO r FROM public.crm_payment_confirmations x WHERE x.id=entry.payment_id AND x.kind='mensalidade'
    AND x.voided_at IS NULL AND EXISTS(SELECT 1 FROM public.onboarding_requests o WHERE o.escola_id=a.escola_id AND o.crm_lead_id=x.crm_lead_id) FOR UPDATE;
   IF NOT FOUND OR r.amount_kz NOT BETWEEN 1 AND 2147483647 OR EXISTS(SELECT 1 FROM public.partner_commissions pc WHERE pc.crm_lead_id=r.crm_lead_id AND pc.tipo='recorrente' AND pc.pagamento_saas_id IS NULL) THEN RAISE EXCEPTION 'SAAS_BILLING_CRM_AMOUNT_OR_OWNER_MISMATCH' USING ERRCODE='23514'; END IF;
   SELECT jsonb_agg(jsonb_build_object('charge_id',c.id,'amount_kz',x.amount_kz) ORDER BY c.id),count(*),min(c.due_on),max(c.period_end)
   INTO mapping,n,v_start,v_finish FROM jsonb_to_recordset(entry.allocations) x(sequence_no integer,amount_kz integer)
    JOIN public.saas_billing_charges c ON c.assinatura_id=a.id AND c.sequence_no=x.sequence_no;
   IF n<>jsonb_array_length(entry.allocations) OR n=0 THEN RAISE EXCEPTION 'SAAS_BILLING_CHARGE_UNAVAILABLE' USING ERRCODE='23514'; END IF;
   INSERT INTO public.pagamentos_saas(assinatura_id,escola_id,valor_kz,metodo,status,referencia_ext,confirmado_por,confirmado_em,periodo_inicio,periodo_fim,crm_payment_confirmation_id,billing_paid_on)
   VALUES(a.id,a.escola_id,r.amount_kz::integer,'transferencia','confirmado',r.reference,r.confirmed_by,r.confirmed_at,v_start,v_finish,r.id,r.paid_on) RETURNING id INTO pid;
   PERFORM klasse_private.saas_billing_allocate(pid,mapping);
   PERFORM klasse_private.saas_billing_capture_confirmation(pid);
   v_commission:=public.generate_partner_commission_for_saas_payment(pid,auth.uid());
   IF coalesce((v_commission->>'ok')::boolean,false) IS NOT TRUE THEN RAISE EXCEPTION 'SAAS_BILLING_COMMISSION_FAILED'; END IF;
   imported:=imported+1;
 END LOOP;
 IF imported>0 AND NOT EXISTS(SELECT 1 FROM public.saas_billing_charges c WHERE c.assinatura_id=a.id AND c.sequence_no=0 AND (SELECT b.confirmed FROM klasse_private.saas_billing_balance(c.id)b)<c.amount_kz) THEN
   UPDATE public.assinaturas SET status='activa' WHERE id=a.id AND status='pendente';
 END IF;
 PERFORM klasse_private.saas_billing_refresh_renewal(a.id);
 RETURN jsonb_build_object('ok',true,'imported_count',imported);
END $$;

CREATE OR REPLACE FUNCTION public.saas_billing_workspace(p_school uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.assinaturas%ROWTYPE; n integer; charges jsonb; payments jsonb; bank jsonb; crm jsonb:='[]'::jsonb; v_calendar jsonb; contracts jsonb; v_linked boolean:=false; v_pending integer:=0; v_confirmed_through date; today date:=(now() AT TIME ZONE 'Africa/Luanda')::date;
BEGIN
 IF NOT klasse_private.crm_admin() AND NOT klasse_private.saas_school_billing_access(p_school) THEN RAISE EXCEPTION 'SAAS_BILLING_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.escolas e WHERE e.id=p_school AND e.tenant_type='k12') THEN RETURN jsonb_build_object('state','not_applicable'); END IF;
 SELECT count(*) INTO n FROM public.assinaturas WHERE escola_id=p_school AND status<>'cancelada';
 IF n>1 THEN RETURN jsonb_build_object('state','reconciliation_required'); END IF;
 SELECT * INTO a FROM public.assinaturas WHERE escola_id=p_school AND status<>'cancelada';
 IF NOT FOUND THEN RETURN jsonb_build_object('state','no_subscription'); END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.id,'due_on',c.due_on,'period_end',c.period_end,'amount_kz',c.amount_kz,'subscription_id',c.assinatura_id,'confirmed_kz',b.confirmed,'pending_kz',b.reserved,'remaining_kz',c.amount_kz-b.confirmed,'available_kz',c.amount_kz-b.confirmed-b.reserved,'status',
 CASE WHEN b.confirmed=c.amount_kz THEN 'paid'
 WHEN b.reserved>0 THEN 'pending'
 WHEN c.due_on<today THEN 'overdue' WHEN c.due_on>today THEN 'future' ELSE 'open' END) ORDER BY c.due_on),'[]'::jsonb) INTO charges
 FROM public.saas_billing_charges c CROSS JOIN LATERAL klasse_private.saas_billing_balance(c.id)b WHERE c.escola_id=p_school AND (c.assinatura_id=a.id OR EXISTS(SELECT 1 FROM public.assinaturas z WHERE z.id=c.assinatura_id AND z.billing_contract_end_on IS NOT NULL AND z.status='cancelada'));
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'status',p.status,'valor_kz',p.valor_kz,'created_at',p.created_at,'periodo_inicio',p.periodo_inicio,'periodo_fim',p.periodo_fim,'proof_path',coalesce(p.billing_proof_path,CASE WHEN split_part(p.comprovativo_url,'/storage/v1/object/public/billing-proofs/',2) LIKE p.escola_id::text||'/%' THEN split_part(p.comprovativo_url,'/storage/v1/object/public/billing-proofs/',2) END),'from_crm',p.crm_payment_confirmation_id IS NOT NULL,'paid_on',p.billing_paid_on,'reject_reason',p.billing_reject_reason,'confirmation_available',p.status='confirmado' AND p.billing_confirmation_snapshot IS NOT NULL,'charge_ids',coalesce((SELECT jsonb_agg(al.charge_id) FROM public.saas_billing_allocations al WHERE al.payment_id=p.id),'[]'::jsonb),'allocations',coalesce((SELECT jsonb_agg(jsonb_build_object('charge_id',al.charge_id,'amount_kz',al.amount_kz)) FROM public.saas_billing_allocations al WHERE al.payment_id=p.id),'[]'::jsonb)) ORDER BY p.created_at DESC),'[]'::jsonb) INTO payments
 FROM public.pagamentos_saas p JOIN public.assinaturas z ON z.id=p.assinatura_id AND z.escola_id=p.escola_id WHERE p.escola_id=a.escola_id;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',z.id,'plano',z.plano,'valor_kz',z.valor_kz,'inicio',z.billing_contract_start_on,'fim',z.billing_contract_end_on) ORDER BY z.billing_contract_start_on DESC),'[]'::jsonb) INTO contracts FROM public.assinaturas z WHERE z.escola_id=p_school AND z.billing_contract_end_on IS NOT NULL AND z.status='cancelada';
 SELECT jsonb_build_object('banco',s.banco,'titular',s.titular_conta,'iban',s.iban,'conta',s.numero_conta,'kwik',s.kwik_chave) INTO bank FROM public.super_admin_commercial_settings s WHERE s.id=true;
 IF klasse_private.crm_admin() AND a.billing_first_due_on IS NULL THEN
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'amount_kz',x.amount_kz,'paid_on',x.paid_on,'reference',x.reference) ORDER BY x.paid_on),'[]'::jsonb) INTO crm
 FROM public.crm_payment_confirmations x WHERE x.kind='mensalidade' AND x.voided_at IS NULL AND EXISTS(SELECT 1 FROM public.onboarding_requests o WHERE o.escola_id=p_school AND o.crm_lead_id=x.crm_lead_id);
 END IF;
 IF a.billing_first_due_on IS NULL AND klasse_private.crm_admin() THEN
 SELECT EXISTS(SELECT 1 FROM public.onboarding_requests o WHERE o.escola_id=p_school AND o.status='activo' AND NOT o.crm_intake_only) INTO v_linked;
 SELECT CASE WHEN jsonb_typeof(o.condicoes_publicadas->'calendario_contrato')='object' THEN o.condicoes_publicadas->'calendario_contrato' END INTO v_calendar FROM public.onboarding_requests o WHERE o.escola_id=p_school AND o.status='activo' AND NOT o.crm_intake_only ORDER BY o.id LIMIT 1;
 SELECT count(*) FILTER(WHERE p.status='pendente'),max(p.periodo_fim) FILTER(WHERE p.status='confirmado') INTO v_pending,v_confirmed_through FROM public.pagamentos_saas p WHERE p.escola_id=p_school;
 END IF;
 RETURN jsonb_build_object('state',CASE WHEN a.billing_first_due_on IS NULL THEN 'not_started' ELSE 'ready' END,
 'subscription',jsonb_build_object('id',a.id,'plano',a.plano,'ciclo',a.ciclo,'status',a.status,'valor_kz',a.valor_kz,'metodo_pagamento',a.metodo_pagamento,'data_renovacao',a.data_renovacao,'registered_start',(a.data_inicio AT TIME ZONE 'Africa/Luanda')::date,'contract_start',a.billing_contract_start_on,'contract_end',a.billing_contract_end_on,'contract_months',a.billing_contract_months,'first_due',a.billing_first_due_on,'contract_expired',a.billing_contract_end_on<=today,'payment_reference','KLASSE-'||upper(replace(p_school::text,'-',''))),
 'charges',charges,'payments',payments,'bank',bank,'crm_confirmations',crm,'contract_calendar',v_calendar,'linked_onboarding',v_linked,'legacy_pending',v_pending,'legacy_confirmed_through',v_confirmed_through,'previous_contracts',contracts);
END $$;

COMMIT;
