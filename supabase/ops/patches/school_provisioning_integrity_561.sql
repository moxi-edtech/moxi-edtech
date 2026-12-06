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
  v_escola_exists boolean := false;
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
    SELECT id INTO STRICT v_ano_letivo_id FROM public.anos_letivos WHERE escola_id=p_escola_id AND ano=v_req.ano_letivo::int;
    RETURN jsonb_build_object(
      'ok', true,
      'already_provisioned', true,
      'classes_criadas', 0,
      'turmas_criadas', 0,
      'ano_letivo_id', v_ano_letivo_id
    );
  END IF;

  INSERT INTO public.anos_letivos (escola_id, ano, nome, data_inicio, data_fim, ativo)
  VALUES (
    p_escola_id,
    v_req.ano_letivo::int,
    'Ano Letivo ' || v_req.ano_letivo,
    (v_req.ano_letivo || '-02-01')::date,
    (v_req.ano_letivo || '-12-15')::date,
    true
  )
  ON CONFLICT (escola_id, ano) DO UPDATE SET ativo = true
  RETURNING id INTO v_ano_letivo_id;

  FOR v_classe IN
    SELECT *
    FROM jsonb_to_recordset(v_req.classes) AS x(id text, nome text, nivel text, activa boolean, propina numeric)
  LOOP
    IF v_classe.activa THEN
      INSERT INTO public.classes (escola_id, nome, nivel, activa)
      VALUES (p_escola_id, v_classe.nome, v_classe.nivel, true)
      ON CONFLICT (escola_id, nome) DO UPDATE SET activa = true
      RETURNING id INTO v_classe_id;

      v_inserted_classes := v_inserted_classes + 1;

      INSERT INTO public.financeiro_tabelas (escola_id, ano_letivo, classe_id, valor_mensalidade, dia_vencimento)
      VALUES (
        p_escola_id,
        v_req.ano_letivo::int,
        v_classe_id,
        v_classe.propina,
        coalesce(nullif(v_req.financeiro->>'dia_vencimento', '')::int, 10)
      )
      ON CONFLICT DO NOTHING;
    END IF;
  END LOOP;

  FOR v_turno IN
    SELECT jsonb_object_keys(v_req.turmas)
  LOOP
    FOR v_classe_slug, v_turma_count IN
      SELECT *
      FROM jsonb_each_text(v_req.turmas->v_turno)
    LOOP
      SELECT id
        INTO v_classe_id
      FROM public.classes
      WHERE escola_id = p_escola_id
        AND (
          (v_classe_slug = 'ini' AND nome = 'Iniciação')
          OR nome = v_classe_slug || 'ª Classe'
        )
      LIMIT 1;

      IF v_classe_id IS NOT NULL THEN
        FOR v_turma_index IN 1..v_turma_count::int LOOP
          v_turma_letra := CHR(64 + v_turma_index);

          INSERT INTO public.turmas (
            escola_id, nome, curso_id, classe_id, ano_letivo, turno, status_fecho
          ) VALUES (
            p_escola_id,
            v_classe_slug || 'ª ' || v_turno || '-' || v_turma_letra,
            null,
            v_classe_id,
            v_req.ano_letivo::int,
            v_turno,
            'ABERTO'
          ) ON CONFLICT DO NOTHING;

          v_inserted_turmas := v_inserted_turmas + 1;
        END LOOP;
      END IF;
    END LOOP;
  END LOOP;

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
    'ano_letivo_id', v_ano_letivo_id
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
COMMIT;
