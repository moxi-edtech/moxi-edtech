-- Candidate: school provisioning integrity. Replaces installed signatures, no historical replay.
BEGIN;
CREATE OR REPLACE FUNCTION public.create_escola_with_admin(
 p_nome text, p_nif text DEFAULT NULL, p_endereco text DEFAULT NULL,
 p_admin_email text DEFAULT NULL, p_admin_telefone text DEFAULT NULL, p_admin_nome text DEFAULT NULL
) RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $function$
DECLARE v_escola_id uuid; v_nome text; v_nif text;
BEGIN
 IF NOT coalesce(klasse_private.crm_admin(),false) THEN
   RAISE EXCEPTION 'ONBOARDING_FORBIDDEN' USING ERRCODE='42501';
 END IF;
 v_nome:=nullif(btrim(p_nome),'');
 IF v_nome IS NULL THEN RAISE EXCEPTION 'Nome obrigatório' USING ERRCODE='22023'; END IF;
 v_nif:=nullif(btrim(p_nif),'');
 IF v_nif IS NOT NULL AND v_nif !~ '^[0-9]{9}$' THEN
   RAISE EXCEPTION 'NIF inválido (9 dígitos)' USING ERRCODE='22023';
 END IF;
 -- Unique constraints arbitrate concurrent creation. No select-then-reuse or identity mutation.
 INSERT INTO public.escolas(nome,nif,endereco,status,onboarding_finalizado,tenant_type)
 VALUES(v_nome,v_nif,nullif(btrim(p_endereco),''),'ativa',false,'k12')
 RETURNING id,nome INTO v_escola_id,v_nome;
 RETURN json_build_object('ok',true,'escolaId',v_escola_id,'escolaNome',v_nome,'reutilizada',false,
 'mensagemAdmin','Administrador provisionado pelo serviço de autorização.');
