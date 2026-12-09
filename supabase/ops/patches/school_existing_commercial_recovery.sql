-- Incremental candidate: one shared private subscription writer; existing public provisioning RPC extended with an explicit arity.
-- Existing two/three-argument calls remain unchanged. Validate installed signatures, ACLs and PostgreSQL 17 before deployment.
BEGIN;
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
 SELECT count(*) INTO n FROM public.onboarding_requests o WHERE o.escola_id=a.escola_id AND NOT o.crm_intake_only AND (
 o.status='activo' OR (o.status='em_configuracao' AND o.condicoes_publicadas IS NOT NULL AND EXISTS(
 SELECT 1 FROM public.crm_leads l WHERE l.id=o.crm_lead_id AND l.onboarding_request_id=o.id AND l.archived_at IS NULL
 AND l.converted_at IS NOT NULL AND l.etapa='ganho' AND l.commercial_status='aceite_comercial' AND l.aceite_comercial_at IS NOT NULL)));
 IF n>1 THEN RAISE EXCEPTION 'SAAS_BILLING_CRM_RECONCILIATION_REQUIRED' USING ERRCODE='23514'; END IF;
 IF n=1 THEN
   SELECT * INTO STRICT v_request FROM public.onboarding_requests o WHERE o.escola_id=a.escola_id AND NOT o.crm_intake_only AND (
 o.status='activo' OR (o.status='em_configuracao' AND o.condicoes_publicadas IS NOT NULL AND EXISTS(
 SELECT 1 FROM public.crm_leads l WHERE l.id=o.crm_lead_id AND l.onboarding_request_id=o.id AND l.archived_at IS NULL
 AND l.converted_at IS NOT NULL AND l.etapa='ganho' AND l.commercial_status='aceite_comercial' AND l.aceite_comercial_at IS NOT NULL)));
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
CREATE OR REPLACE FUNCTION klasse_private.ensure_onboarding_subscription(p_request_id uuid,p_escola_id uuid,p_actor_id uuid,p_contract_start date,p_first_due date)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $shared$
DECLARE
v_afiliado_codigo text;
    v_afiliado_id uuid;
    v_membro_id uuid;
    v_taxa_ativacao integer;
    v_trial_days integer;
    v_plano_interesse text;
    v_plan_tier public.app_plan_tier;
    v_valor_mensal integer;
    v_data_renovacao timestamptz;
    v_terms jsonb;
    v_existing public.assinaturas%ROWTYPE;
    v_req public.onboarding_requests%ROWTYPE;
    v_subscription_id uuid;
  BEGIN
    IF NOT coalesce(klasse_private.crm_admin(),false) OR p_actor_id IS DISTINCT FROM auth.uid() THEN
      RAISE EXCEPTION 'ONBOARDING_FORBIDDEN' USING ERRCODE='42501';
    END IF;
    SELECT * INTO STRICT v_req FROM public.onboarding_requests WHERE id=p_request_id FOR UPDATE;
    PERFORM 1 FROM public.escolas WHERE id=p_escola_id AND status='ativa' AND tenant_type='k12' FOR UPDATE;
    IF NOT FOUND OR v_req.escola_id IS DISTINCT FROM p_escola_id OR v_req.crm_intake_only OR v_req.status NOT IN ('activo','em_configuracao') THEN
      RAISE EXCEPTION 'COMMERCIAL_RECOVERY_IDENTITY_OR_STATE' USING ERRCODE='23514';
    END IF;
    v_afiliado_codigo := upper(trim(coalesce(v_req.financeiro->>'influencer_codigo', '')));
    v_terms := v_req.condicoes_publicadas;
    IF v_terms IS NOT NULL THEN
      v_plano_interesse := v_terms->>'plano';
      v_valor_mensal := (v_terms->>'mensalidade_kz')::integer;
      v_trial_days := (v_terms->>'dias_teste')::integer;
      v_taxa_ativacao := (v_terms->>'taxa_ativacao_kz')::integer;
    ELSE
      v_plano_interesse := v_req.financeiro->>'plano_interesse';
      v_valor_mensal := nullif(v_req.financeiro->>'mensalidade_kz','')::integer;
      v_trial_days := nullif(v_req.financeiro->>'trial_days','')::integer;
      v_taxa_ativacao := nullif(v_req.financeiro->>'taxa_ativacao','')::integer;
      IF v_req.crm_lead_id IS NOT NULL AND (v_plano_interesse IS NULL OR v_valor_mensal IS NULL OR v_trial_days IS NULL OR v_taxa_ativacao IS NULL) THEN
        RAISE EXCEPTION 'Condições comerciais incompletas. Confirme o CRM antes de provisionar.' USING ERRCODE='23514';
      END IF;
      v_plano_interesse := coalesce(v_plano_interesse, 'essencial');
      v_trial_days := coalesce(v_trial_days, 15);
      v_taxa_ativacao := coalesce(v_taxa_ativacao, 50000);
    END IF;
    IF v_plano_interesse IS NULL OR v_plano_interesse NOT IN ('essencial','profissional','premium') OR
       v_trial_days IS NULL OR v_trial_days NOT BETWEEN 0 AND 30 OR
       v_taxa_ativacao IS NULL OR v_taxa_ativacao NOT BETWEEN 0 AND 100000000 OR
       (v_terms IS NOT NULL AND v_valor_mensal IS NULL) OR
       (v_valor_mensal IS NOT NULL AND v_valor_mensal NOT BETWEEN 0 AND 100000000) THEN
      RAISE EXCEPTION 'Condições comerciais inválidas.' USING ERRCODE='23514';
    END IF;
    v_plan_tier := v_plano_interesse::public.app_plan_tier;
    IF v_valor_mensal IS NULL THEN
      SELECT price_mensal_kz INTO v_valor_mensal FROM public.app_plan_limits WHERE plan=v_plan_tier;
      IF v_valor_mensal IS NULL THEN RAISE EXCEPTION 'Preço do plano não configurado.' USING ERRCODE='23514'; END IF;
    END IF;
    v_data_renovacao := CASE WHEN p_first_due IS NOT NULL THEN p_first_due::timestamp AT TIME ZONE 'Africa/Luanda' ELSE now() + make_interval(days=>v_trial_days) END;
    -- Never silently overwrite an existing subscription or infer payment from CRM.
    IF (SELECT count(*) FROM public.assinaturas WHERE escola_id=p_escola_id AND status IN ('activa','pendente')) > 1 THEN
      RAISE EXCEPTION 'Assinaturas concorrentes: regularização necessária.' USING ERRCODE='23514';
    END IF;
    SELECT * INTO v_existing FROM public.assinaturas WHERE escola_id=p_escola_id AND status IN ('activa','pendente') FOR UPDATE;
    IF FOUND AND (v_existing.plano IS DISTINCT FROM v_plan_tier OR v_existing.valor_kz IS DISTINCT FROM v_valor_mensal OR v_existing.ciclo IS DISTINCT FROM 'mensal') THEN
      RAISE EXCEPTION 'Assinatura existente diverge das condições comerciais.' USING ERRCODE='23514';
    END IF;
    -- Insert active/pending subscription with custom trial duration
    v_subscription_id:=v_existing.id;
    IF v_subscription_id IS NULL THEN
      INSERT INTO public.assinaturas (
        escola_id,
        plano,
        ciclo,
        status,
        metodo_pagamento,
        valor_kz,
        data_inicio,
        data_renovacao,
        notas_internas
      )
      VALUES (
        p_escola_id,
        v_plan_tier,
        'mensal',
        'pendente',
        'transferencia',
        v_valor_mensal,
        CASE WHEN p_contract_start IS NOT NULL THEN p_contract_start::timestamp AT TIME ZONE 'Africa/Luanda' ELSE now() END,
        v_data_renovacao,
        'Criada automaticamente via onboarding. Trial de ' || v_trial_days || ' dias.'
      ) RETURNING id INTO v_subscription_id;
    END IF;

    UPDATE public.escolas SET plano_atual=v_plan_tier WHERE id=p_escola_id AND plano_atual IS DISTINCT FROM v_plan_tier;

    -- Insert 100% activation commission
    IF v_afiliado_codigo <> '' THEN
      SELECT id INTO v_afiliado_id
      FROM public.afiliados
      WHERE codigo = v_afiliado_codigo AND ativo = true
      LIMIT 1;

      IF v_afiliado_id IS NOT NULL THEN
        v_membro_id := nullif(v_req.financeiro->>'converted_by_membro_id', '')::uuid;
        -- The reconciled commercial snapshot supplies the activation fee (including zero).

        IF v_taxa_ativacao > 0 THEN
        INSERT INTO public.partner_commissions (
          afiliado_id,
          afiliado_codigo,
          membro_id,
          escola_id,
          onboarding_request_id,
          crm_lead_id,
          tipo,
          base_valor_kz,
          percentual,
          valor_kz,
          status,
          due_at,
          metadata
        )
        VALUES (
          v_afiliado_id,
          v_afiliado_codigo,
          v_membro_id,
          p_escola_id,
          v_req.id,
          v_req.crm_lead_id,
          'ativacao',
          v_taxa_ativacao,
          1.0000,
          v_taxa_ativacao,
          'pending',
          now() + interval '7 days',
          jsonb_build_object(
            'source', 'onboarding_provisioning',
            'generated_by', 'provisionar_escola_from_onboarding',
            'actor_id', p_actor_id
          )
        )
        ON CONFLICT DO NOTHING;
        END IF;
      END IF;
    END IF;
