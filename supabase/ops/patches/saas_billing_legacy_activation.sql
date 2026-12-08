-- Incremental patch: requires the installed SaaS billing workspace and continuity patches.
BEGIN;
CREATE OR REPLACE FUNCTION public.saas_billing_unconfigured_schools()
RETURNS TABLE(escola_id uuid, nome text, plano public.app_plan_tier)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.uid() IS NULL OR klasse_private.crm_admin() IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'SAAS_BILLING_FORBIDDEN' USING ERRCODE='42501';
 END IF;
 RETURN QUERY SELECT e.id,e.nome::text,e.plano_atual
 FROM public.escolas e
 WHERE e.tenant_type='k12' AND e.status='ativa'
 AND NOT EXISTS(SELECT 1 FROM public.assinaturas a WHERE a.escola_id=e.id)
 ORDER BY e.nome,e.id;
END $$;
REVOKE ALL ON FUNCTION public.saas_billing_unconfigured_schools() FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.saas_billing_unconfigured_schools() TO authenticated;

CREATE OR REPLACE FUNCTION public.saas_billing_activate_legacy(
 p_school uuid,p_expected_plan public.app_plan_tier,p_amount integer,p_contract_start date,p_first_due date,p_contract_months integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE e public.escolas%ROWTYPE; a public.assinaturas%ROWTYPE; result jsonb;
BEGIN
 IF auth.uid() IS NULL OR klasse_private.crm_admin() IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'SAAS_BILLING_FORBIDDEN' USING ERRCODE='42501';
 END IF;
 SELECT * INTO e FROM public.escolas WHERE id=p_school FOR UPDATE;
 IF NOT FOUND OR e.tenant_type IS DISTINCT FROM 'k12' OR e.status IS DISTINCT FROM 'ativa' OR e.plano_atual IS NULL OR e.plano_atual IS DISTINCT FROM p_expected_plan
 OR p_amount IS NULL OR p_amount NOT BETWEEN 1 AND 100000000
 OR p_contract_start IS NULL OR p_first_due IS NULL OR p_contract_months IS NULL
 OR p_contract_months NOT BETWEEN 1 AND 60
 THEN RAISE EXCEPTION 'SAAS_BILLING_START_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
 -- Identical retry after a lost response must not create another contract.
 SELECT * INTO a FROM public.assinaturas WHERE escola_id=e.id AND origem_registo='legacy_manual_activation'
 ORDER BY created_at DESC,id DESC LIMIT 1 FOR UPDATE;
 IF FOUND THEN
  IF a.status IN ('activa','pendente') AND a.valor_kz=p_amount AND a.plano=e.plano_atual AND a.ciclo='mensal'
  AND a.billing_contract_start_on=p_contract_start AND a.billing_first_due_on=p_first_due
  AND a.billing_contract_months=p_contract_months
  AND (SELECT count(*) FROM public.assinaturas WHERE escola_id=e.id AND status<>'cancelada')=1 THEN
   RETURN jsonb_build_object('ok',true,'already_started',true,'subscription_id',a.id);
  END IF;
  RAISE EXCEPTION 'SAAS_BILLING_START_CONFLICT' USING ERRCODE='23514';
 END IF;
 -- Never replace an existing contract, adopt a CRM agreement or infer a historic payment.
 IF EXISTS(SELECT 1 FROM public.assinaturas WHERE escola_id=e.id)
 OR EXISTS(SELECT 1 FROM public.pagamentos_saas WHERE escola_id=e.id)
 OR EXISTS(SELECT 1 FROM public.saas_billing_charges WHERE escola_id=e.id)
 THEN RAISE EXCEPTION 'SAAS_BILLING_LEGACY_RECONCILIATION_REQUIRED' USING ERRCODE='23514'; END IF;
 IF EXISTS(SELECT 1 FROM public.onboarding_requests o WHERE o.status<>'cancelado'
 AND (o.escola_id=e.id OR (o.escola_id IS NULL AND (o.crm_lead_id IS NOT NULL OR o.condicoes_publicadas IS NOT NULL)
 AND nullif(regexp_replace(coalesce(e.nif,''),'[^0-9]','','g'),'') IS NOT NULL
 AND regexp_replace(coalesce(o.escola_nif,''),'[^0-9]','','g')=regexp_replace(e.nif,'[^0-9]','','g'))))
 THEN RAISE EXCEPTION 'SAAS_BILLING_CRM_RECONCILIATION_REQUIRED' USING ERRCODE='23514'; END IF;
 PERFORM klasse_private.saas_billing_check_legacy_window(e.id,p_first_due,false);
 INSERT INTO public.assinaturas(escola_id,plano,ciclo,status,metodo_pagamento,valor_kz,data_inicio,data_renovacao,origem_registo,motivo_origem)
 VALUES(e.id,e.plano_atual,'mensal','pendente','transferencia',p_amount,
 p_contract_start::timestamp AT TIME ZONE 'Africa/Luanda',p_first_due::timestamp AT TIME ZONE 'Africa/Luanda',
 'legacy_manual_activation','Condições comerciais confirmadas pelo Super Admin') RETURNING * INTO a;
 result:=public.saas_billing_start(a.id,p_first_due,p_contract_start,p_contract_months,'[]'::jsonb);
 IF result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'SAAS_BILLING_START_FAILED'; END IF;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
 VALUES(e.id,auth.uid(),'SAAS_BILLING_LEGACY_ACTIVATION','assinaturas',a.id::text,'super-admin',
 jsonb_build_object('amount_kz',p_amount,'contract_start',p_contract_start,'first_due',p_first_due,'months',p_contract_months));
 RETURN result||jsonb_build_object('subscription_id',a.id);
END $$;
REVOKE ALL ON FUNCTION public.saas_billing_activate_legacy(uuid,public.app_plan_tier,integer,date,date,integer) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.saas_billing_activate_legacy(uuid,public.app_plan_tier,integer,date,date,integer) TO authenticated;
COMMIT;