END;
$function$;
REVOKE ALL ON FUNCTION public.create_escola_with_admin(text,text,text,text,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.create_escola_with_admin(text,text,text,text,text,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.create_and_provision_escola_from_onboarding(p_request_id uuid, p_nome text, p_nif text DEFAULT NULL::text, p_endereco text DEFAULT NULL::text, p_plano text DEFAULT NULL::text, p_admin_email text DEFAULT NULL::text, p_admin_telefone text DEFAULT NULL::text, p_admin_nome text DEFAULT NULL::text, p_actor_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions'
AS $function$
DECLARE
  v_created jsonb;
  v_provision jsonb;
  v_escola_id uuid;
  v_request public.onboarding_requests%ROWTYPE;
BEGIN
  IF NOT coalesce(klasse_private.crm_admin(),false) THEN
    RAISE EXCEPTION 'ONBOARDING_FORBIDDEN' USING ERRCODE='42501';
  END IF;
  IF p_actor_id IS NOT NULL AND p_actor_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'ONBOARDING_ACTOR_MISMATCH' USING ERRCODE='42501';
  END IF;
  p_actor_id := auth.uid();
  SELECT * INTO STRICT v_request FROM public.onboarding_requests WHERE id=p_request_id FOR UPDATE;
  IF v_request.status = 'cancelado' THEN RAISE EXCEPTION 'ONBOARDING_CANCELLED' USING ERRCODE='23514'; END IF;
  IF v_request.crm_intake_only THEN RAISE EXCEPTION 'ONBOARDING_COMMERCIAL_ACTIVATION_REQUIRED' USING ERRCODE='23514'; END IF;
  IF v_request.escola_id IS NOT NULL THEN
    v_escola_id := v_request.escola_id;
    SELECT jsonb_build_object('ok',true,'escolaId',id,'escolaNome',nome,'reutilizada',true) INTO STRICT v_created
      FROM public.escolas WHERE id=v_escola_id;
    v_provision := public.provisionar_escola_from_onboarding(p_request_id,v_escola_id,p_actor_id);
    RETURN jsonb_build_object('ok',true,'escola',v_created,'escola_id',v_escola_id,'provision',v_provision);
  END IF;
  v_created := to_jsonb(
    public.create_escola_with_admin(
      p_nome,
      p_nif,
      p_endereco,
      NULL,
      NULL,
      NULL
    )
  );

  IF coalesce((v_created->>'ok')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'Falha ao criar escola.';
  END IF;

  v_escola_id := coalesce(
    nullif(v_created->>'escolaId', ''),
    nullif(v_created->>'escola_id', '')
  )::uuid;

  IF v_escola_id IS NULL THEN
    RAISE EXCEPTION 'RPC de criação não devolveu escola_id.';
  END IF;

  -- The onboarding commercial snapshot, not the caller's plan, is authoritative.
  -- provisionar_escola_from_onboarding reconciles the plan and subscription in this transaction.

  v_provision := public.provisionar_escola_from_onboarding(
    p_request_id,
    v_escola_id,
    p_actor_id
  );

  RETURN jsonb_build_object(
    'ok', true,
    'escola', v_created,
    'escola_id', v_escola_id,
    'provision', v_provision
  );
END;
$function$;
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

  -- Create Subscription & Activation Commission if associated with a partner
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
  BEGIN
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
    v_data_renovacao := now() + make_interval(days=>v_trial_days);
    -- Never silently overwrite an existing subscription or infer payment from CRM.
    IF (SELECT count(*) FROM public.assinaturas WHERE escola_id=p_escola_id AND status IN ('activa','pendente')) > 1 THEN
      RAISE EXCEPTION 'Assinaturas concorrentes: regularização necessária.' USING ERRCODE='23514';
    END IF;
    SELECT * INTO v_existing FROM public.assinaturas WHERE escola_id=p_escola_id AND status IN ('activa','pendente') FOR UPDATE;
    IF FOUND AND (v_existing.plano IS DISTINCT FROM v_plan_tier OR v_existing.valor_kz IS DISTINCT FROM v_valor_mensal OR v_existing.ciclo IS DISTINCT FROM 'mensal') THEN
      RAISE EXCEPTION 'Assinatura existente diverge das condições comerciais.' USING ERRCODE='23514';
    END IF;
    -- Insert active/pending subscription with custom trial duration
    IF NOT EXISTS (SELECT 1 FROM public.assinaturas WHERE escola_id = p_escola_id AND status IN ('activa','pendente')) THEN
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
        now(),
        v_data_renovacao,
        'Criada automaticamente via onboarding. Trial de ' || v_trial_days || ' dias.'
      );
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

-- Reuse the existing idempotency ledger. The reserved scope must not be
-- readable or writable by tenant clients, even if other permissive policies apply.
CREATE UNIQUE INDEX IF NOT EXISTS school_provisioning_operation_uidx
 ON public.idempotency_keys(key) WHERE scope='school_provisioning_v1';
DROP POLICY IF EXISTS school_provisioning_reserved_scope ON public.idempotency_keys;
CREATE POLICY school_provisioning_reserved_scope ON public.idempotency_keys
 AS RESTRICTIVE FOR ALL TO anon, authenticated
 USING (scope <> 'school_provisioning_v1') WITH CHECK (scope <> 'school_provisioning_v1');

CREATE OR REPLACE FUNCTION public.school_provisioning_begin(
 p_operation_id uuid, p_request_id uuid, p_nome text, p_nif text, p_endereco text,
 p_plano text, p_email text, p_admin_nome text, p_telefone text, p_papel text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $provisioning$
DECLARE v_existing public.idempotency_keys%ROWTYPE; v_core jsonb; v_school uuid;
 v_email text := lower(btrim(p_email)); v_input jsonb; v_plan text; v_request public.onboarding_requests%ROWTYPE;
BEGIN
 IF NOT coalesce(klasse_private.crm_admin(),false) THEN RAISE EXCEPTION 'ONBOARDING_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_operation_id IS NULL OR (p_request_id IS NOT NULL AND p_operation_id<>p_request_id)
  OR coalesce(btrim(p_nome),'')='' OR coalesce(btrim(p_admin_nome),'')=''
  OR coalesce(v_email,'') !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' OR length(v_email)>254
  OR coalesce(p_papel,'') NOT IN ('admin','admin_escola','staff_admin','admin_financeiro')
  OR (p_request_id IS NULL AND (coalesce(p_nif,'') !~ '^[0-9]{9}$' OR coalesce(p_plano,'') NOT IN ('essencial','profissional','premium')))
 THEN RAISE EXCEPTION 'Dados de provisionamento inválidos.' USING ERRCODE='22023'; END IF;
 v_input:=jsonb_build_object('request_id',p_request_id,'nome',btrim(p_nome),'nif',nullif(btrim(p_nif),''),
 'endereco',nullif(btrim(p_endereco),''),'plano',CASE WHEN p_request_id IS NULL THEN p_plano ELSE NULL END,
 'email',v_email,'admin_nome',btrim(p_admin_nome),'telefone',nullif(regexp_replace(coalesce(p_telefone,''),'[^0-9]','','g'),''),'papel',p_papel);
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('school-provisioning:'||p_operation_id::text,0));
 SELECT * INTO v_existing FROM public.idempotency_keys WHERE scope='school_provisioning_v1' AND key=p_operation_id::text FOR UPDATE;
 IF FOUND THEN
  IF v_existing.result->'input' IS DISTINCT FROM v_input
   OR (p_request_id IS NULL AND v_existing.result->>'actor_id' IS DISTINCT FROM auth.uid()::text)
  THEN RAISE EXCEPTION 'Operação já reservada com outros dados.' USING ERRCODE='23514'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.escolas WHERE id=v_existing.escola_id AND status='ativa' AND tenant_type='k12')
   OR (p_request_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.onboarding_requests WHERE id=p_request_id AND escola_id=v_existing.escola_id AND status='activo'))
  THEN RAISE EXCEPTION 'Operação indisponível para retoma.' USING ERRCODE='23514'; END IF;
  RETURN v_existing.result->'core';
 END IF;
 -- Prevent two unfinished operations for the same identity; never adopt an
 -- unrelated existing Auth account merely because its email matches.
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('school-provisioning-email:'||v_email,0));
 IF EXISTS(SELECT 1 FROM auth.users WHERE lower(email)=v_email)
 OR EXISTS(SELECT 1 FROM public.idempotency_keys WHERE scope='school_provisioning_v1' AND result->'input'->>'email'=v_email)
 THEN RAISE EXCEPTION 'Email já associado a uma conta ou operação.' USING ERRCODE='23505'; END IF;
 IF p_request_id IS NULL THEN
  v_core:=public.create_escola_with_admin(p_nome,p_nif,p_endereco,NULL,NULL,NULL)::jsonb;
  v_school:=(v_core->>'escolaId')::uuid;
  UPDATE public.escolas SET plano_atual=p_plano::public.app_plan_tier WHERE id=v_school;
 ELSE
  SELECT * INTO STRICT v_request FROM public.onboarding_requests WHERE id=p_request_id FOR UPDATE;
  IF v_request.escola_id IS NOT NULL THEN
    RAISE EXCEPTION 'Pedido já associado; utilize a gestão da escola existente.' USING ERRCODE='23514';
  END IF;
  v_core:=public.create_and_provision_escola_from_onboarding(p_request_id,p_nome,p_nif,p_endereco,NULL,NULL,NULL,NULL,auth.uid());
  v_school:=(v_core->>'escola_id')::uuid;
 END IF;
 IF v_school IS NULL OR v_core->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Criação não confirmada.'; END IF;
 SELECT plano_atual::text INTO STRICT v_plan FROM public.escolas WHERE id=v_school;
 v_core:=v_core||jsonb_build_object('escolaId',v_school,'operationId',p_operation_id,'plano',v_plan);
 INSERT INTO public.idempotency_keys(escola_id,scope,key,result)
 VALUES(v_school,'school_provisioning_v1',p_operation_id::text,
 jsonb_build_object('input',v_input,'actor_id',auth.uid(),'core',v_core,'status','pending'));
 RETURN v_core;
