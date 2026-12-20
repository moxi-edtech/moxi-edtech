-- Candidate captured from current production catalog. Review before formal migration.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE OR REPLACE FUNCTION public.create_escola_with_admin(p_nome text, p_nif text DEFAULT NULL::text, p_endereco text DEFAULT NULL::text, p_admin_email text DEFAULT NULL::text, p_admin_telefone text DEFAULT NULL::text, p_admin_nome text DEFAULT NULL::text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_temp'
AS $function$
declare
  v_escola_id uuid;
  v_escola_nome text;
  v_msg text := '';
  v_user_id uuid;
  v_user_escola_id uuid;
  v_exists int;
  v_reutilizada boolean := false;
begin
  IF auth.uid() IS NULL OR NOT coalesce(public.check_super_admin_role(),false) THEN
    RAISE EXCEPTION 'ONBOARDING_FORBIDDEN' USING ERRCODE='42501';
  END IF;
  if p_nome is null or trim(p_nome) = '' then
    raise exception 'nome obrigatório' using errcode = 'P0001';
  end if;

  if p_nif is not null then
    p_nif := regexp_replace(p_nif, '\\D', '', 'g');
    if length(p_nif) <> 9 then
      raise exception 'NIF inválido (9 dígitos)' using errcode = 'P0001';
    end if;

    -- verifica existência por NIF
    select id, nome
    into v_escola_id, v_escola_nome
    from public.escolas
    where nif = p_nif
    limit 1;

    if found then
      v_reutilizada := true;
      v_msg := 'ℹ️ Escola já existente com este NIF';

      -- log específico de reutilização (não há trigger para isso)
      insert into public.escola_auditoria (escola_id, acao, mensagem, dados)
      values (v_escola_id, 'reutilizada', 'Tenant reutilizado em criação via RPC', jsonb_build_object('nif', p_nif, 'nome_solicitado', p_nome));
    else
      insert into public.escolas (nome, nif, endereco, status, onboarding_finalizado)
      values (
        trim(p_nome),
        nullif(p_nif, ''),
        nullif(trim(coalesce(p_endereco, '')), ''),
        'ativa',
        false
      )
      returning id, nome into v_escola_id, v_escola_nome;
      -- log 'criada' sai pela trigger de escolas
    end if;
  else
    -- sem NIF informado, cria sempre
    insert into public.escolas (nome, nif, endereco, status, onboarding_finalizado)
    values (
      trim(p_nome),
      null,
      nullif(trim(coalesce(p_endereco, '')), ''),
      'ativa',
      false
    )
    returning id, nome into v_escola_id, v_escola_nome;
    -- trigger registra 'criada'
  end if;

  -- vínculo opcional do admin (se existe profile por email)
  if coalesce(trim(p_admin_email), '') <> '' then
    begin
      select user_id, escola_id
        into v_user_id, v_user_escola_id
      from public.profiles
      where email = lower(trim(p_admin_email))
      limit 1;

      if found and v_user_id is not null then
        update public.profiles
           set telefone = coalesce(regexp_replace(coalesce(p_admin_telefone, ''), '\\D', '', 'g'), telefone),
               nome = coalesce(nullif(trim(coalesce(p_admin_nome, '')), ''), nome),
               role = 'admin'::public.user_role,
               escola_id = coalesce(escola_id, v_escola_id)
         where user_id = v_user_id;

        select 1 into v_exists
        from public.escola_administradores
        where escola_id = v_escola_id and user_id = v_user_id
        limit 1;

        if not found then
          insert into public.escola_administradores (escola_id, user_id, cargo)
          values (v_escola_id, v_user_id, 'administrador_principal');
        end if;

        v_msg := v_msg || ' ✅ Administrador vinculado: ' || lower(trim(p_admin_email));
      else
        v_msg := v_msg || ' ⚠️ Usuário não encontrado. Vincule manualmente depois.';
      end if;
    exception when others then
      v_msg := v_msg || ' ⚠️ Erro ao vincular administrador.';
    end;
  end if;

  return json_build_object(
    'ok', true,
    'escolaId', v_escola_id,
    'escolaNome', v_escola_nome,
    'reutilizada', v_reutilizada,
    'mensagemAdmin', coalesce(v_msg, '')
  );
end;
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
  v_result jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.check_super_admin_role(),false) THEN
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

  SELECT EXISTS(
    SELECT 1
    FROM public.escolas
    WHERE id = p_escola_id
  ) INTO v_escola_exists;

  IF NOT v_escola_exists THEN
    RAISE EXCEPTION 'Escola destino não encontrada.';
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
  BEGIN
    v_afiliado_codigo := upper(trim(coalesce(v_req.financeiro->>'influencer_codigo', '')));
    v_plano_interesse := coalesce(v_req.financeiro->>'plano_interesse', 'essencial');
    v_plan_tier := v_plano_interesse::public.app_plan_tier;

    SELECT coalesce(price_mensal_kz, 80000) INTO v_valor_mensal
    FROM public.app_plan_limits
    WHERE plan = v_plan_tier
    LIMIT 1;

    IF v_valor_mensal IS NULL THEN
      IF v_plano_interesse = 'profissional' THEN
        v_valor_mensal := 140000;
      ELSIF v_plano_interesse = 'premium' THEN
        v_valor_mensal := 250000;
      ELSE
        v_valor_mensal := 80000;
      END IF;
    END IF;

    v_trial_days := coalesce(nullif(v_req.financeiro->>'trial_days', '')::integer, 15);
    IF v_trial_days < 0 OR v_trial_days > 30 THEN
      v_trial_days := 15;
    END IF;

    v_data_renovacao := now() + (v_trial_days || ' days')::interval;

    -- Insert active/pending subscription with custom trial duration
    IF NOT EXISTS (SELECT 1 FROM public.assinaturas WHERE escola_id = p_escola_id) THEN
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

    -- Insert 100% activation commission
    IF v_afiliado_codigo <> '' THEN
      SELECT id INTO v_afiliado_id
      FROM public.afiliados
      WHERE codigo = v_afiliado_codigo AND ativo = true
      LIMIT 1;

      IF v_afiliado_id IS NOT NULL THEN
        v_membro_id := nullif(v_req.financeiro->>'converted_by_membro_id', '')::uuid;
        v_taxa_ativacao := coalesce(nullif(v_req.financeiro->>'taxa_ativacao', '')::integer, 50000);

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
  IF auth.uid() IS NULL OR NOT coalesce(public.check_super_admin_role(),false) THEN
    RAISE EXCEPTION 'ONBOARDING_FORBIDDEN' USING ERRCODE='42501';
  END IF;
  IF p_actor_id IS NOT NULL AND p_actor_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'ONBOARDING_ACTOR_MISMATCH' USING ERRCODE='42501';
  END IF;
  p_actor_id := auth.uid();
  SELECT * INTO STRICT v_request FROM public.onboarding_requests WHERE id=p_request_id FOR UPDATE;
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
      p_admin_email,
      p_admin_telefone,
      p_admin_nome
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

  IF p_plano IS NOT NULL AND p_plano IN ('essencial', 'profissional', 'premium') THEN
    UPDATE public.escolas
    SET plano_atual = p_plano::public.app_plan_tier
    WHERE id = v_escola_id;
  END IF;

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