RETURN v_subscription_id;
END $shared$;
REVOKE ALL ON FUNCTION klasse_private.ensure_onboarding_subscription(uuid,uuid,uuid,date,date) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION public.provisionar_escola_from_onboarding(p_request_id uuid, p_escola_id uuid, p_actor_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions'
AS $function$
DECLARE
  v_req public.onboarding_requests%ROWTYPE;
  v_ano_letivo_id uuid;
  v_classe record;
  v_classe_id uuid;
  v_turno text;
  v_classe_slug text;
  v_turma_count int;
  v_turma_index int;
  v_turma_letra text;
  v_inserted_classes int := 0;
  v_inserted_turmas int := 0;
  v_total_steps int := 0;
  v_pending_steps int := 0;
  v_calendar public.calendarios_oficiais_anos%ROWTYPE;
  v_school public.escolas%ROWTYPE;
  v_result jsonb;
BEGIN
  IF NOT coalesce(klasse_private.crm_admin(),false) THEN
    RAISE EXCEPTION 'ONBOARDING_FORBIDDEN' USING ERRCODE='42501';
  END IF;
  IF p_actor_id IS NOT NULL AND p_actor_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'ONBOARDING_ACTOR_MISMATCH' USING ERRCODE='42501';
  END IF;
  p_actor_id := auth.uid();
  SELECT *
    INTO v_req
  FROM public.onboarding_requests
  WHERE id = p_request_id FOR UPDATE;

  IF v_req.id IS NULL THEN
    RAISE EXCEPTION 'Pedido de onboarding não encontrado.';
  END IF;

  IF v_req.status = 'cancelado' THEN RAISE EXCEPTION 'ONBOARDING_CANCELLED' USING ERRCODE='23514'; END IF;
  IF v_req.crm_intake_only THEN RAISE EXCEPTION 'ONBOARDING_COMMERCIAL_ACTIVATION_REQUIRED' USING ERRCODE='23514'; END IF;

  SELECT * INTO v_school FROM public.escolas WHERE id=p_escola_id FOR UPDATE;
  IF NOT FOUND OR v_school.tenant_type <> 'k12' OR v_school.status <> 'ativa' THEN
    RAISE EXCEPTION 'Escola destino indisponível.' USING ERRCODE='23514';
  END IF;
  IF nullif(btrim(v_req.escola_nif),'') IS NOT NULL AND
      regexp_replace(v_req.escola_nif,'[^0-9]','','g') IS DISTINCT FROM v_school.nif THEN
    RAISE EXCEPTION 'NIF do pedido diverge da escola destino.' USING ERRCODE='23514';
  END IF;
  IF EXISTS(SELECT 1 FROM public.onboarding_requests r WHERE r.escola_id=p_escola_id AND r.id<>p_request_id AND r.status<>'cancelado') THEN
    RAISE EXCEPTION 'Escola já vinculada a outro pedido.' USING ERRCODE='23505';
  END IF;

  SELECT count(*),
         count(*) FILTER (WHERE status <> 'concluido')
    INTO v_total_steps, v_pending_steps
  FROM public.onboarding_steps
  WHERE onboarding_id = p_request_id;

  IF v_total_steps = 0 THEN
    RAISE EXCEPTION 'Pedido de onboarding sem etapas configuradas.';
  END IF;

  IF v_pending_steps > 0 THEN
    RAISE EXCEPTION 'Provisionamento bloqueado: ainda existem etapas pendentes.';
  END IF;

  IF v_req.escola_id IS NOT NULL AND v_req.escola_id <> p_escola_id THEN
    RAISE EXCEPTION 'Pedido já vinculado a outra escola.';
  END IF;

  IF v_req.status = 'activo' AND v_req.escola_id = p_escola_id THEN
    SELECT id INTO STRICT v_ano_letivo_id FROM public.anos_letivos WHERE escola_id=p_escola_id AND ano=v_req.ano_letivo::int AND ativo AND arquivado_em IS NULL;
    RETURN jsonb_build_object(
      'ok', true,
      'already_provisioned', true,
      'classes_criadas', 0,
      'turmas_criadas', 0,
      'ano_letivo_id', v_ano_letivo_id,
      'academic_setup_pending', v_school.needs_academic_setup
    );
  END IF;

  -- Preserve an existing active academic year; never reactivate an archived year.
  SELECT id INTO v_ano_letivo_id FROM public.anos_letivos
   WHERE escola_id=p_escola_id AND ano=v_req.ano_letivo::int AND ativo AND arquivado_em IS NULL;
  IF v_ano_letivo_id IS NULL THEN
    IF EXISTS(SELECT 1 FROM public.anos_letivos WHERE escola_id=p_escola_id AND (ativo OR ano=v_req.ano_letivo::int)) THEN
      RAISE EXCEPTION 'Ano lectivo existente exige regularização.' USING ERRCODE='23514';
    END IF;
    SELECT * INTO v_calendar FROM public.calendarios_oficiais_anos
      WHERE ano_base=v_req.ano_letivo::int AND estado='PUBLICADO';
    IF NOT FOUND THEN RAISE EXCEPTION 'OFFICIAL_CALENDAR_NOT_PUBLISHED' USING ERRCODE='23514'; END IF;
    INSERT INTO public.anos_letivos(escola_id,ano,descricao,data_inicio,data_fim,ativo)
    VALUES(p_escola_id,v_calendar.ano_base,'Ano Lectivo '||v_calendar.ano_base,v_calendar.data_inicio,v_calendar.data_fim,true)
    RETURNING id INTO v_ano_letivo_id;
  END IF;

  -- The intake is a declaration, not a school curriculum. Never create
  -- unscoped classes, fees or turmas from names. The existing installer
  -- owns courses/classes/matrices; actual group and tuition configuration
  -- remain pending until confirmed through their canonical workflows.
  UPDATE public.escolas SET needs_academic_setup=true
   WHERE id=p_escola_id AND needs_academic_setup IS DISTINCT FROM true;

  UPDATE public.onboarding_requests
  SET status = 'activo',
      escola_id = p_escola_id,
      updated_at = now()
  WHERE id = p_request_id;

  v_result := jsonb_build_object(
    'ok', true,
    'already_provisioned', false,
    'classes_criadas', v_inserted_classes,
    'turmas_criadas', v_inserted_turmas,
    'ano_letivo_id', v_ano_letivo_id,
    'academic_setup_pending', true
  );

  -- The same writer is called for early commercial recovery and full provisioning.
  PERFORM klasse_private.ensure_onboarding_subscription(p_request_id,p_escola_id,p_actor_id,NULL::date,NULL::date);
  -- Initialize a new subscription once, before leaving the canonical transaction.
  -- An existing CRM payment or incomplete terms remain explicit review cases.
  BEGIN
    v_result:=v_result||jsonb_build_object('billingProvisioning',
      public.saas_billing_start_from_onboarding(p_request_id,p_escola_id));
  EXCEPTION WHEN check_violation OR invalid_parameter_value OR invalid_datetime_format OR invalid_text_representation OR datetime_field_overflow OR numeric_value_out_of_range THEN
    v_result:=v_result||jsonb_build_object('billingProvisioning',jsonb_build_object('status','pending_review'));
  END;

  IF p_actor_id IS NOT NULL THEN
    INSERT INTO public.audit_logs (
      escola_id,
      actor_id,
      action,
      entity,
      entity_id,
      portal,
      details
    )
    VALUES (
      p_escola_id,
      p_actor_id,
      'ONBOARDING_PROVISIONAR_ESCOLA',
      'onboarding_requests',
      p_request_id::text,
      'super-admin',
      jsonb_build_object(
        'request_id', p_request_id,
        'escola_id', p_escola_id,
        'result', v_result
      )
    );
  END IF;

  RETURN v_result;
END;
$function$;
CREATE OR REPLACE FUNCTION public.provisionar_escola_from_onboarding(
 p_request_id uuid, p_escola_id uuid, p_actor_id uuid, p_confirmed_nif text, p_apply_first_payment boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $recovery$
DECLARE r public.onboarding_requests%ROWTYPE; e public.escolas%ROWTYPE; l public.crm_leads%ROWTYPE;
 a public.assinaturas%ROWTYPE; payment public.crm_payment_confirmations%ROWTYPE;
 terms jsonb; cal jsonb; allocations jsonb:='[]'; full_nif text; previous_nif text;
 amount integer; start_on date; due_on date; months integer; cnt integer; started jsonb; subscription_id uuid;
BEGIN
 IF NOT coalesce(klasse_private.crm_admin(),false) OR p_actor_id IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'ONBOARDING_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT * INTO STRICT r FROM public.onboarding_requests WHERE id=p_request_id FOR UPDATE;
 SELECT * INTO STRICT e FROM public.escolas WHERE id=p_escola_id FOR UPDATE;
 SELECT * INTO STRICT l FROM public.crm_leads WHERE id=r.crm_lead_id FOR UPDATE;
 terms:=r.condicoes_publicadas; cal:=terms->'calendario_contrato';
 full_nif:=regexp_replace(coalesce(r.escola_nif,''),'[^0-9]','','g'); previous_nif:=e.nif;
 IF e.status<>'ativa' OR e.tenant_type<>'k12' OR r.status NOT IN ('em_configuracao','activo') OR r.crm_intake_only
 OR (r.escola_id IS NOT NULL AND r.escola_id<>e.id) OR l.onboarding_request_id IS DISTINCT FROM r.id
 OR l.archived_at IS NOT NULL OR l.converted_at IS NULL OR l.etapa<>'ganho'
 OR l.commercial_status IS DISTINCT FROM 'aceite_comercial' OR l.aceite_comercial_at IS NULL
 OR full_nif !~ '^[0-9]{9,10}$' OR p_confirmed_nif IS DISTINCT FROM full_nif
 OR NOT (coalesce(e.nif,'')=full_nif OR (length(full_nif)=10 AND e.nif=left(full_nif,9)))
 OR NOT EXISTS(SELECT 1 FROM public.escola_administradores ad JOIN public.profiles p ON p.user_id=ad.user_id
 WHERE ad.escola_id=e.id AND p.deleted_at IS NULL AND lower(btrim(p.email))=lower(btrim(r.escola_email)))
 OR EXISTS(SELECT 1 FROM public.onboarding_requests o WHERE o.escola_id=e.id AND o.id<>r.id AND o.status<>'cancelado')
 OR EXISTS(SELECT 1 FROM public.escolas x WHERE x.id<>e.id AND x.nif=full_nif)
 OR NOT EXISTS(SELECT 1 FROM public.onboarding_steps s WHERE s.onboarding_id=r.id AND s.step_code='validacao' AND s.status='concluido')
 THEN RAISE EXCEPTION 'COMMERCIAL_RECOVERY_IDENTITY_OR_STATE' USING ERRCODE='23514'; END IF;
 IF jsonb_typeof(cal) IS DISTINCT FROM 'object' OR terms->>'plano' IS DISTINCT FROM e.plano_atual::text
 OR coalesce(terms->>'mensalidade_kz','') !~ '^[0-9]{1,9}$'
 OR coalesce(terms->>'taxa_ativacao_kz','') IS DISTINCT FROM '0'
 OR coalesce(terms->>'dias_teste','') !~ '^[0-9]{1,2}$'
 OR coalesce(cal->>'meses','') !~ '^[0-9]{1,2}$' THEN
 RAISE EXCEPTION 'COMMERCIAL_RECOVERY_TERMS' USING ERRCODE='23514'; END IF;
 amount:=(terms->>'mensalidade_kz')::integer; months:=(cal->>'meses')::integer;
 start_on:=(cal->>'inicio')::date; due_on:=(cal->>'primeiro_vencimento')::date;
 IF amount NOT BETWEEN 1 AND 100000000 OR months NOT BETWEEN 1 AND 60 OR start_on IS NULL OR due_on IS NULL
 OR (terms->>'dias_teste')::integer NOT BETWEEN 0 AND 30 OR due_on<start_on+(terms->>'dias_teste')::integer
 THEN RAISE EXCEPTION 'COMMERCIAL_RECOVERY_TERMS' USING ERRCODE='23514'; END IF;
 SELECT count(*) INTO cnt FROM public.assinaturas WHERE escola_id=e.id AND status<>'cancelada';
 IF cnt>1 THEN RAISE EXCEPTION 'COMMERCIAL_RECOVERY_CONTRACT_CONFLICT' USING ERRCODE='23514'; END IF;
 SELECT * INTO a FROM public.assinaturas WHERE escola_id=e.id AND status<>'cancelada' FOR UPDATE;
 IF a.id IS NOT NULL AND (a.plano IS DISTINCT FROM e.plano_atual OR a.ciclo<>'mensal' OR a.valor_kz<>amount
 OR a.metodo_pagamento<>'transferencia' OR a.status NOT IN ('activa','pendente')) THEN
 RAISE EXCEPTION 'COMMERCIAL_RECOVERY_CONTRACT_CONFLICT' USING ERRCODE='23514'; END IF;
 IF a.billing_first_due_on IS NOT NULL THEN
   IF r.escola_id=e.id AND a.billing_onboarding_id=r.id AND a.billing_first_due_on=due_on
   AND a.billing_contract_start_on=start_on AND a.billing_contract_months=months THEN
     RETURN jsonb_build_object('ok',true,'already_started',true,'subscription_id',a.id);
   END IF;
   RAISE EXCEPTION 'COMMERCIAL_RECOVERY_CONTRACT_CONFLICT' USING ERRCODE='23514';
 END IF;
 IF EXISTS(SELECT 1 FROM public.assinaturas WHERE escola_id=e.id AND status='cancelada')
 OR EXISTS(SELECT 1 FROM public.pagamentos_saas WHERE escola_id=e.id)
 OR EXISTS(SELECT 1 FROM public.saas_billing_charges WHERE escola_id=e.id)
 THEN RAISE EXCEPTION 'COMMERCIAL_RECOVERY_LEGACY_REVIEW' USING ERRCODE='23514'; END IF;
 -- Only an explicitly selected first full payment (or no prior payments).
 -- Multi-payment, activation-fee or partial-payment cases retain manual review.
 SELECT count(*) INTO cnt FROM public.crm_payment_confirmations WHERE crm_lead_id=l.id AND kind='mensalidade' AND voided_at IS NULL;
 IF p_apply_first_payment IS NULL OR cnt>1 OR (cnt=1 AND p_apply_first_payment IS DISTINCT FROM true) THEN RAISE EXCEPTION 'COMMERCIAL_RECOVERY_PAYMENT_REVIEW' USING ERRCODE='23514'; END IF;
 IF cnt=1 THEN
 SELECT * INTO STRICT payment FROM public.crm_payment_confirmations WHERE crm_lead_id=l.id AND kind='mensalidade' AND voided_at IS NULL FOR UPDATE;
 IF payment.amount_kz IS DISTINCT FROM amount OR payment.paid_on IS NULL OR payment.paid_on>due_on THEN RAISE EXCEPTION 'COMMERCIAL_RECOVERY_PAYMENT_REVIEW' USING ERRCODE='23514'; END IF;
 allocations:=jsonb_build_array(jsonb_build_object('payment_id',payment.id,'allocations',jsonb_build_array(jsonb_build_object('sequence_no',0,'amount_kz',amount))));
 END IF;
 UPDATE public.escolas SET nif=full_nif WHERE id=e.id AND nif IS DISTINCT FROM full_nif;
 UPDATE public.onboarding_requests SET escola_id=e.id WHERE id=r.id AND escola_id IS NULL;
 -- The original provisioner owns contract creation, plan and commission through the shared private writer.
 subscription_id:=klasse_private.ensure_onboarding_subscription(r.id,e.id,p_actor_id,start_on,due_on);
 SELECT * INTO STRICT a FROM public.assinaturas WHERE id=subscription_id;
 started:=public.saas_billing_start(a.id,due_on,start_on,months,allocations);
 IF started->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'COMMERCIAL_RECOVERY_START_FAILED'; END IF;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
 VALUES(e.id,auth.uid(),'ONBOARDING_COMMERCIAL_RECOVERY','onboarding_requests',r.id::text,'super-admin',
 jsonb_build_object('subscription_id',a.id,'previous_nif',previous_nif,'confirmed_nif',full_nif,'onboarding_status',r.status,'billing',started));
 RETURN started||jsonb_build_object('subscription_id',a.id);
END $recovery$;
REVOKE ALL ON FUNCTION public.provisionar_escola_from_onboarding(uuid,uuid,uuid,text,boolean) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.provisionar_escola_from_onboarding(uuid,uuid,uuid,text,boolean) TO authenticated;
COMMIT;