END $provisioning$;
REVOKE ALL ON FUNCTION public.school_provisioning_begin(uuid,uuid,text,text,text,text,text,text,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.school_provisioning_begin(uuid,uuid,text,text,text,text,text,text,text,text) TO authenticated;

-- Bind the exact account created for this operation, not an arbitrary user
-- selected by the browser. All PostgreSQL membership writes commit together.
CREATE OR REPLACE FUNCTION public.school_provisioning_admin_step(p_operation_id uuid,p_finalize boolean)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $provisioning$
DECLARE op public.idempotency_keys%ROWTYPE; v_input jsonb; v_user auth.users%ROWTYPE;
 v_profile public.profiles%ROWTYPE; v_role public.user_role; v_email text; v_papel text; v_count integer; v_complete boolean;
BEGIN
 IF NOT coalesce(klasse_private.crm_admin(),false) THEN RAISE EXCEPTION 'ONBOARDING_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT * INTO STRICT op FROM public.idempotency_keys WHERE scope='school_provisioning_v1' AND key=p_operation_id::text FOR UPDATE;
 v_input:=op.result->'input'; v_email:=v_input->>'email'; v_papel:=v_input->>'papel';
 IF v_input->>'request_id' IS NULL AND op.result->>'actor_id' IS DISTINCT FROM auth.uid()::text THEN
  RAISE EXCEPTION 'ONBOARDING_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.escolas WHERE id=op.escola_id AND status='ativa' AND tenant_type='k12')
  OR (v_input->>'request_id' IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.onboarding_requests WHERE id=(v_input->>'request_id')::uuid AND escola_id=op.escola_id AND status='activo'))
 THEN RAISE EXCEPTION 'Operação indisponível.' USING ERRCODE='23514'; END IF;
 v_role:=CASE WHEN v_papel='admin_financeiro' THEN 'admin_financeiro'::public.user_role ELSE 'admin'::public.user_role END;
 v_complete:=op.result->>'status'='complete';
 SELECT count(*) INTO v_count FROM auth.users WHERE lower(email)=v_email;
 IF v_count>1 THEN RAISE EXCEPTION 'Identidade ambígua.' USING ERRCODE='23514'; END IF;
 SELECT * INTO v_user FROM auth.users WHERE lower(email)=v_email FOR UPDATE;
 IF NOT FOUND THEN
  IF v_complete OR p_finalize THEN RAISE EXCEPTION 'Conta não confirmada.' USING ERRCODE='23514'; END IF;
  RETURN jsonb_build_object('complete',false,'userId',NULL,'escolaId',op.escola_id);
 END IF;
 IF v_user.raw_app_meta_data->>'school_provisioning_id' IS DISTINCT FROM p_operation_id::text
 OR v_user.raw_app_meta_data->>'school_provisioning_school_id' IS DISTINCT FROM op.escola_id::text
 OR v_user.email_confirmed_at IS NULL OR (v_user.banned_until IS NOT NULL AND v_user.banned_until>now())
 THEN RAISE EXCEPTION 'Conta não pertence a esta operação.' USING ERRCODE='23514'; END IF;
 SELECT * INTO STRICT v_profile FROM public.profiles WHERE user_id=v_user.id FOR UPDATE;
 IF v_complete THEN
  IF op.result->>'user_id' IS DISTINCT FROM v_user.id::text OR v_profile.deleted_at IS NOT NULL
  OR v_user.raw_app_meta_data->>'escola_id' IS DISTINCT FROM op.escola_id::text
  OR v_profile.role IS DISTINCT FROM v_role OR v_profile.escola_id IS DISTINCT FROM op.escola_id
  OR v_user.raw_app_meta_data->>'role' IS DISTINCT FROM v_role::text
  OR NOT EXISTS(SELECT 1 FROM public.escola_users WHERE escola_id=op.escola_id AND user_id=v_user.id AND papel=v_papel)
  OR NOT EXISTS(SELECT 1 FROM public.escola_administradores WHERE escola_id=op.escola_id AND user_id=v_user.id)
  THEN RAISE EXCEPTION 'Vínculo alterado após provisionamento; regularização explícita necessária.' USING ERRCODE='23514'; END IF;
  RETURN jsonb_build_object('complete',true,'userId',v_user.id,'escolaId',op.escola_id);
 END IF;
 IF v_profile.deleted_at IS NOT NULL OR v_profile.role::text NOT IN ('encarregado')
 OR v_user.raw_app_meta_data->>'escola_id' IS NOT NULL
 OR v_user.raw_app_meta_data->>'role' IS DISTINCT FROM 'encarregado'
 OR NOT EXISTS(SELECT 1 FROM klasse_auth_security.password_rotations r
   WHERE r.user_id=v_user.id AND r.completed_at IS NULL
   AND r.generation::text=v_user.raw_app_meta_data->>'password_rotation_id')
 OR v_profile.escola_id IS NOT NULL OR v_profile.current_escola_id IS NOT NULL
 OR EXISTS(SELECT 1 FROM public.escola_users WHERE user_id=v_user.id)
 OR EXISTS(SELECT 1 FROM public.escola_administradores WHERE user_id=v_user.id)
 THEN RAISE EXCEPTION 'Conta já possui vínculos; regularização explícita necessária.' USING ERRCODE='23514'; END IF;
 IF p_finalize IS DISTINCT FROM true THEN RETURN jsonb_build_object('complete',false,'userId',v_user.id,'escolaId',op.escola_id); END IF;
 UPDATE public.profiles SET email=v_email,nome=v_input->>'admin_nome',telefone=v_input->>'telefone',
 role=v_role,escola_id=op.escola_id,current_escola_id=op.escola_id WHERE user_id=v_user.id;
 -- Existing profile trigger synchronizes the role into trusted Auth metadata.
 IF NOT EXISTS(SELECT 1 FROM auth.users WHERE id=v_user.id AND raw_app_meta_data->>'role'=v_role::text)
 THEN RAISE EXCEPTION 'Papel Auth não confirmado.' USING ERRCODE='23514'; END IF;
 INSERT INTO public.escola_users(escola_id,user_id,papel) VALUES(op.escola_id,v_user.id,v_papel);
 INSERT INTO public.escola_administradores(escola_id,user_id,cargo) VALUES(op.escola_id,v_user.id,'administrador_principal');
 -- Publish tenant context only after all memberships have been written, in the same transaction.
 UPDATE auth.users SET raw_app_meta_data=coalesce(raw_app_meta_data,'{}'::jsonb)||jsonb_build_object('escola_id',op.escola_id) WHERE id=v_user.id;
 UPDATE public.idempotency_keys SET result=result||jsonb_build_object('status','complete','user_id',v_user.id,'completed_at',now())
 WHERE escola_id=op.escola_id AND scope=op.scope AND key=op.key;
 RETURN jsonb_build_object('complete',true,'userId',v_user.id,'escolaId',op.escola_id);