-- Scoped operation only: no persistent membership/profile change or service
-- key. Invoker executes existing tenant-aware installer after verified binding.
CREATE FUNCTION public.super_admin_install_onboarding_curriculum(p_request_id uuid,p_escola_id uuid,p_ano_letivo_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $scope$
DECLARE v_request record; v_claims text; v_result jsonb; v_preset text;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.check_super_admin_role(),false) THEN
   RAISE EXCEPTION 'ONBOARDING_FORBIDDEN' USING ERRCODE='42501'; END IF;
 -- The global actor must pass the actual provisioned request and explicit
 -- school; the preset and calendar are derived from that request.
 SELECT r.escola_id,r.status,r.ano_letivo,r.curriculum_preset,r.financeiro INTO v_request
 FROM public.onboarding_requests r WHERE r.id=p_request_id FOR UPDATE;
 IF NOT FOUND OR v_request.status<>'activo' OR v_request.escola_id IS DISTINCT FROM p_escola_id OR p_escola_id IS NULL THEN
   RAISE EXCEPTION 'ONBOARDING_SCHOOL_MISMATCH' USING ERRCODE='42501'; END IF;
 v_preset:=coalesce(nullif(trim(v_request.curriculum_preset),''),nullif(trim(v_request.financeiro->>'curriculum_preset'),''));
 v_claims:=current_setting('request.jwt.claims',true);
 BEGIN
   PERFORM set_config('request.jwt.claims',jsonb_set(coalesce(nullif(v_claims,'')::jsonb,'{}'::jsonb),'{escola_id}',to_jsonb(p_escola_id),true)::text,true);
   IF public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id OR NOT EXISTS(
     SELECT 1 FROM public.anos_letivos y WHERE y.escola_id=p_escola_id AND y.id=p_ano_letivo_id
       AND y.ano::text=v_request.ano_letivo AND y.ativo
   ) THEN RAISE EXCEPTION 'ONBOARDING_YEAR_MISMATCH' USING ERRCODE='23514'; END IF;
   IF v_preset IS NULL THEN
     PERFORM set_config('request.jwt.claims',coalesce(v_claims,''),true);
     RETURN jsonb_build_object('ok',true,'status','not_requested');
   END IF;
   -- Do not re-run a successful installation: the existing orchestrator
   -- upserts the course before its already-published check.
   IF EXISTS (
     SELECT 1 FROM public.cursos cr JOIN public.curso_curriculos cc
       ON cc.escola_id=cr.escola_id AND cc.curso_id=cr.id
       AND cc.ano_letivo_id=p_ano_letivo_id AND cc.status='published'
     WHERE cr.escola_id=p_escola_id AND cr.curriculum_key=v_preset
   ) THEN
     -- A previously published curriculum may have been customized. Preserve
     -- it rather than claiming that the original preset was reapplied.
     PERFORM set_config('request.jwt.claims',coalesce(v_claims,''),true);
     RETURN jsonb_build_object('ok',true,'status','already_published');
   END IF;
   v_result:=public.curriculo_install_orchestrated(p_escola_id,v_preset,p_ano_letivo_id,true,false,NULL,NULL,'onboarding:'||p_request_id::text);
   IF coalesce((v_result->>'ok')::boolean,false) IS NOT TRUE THEN
     -- Roll back any partial writes on a logical failure, including a course
     -- upsert performed before the installer's already-published check.
     RAISE EXCEPTION USING ERRCODE='P0C02',MESSAGE=coalesce(v_result->>'code','ONBOARDING_CURRICULUM_PENDING');
   END IF;
   IF v_result->'operation_status'->'publish'->>'status' IS DISTINCT FROM 'success' THEN
     RAISE EXCEPTION 'ONBOARDING_PUBLICATION_NOT_CONFIRMED' USING ERRCODE='23514'; END IF;
   PERFORM set_config('request.jwt.claims',coalesce(v_claims,''),true);
   RETURN jsonb_build_object('ok',true,'status','published','result',v_result);
 EXCEPTION WHEN SQLSTATE 'P0C02' THEN
   -- The subtransaction restores claims and all writes automatically.
   RETURN jsonb_build_object('ok',false,'status','pending','message',SQLERRM);
 END;
END $scope$;
REVOKE ALL ON FUNCTION public.super_admin_install_onboarding_curriculum(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.super_admin_install_onboarding_curriculum(uuid,uuid,uuid) TO authenticated;

COMMIT;