END $provisioning$;
REVOKE ALL ON FUNCTION public.school_provisioning_admin_step(uuid,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.school_provisioning_admin_step(uuid,boolean) TO authenticated;


-- Explicit declared catalog course: use a separate RPC transaction per
-- course because the canonical installer owns transaction-local temp tables.
-- The 3-argument legacy RPC remains compatible; no second academic writer.
CREATE OR REPLACE FUNCTION public.super_admin_install_onboarding_curriculum(
 p_request_id uuid,p_escola_id uuid,p_ano_letivo_id uuid,p_preset_id text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $scope$
DECLARE r public.onboarding_requests%ROWTYPE; v_course jsonb; v_grade jsonb;
 v_subject text; v_count integer; v_matrix jsonb:='{}'; v_classes jsonb:='[]';
 v_requested uuid[]:=ARRAY[]::uuid[]; v_id uuid; v_claims text; v_result jsonb;
 v_course_id uuid; v_existing uuid[]; v_offering_id uuid;
BEGIN
 IF NOT coalesce(klasse_private.crm_admin(),false) THEN
   RAISE EXCEPTION 'ONBOARDING_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT * INTO r FROM public.onboarding_requests WHERE id=p_request_id FOR UPDATE;
 IF NOT FOUND OR r.status<>'activo' OR r.escola_id IS DISTINCT FROM p_escola_id OR r.crm_intake_only
 OR (r.estrutura_revisao_obrigatoria AND r.estrutura_conferida_em IS NULL) THEN
   RAISE EXCEPTION 'ONBOARDING_SCHOOL_MISMATCH' USING ERRCODE='42501'; END IF;
 IF p_preset_id IS NULL OR jsonb_typeof(r.cursos_curriculares) IS DISTINCT FROM 'array'
 OR (SELECT count(*) FROM jsonb_array_elements(r.cursos_curriculares) c WHERE c->>'preset_id'=p_preset_id)<>1 THEN
   RAISE EXCEPTION 'Curso não confirmado no pedido.' USING ERRCODE='23514'; END IF;
 SELECT c INTO v_course FROM jsonb_array_elements(r.cursos_curriculares) c WHERE c->>'preset_id'=p_preset_id;
 IF jsonb_typeof(v_course->'classes') IS DISTINCT FROM 'array' OR jsonb_array_length(v_course->'classes')=0
 OR jsonb_array_length(v_course->'classes')>15 THEN RAISE EXCEPTION 'Classes por confirmar.' USING ERRCODE='23514'; END IF;
 FOR v_grade IN SELECT value FROM jsonb_array_elements(v_course->'classes') LOOP
   IF coalesce(v_grade->>'classe','')='' OR v_classes @> jsonb_build_array(v_grade->>'classe')
    OR jsonb_typeof(v_grade->'disciplinas') IS DISTINCT FROM 'array' OR jsonb_array_length(v_grade->'disciplinas')=0
    OR jsonb_array_length(v_grade->'disciplinas')>50 THEN RAISE EXCEPTION 'Estrutura curricular inválida.' USING ERRCODE='23514'; END IF;
   v_classes:=v_classes||jsonb_build_array(v_grade->>'classe');
   -- Intake v1 does not declare exclusive alternatives. Do not convert
   -- several foreign-language choices into mandatory core disciplines.
   IF (SELECT count(*) FROM jsonb_array_elements_text(v_grade->'disciplinas') d(name)
       WHERE name ~* '(ingl[eê]s|franc[eê]s|espanhol|alem[aã]o|l[ií]ngua estrangeira)')>1 THEN
     RETURN jsonb_build_object('ok',false,'status','pending','message','Confirme as opções de língua estrangeira na configuração académica.');
   END IF;
   FOR v_subject IN SELECT value FROM jsonb_array_elements_text(v_grade->'disciplinas') LOOP
     SELECT count(*) INTO v_count FROM public.curriculum_preset_subjects
       WHERE preset_id=p_preset_id AND grade_level=v_grade->>'classe' AND name=v_subject AND is_active;
     IF v_count<>1 THEN RAISE EXCEPTION 'Disciplina não confirmada no catálogo.' USING ERRCODE='23514'; END IF;
     SELECT id INTO STRICT v_id FROM public.curriculum_preset_subjects
       WHERE preset_id=p_preset_id AND grade_level=v_grade->>'classe' AND name=v_subject AND is_active;
     IF v_id=ANY(v_requested) THEN RAISE EXCEPTION 'Disciplina repetida.' USING ERRCODE='23514'; END IF;
     v_requested:=array_append(v_requested,v_id);
     v_matrix:=v_matrix||jsonb_build_object(v_subject||'::'||(v_grade->>'classe')||'::M',true);
   END LOOP;
 END LOOP;
 v_claims:=current_setting('request.jwt.claims',true);
 BEGIN
   PERFORM set_config('request.jwt.claims',jsonb_set(coalesce(nullif(v_claims,'')::jsonb,'{}'::jsonb),'{escola_id}',to_jsonb(p_escola_id),true)::text,true);
   IF public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id OR NOT EXISTS(
     SELECT 1 FROM public.anos_letivos y WHERE y.escola_id=p_escola_id AND y.id=p_ano_letivo_id
       AND y.ano::text=r.ano_letivo AND y.ativo AND y.arquivado_em IS NULL
   ) THEN RAISE EXCEPTION 'ONBOARDING_YEAR_MISMATCH' USING ERRCODE='23514'; END IF;
   -- Do not overwrite an existing school curriculum or republish later edits.
   PERFORM public.lock_curriculo_install(p_escola_id,p_preset_id,p_ano_letivo_id);
   SELECT id INTO v_course_id FROM public.cursos WHERE escola_id=p_escola_id AND curriculum_key=p_preset_id;
   IF EXISTS(SELECT 1 FROM public.curso_curriculos WHERE escola_id=p_escola_id AND curso_id=v_course_id AND ano_letivo_id=p_ano_letivo_id) THEN
     SELECT coalesce(array_agg(DISTINCT m.preset_subject_id) FILTER(WHERE m.preset_subject_id IS NOT NULL),ARRAY[]::uuid[])
       INTO v_existing FROM public.curso_curriculos c JOIN public.curso_matriz m
         ON m.curso_curriculo_id=c.id AND m.escola_id=c.escola_id AND m.curso_id=c.curso_id AND m.classe_id=c.classe_id
       WHERE c.escola_id=p_escola_id AND c.curso_id=v_course_id AND c.ano_letivo_id=p_ano_letivo_id AND c.status='published' AND m.ativo;
     IF NOT (v_existing @> v_requested AND v_requested @> v_existing) OR EXISTS(
       SELECT 1 FROM public.curso_curriculos c JOIN public.curso_matriz m ON m.curso_curriculo_id=c.id AND m.escola_id=c.escola_id
        WHERE c.escola_id=p_escola_id AND c.curso_id=v_course_id AND c.ano_letivo_id=p_ano_letivo_id AND c.status='published' AND m.ativo AND m.preset_subject_id IS NULL
     ) THEN RAISE EXCEPTION 'Currículo existente requer revisão; nenhuma personalização foi alterada.' USING ERRCODE='P0C02'; END IF;

   -- Reuse the installed MED course-offering authority. Existing bindings are
   -- verified, not rewritten. The school's normal finalization applies events.
   SELECT o.id INTO v_offering_id FROM public.school_education_offerings o
     WHERE o.escola_id=p_escola_id AND o.course_id=v_course_id AND o.status='active';
   IF v_offering_id IS NULL THEN
     v_offering_id:=public.ensure_k12_course_offering(p_escola_id,v_course_id,p_preset_id);
   END IF;
   IF NOT EXISTS(SELECT 1 FROM public.school_education_offerings o
     JOIN public.school_offering_med_year_profiles y ON y.escola_id=o.escola_id AND y.offering_id=o.id AND y.ano_letivo_id=p_ano_letivo_id
     JOIN public.calendario_templates t ON t.id=y.calendar_profile_id
     JOIN public.curriculum_preset_calendar_contract c ON c.preset_id=p_preset_id
     WHERE o.id=v_offering_id AND o.escola_id=p_escola_id AND o.course_id=v_course_id
       AND o.status='active' AND o.curriculum_preset_id=p_preset_id
       AND o.education_subsystem=c.education_subsystem AND t.subsistema=c.education_subsystem
       AND t.ano_base::text=r.ano_letivo AND t.calendario_canonico_ano=t.ano_base AND t.estado='PUBLICADO' AND t.is_oficial)
   THEN RAISE EXCEPTION 'Perfil MED anual não confirmado.' USING ERRCODE='P0C02'; END IF;

     PERFORM set_config('request.jwt.claims',coalesce(v_claims,''),true);
     RETURN jsonb_build_object('ok',true,'status','already_published');
   END IF;
   v_result:=public.curriculo_install_orchestrated(p_escola_id,p_preset_id,p_ano_letivo_id,true,false,NULL,
      jsonb_build_object('classes',v_classes,'matrix',v_matrix),'onboarding:'||p_request_id::text||':'||p_preset_id);
   IF coalesce((v_result->>'ok')::boolean,false) IS NOT TRUE OR v_result->'operation_status'->'publish'->>'status' IS DISTINCT FROM 'success'
   THEN RAISE EXCEPTION 'Instalação curricular por confirmar.' USING ERRCODE='P0C02'; END IF;
   -- Verify the exact catalog selection actually landed in published matrices.
   SELECT id INTO STRICT v_course_id FROM public.cursos WHERE escola_id=p_escola_id AND curriculum_key=p_preset_id;
   SELECT coalesce(array_agg(DISTINCT m.preset_subject_id) FILTER(WHERE m.preset_subject_id IS NOT NULL),ARRAY[]::uuid[])
      INTO v_existing FROM public.curso_curriculos c JOIN public.curso_matriz m
        ON m.curso_curriculo_id=c.id AND m.escola_id=c.escola_id AND m.curso_id=c.curso_id AND m.classe_id=c.classe_id
      WHERE c.escola_id=p_escola_id AND c.curso_id=v_course_id AND c.ano_letivo_id=p_ano_letivo_id AND c.status='published' AND m.ativo;
   IF NOT (v_existing @> v_requested AND v_requested @> v_existing) THEN
      RAISE EXCEPTION 'Selecção publicada diverge do pedido.' USING ERRCODE='P0C02'; END IF;

   -- Reuse the installed MED course-offering authority. Existing bindings are
   -- verified, not rewritten. The school's normal finalization applies events.
   SELECT o.id INTO v_offering_id FROM public.school_education_offerings o
     WHERE o.escola_id=p_escola_id AND o.course_id=v_course_id AND o.status='active';
   IF v_offering_id IS NULL THEN
     v_offering_id:=public.ensure_k12_course_offering(p_escola_id,v_course_id,p_preset_id);
   END IF;
   IF NOT EXISTS(SELECT 1 FROM public.school_education_offerings o
     JOIN public.school_offering_med_year_profiles y ON y.escola_id=o.escola_id AND y.offering_id=o.id AND y.ano_letivo_id=p_ano_letivo_id
     JOIN public.calendario_templates t ON t.id=y.calendar_profile_id
     JOIN public.curriculum_preset_calendar_contract c ON c.preset_id=p_preset_id
     WHERE o.id=v_offering_id AND o.escola_id=p_escola_id AND o.course_id=v_course_id
       AND o.status='active' AND o.curriculum_preset_id=p_preset_id
       AND o.education_subsystem=c.education_subsystem AND t.subsistema=c.education_subsystem
       AND t.ano_base::text=r.ano_letivo AND t.calendario_canonico_ano=t.ano_base AND t.estado='PUBLICADO' AND t.is_oficial)
   THEN RAISE EXCEPTION 'Perfil MED anual não confirmado.' USING ERRCODE='P0C02'; END IF;

   PERFORM set_config('request.jwt.claims',coalesce(v_claims,''),true);
   RETURN jsonb_build_object('ok',true,'status','published');
 EXCEPTION WHEN SQLSTATE 'P0C02' THEN
   RETURN jsonb_build_object('ok',false,'status','pending','message',SQLERRM);
 END;
END $scope$;
REVOKE ALL ON FUNCTION public.super_admin_install_onboarding_curriculum(uuid,uuid,uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.super_admin_install_onboarding_curriculum(uuid,uuid,uuid,text) TO authenticated;

COMMIT;
