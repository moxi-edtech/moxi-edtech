-- Disposable PG17 ONLY. The two transition bodies below are copied byte-for-byte
-- from the installed homologation baseline (checked by the incremental migration).
-- Downstream prices/conversion/ledger are synthetic doubles: this gate tests the
-- orchestration, locked snapshot checks, grants and history, not full school setup.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE SCHEMA auth;
CREATE SCHEMA storage;
CREATE SCHEMA internal;
CREATE SCHEMA extensions;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('fixture.actor',true),'')::uuid$$;
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('fixture.school',true),'')::uuid$$;
CREATE FUNCTION public.klasse_auth_session_live() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT coalesce(current_setting('fixture.live',true),'')='yes'$$;
CREATE FUNCTION public.user_has_role_in_school(uuid,text[]) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT $1=public.current_tenant_escola_id() AND auth.uid() IS NOT NULL AND coalesce(current_setting('fixture.operator',true),'')='yes'$$;
CREATE FUNCTION public.check_super_admin_role() RETURNS boolean LANGUAGE sql AS $$SELECT false$$;
CREATE TYPE public.pagamento_metodo AS ENUM ('cash','tpa','transfer','mcx','kwik');
CREATE TABLE public.candidaturas(id uuid PRIMARY KEY,escola_id uuid NOT NULL,status text,updated_at timestamptz DEFAULT now(),dados_candidato jsonb,turma_preferencial_id uuid,matricula_id uuid,aluno_id uuid,curso_id uuid,classe_id uuid,ano_letivo integer,turno text,source text,nome_candidato text);
CREATE TABLE public.matriculas(id uuid PRIMARY KEY,escola_id uuid,aluno_id uuid,turma_id uuid,session_id uuid,status text,numero_matricula text);
CREATE TABLE public.pagamentos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,aluno_id uuid,mensalidade_id uuid,status text,valor_pago numeric,created_at timestamptz DEFAULT now(),settled_at timestamptz,reference text,evidence_url text,meta jsonb,idempotency_key text);
CREATE TABLE public.alunos(id uuid PRIMARY KEY,escola_id uuid,nome text,nome_completo text);
CREATE TABLE public.candidaturas_status_log(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,candidatura_id uuid,from_status text,to_status text,motivo text,actor_user_id uuid,metadata jsonb,created_at timestamptz DEFAULT now());
CREATE TABLE public.servicos_escola(id uuid PRIMARY KEY,escola_id uuid,nome text,codigo text,valor_base numeric,ativo boolean);
CREATE TABLE public.mensalidades(id uuid PRIMARY KEY,escola_id uuid,aluno_id uuid,matricula_id uuid,ano_referencia integer,mes_referencia integer,valor_previsto numeric,valor numeric,valor_pago_total numeric,status text);
CREATE TABLE storage.objects(bucket_id text,name text,PRIMARY KEY(bucket_id,name));
CREATE TABLE public.turmas(id uuid PRIMARY KEY,escola_id uuid,curso_id uuid,classe_id uuid,ano_letivo integer,ano_letivo_id uuid,turno text,capacidade_maxima integer,opcoes_curriculares_turma jsonb DEFAULT '{}');
CREATE TABLE public.curso_matriz(escola_id uuid,curso_id uuid,classe_id uuid,ativo boolean,grupo_opcao_turma text,curso_curriculo_id uuid);
CREATE TABLE public.curso_curriculos(id uuid,escola_id uuid,curso_id uuid,ano_letivo_id uuid,status text,classe_id uuid);
CREATE TABLE public.anos_letivos(escola_id uuid,ano integer,ativo boolean);
CREATE TABLE public.escolas(id uuid PRIMARY KEY,config_portal_admissao jsonb);
CREATE TABLE public.idempotency_keys(escola_id uuid,scope text,key text,result jsonb,PRIMARY KEY(escola_id,scope,key));
CREATE VIEW public.vw_recebimentos_manuais_historico WITH(security_invoker=true) AS
SELECT p.id AS pagamento_id,p.escola_id,p.aluno_id,'Fixture'::text AS aluno_nome,'mensalidade'::text AS tipo_entidade,1 AS quantidade_itens,p.valor_pago AS valor_declarado,NULL::text[] AS competencias,NULL::text AS servico_nome,p.reference,p.created_at AS enviado_em,p.settled_at AS decidido_em,p.created_at AS registado_em,'approved'::text AS estado FROM public.pagamentos p WHERE p.mensalidade_id IS NOT NULL;
CREATE FUNCTION public.financeiro_resolver_preco_v1(uuid,integer,uuid,uuid) RETURNS TABLE(id uuid,curso_id uuid,classe_id uuid,valor_matricula numeric,valor_mensalidade numeric,dia_vencimento integer) LANGUAGE sql AS $$SELECT gen_random_uuid(),$3,$4,4000::numeric,30000::numeric,5$$;
CREATE FUNCTION public.admissao_convert_to_matricula(uuid,uuid,jsonb) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE u uuid:=gen_random_uuid(); m uuid:=gen_random_uuid();
BEGIN
 INSERT INTO public.alunos VALUES(u,$1,'Fixture','Fixture');
 INSERT INTO public.matriculas VALUES(m,$1,u,($3->>'turma_id')::uuid,gen_random_uuid(),'ativo','fixture');
 UPDATE public.candidaturas SET status='matriculado',matricula_id=m,aluno_id=u WHERE escola_id=$1 AND id=$2;
 RETURN m;
END $$;
CREATE FUNCTION public.klasse_alterar_agregado_v1(uuid,uuid,uuid,boolean,boolean,text,text,uuid) RETURNS jsonb LANGUAGE sql AS $$SELECT '{"ok":true}'::jsonb$$;
CREATE FUNCTION public.financeiro_registrar_pagamento_secretaria(uuid,uuid,uuid,numeric,public.pagamento_metodo,text,text,text,jsonb) RETURNS public.pagamentos LANGUAGE plpgsql AS $$
DECLARE p public.pagamentos%ROWTYPE;
BEGIN
 IF current_setting('fixture.fail_ledger',true)='yes' THEN RAISE EXCEPTION 'FIXTURE_LEDGER_FAILURE'; END IF;
 INSERT INTO public.pagamentos(escola_id,aluno_id,mensalidade_id,valor_pago,status,settled_at,reference,evidence_url,meta,idempotency_key)
 VALUES($1,$2,$3,$4,CASE WHEN $5='cash' THEN 'settled' ELSE 'pending' END,CASE WHEN $5='cash' THEN now() END,$6,$7,$9,$9->>'idempotency_key') RETURNING * INTO p;
 RETURN p;
END $$;
CREATE FUNCTION public.financeiro_settle_pagamento(uuid,uuid,jsonb) RETURNS public.pagamentos LANGUAGE plpgsql AS $$
DECLARE p public.pagamentos%ROWTYPE;
BEGIN
 IF current_setting('fixture.fail_settle',true)='yes' THEN RAISE EXCEPTION 'FIXTURE_SETTLE_FAILURE'; END IF;
 UPDATE public.pagamentos SET status='settled',settled_at=now() WHERE escola_id=$1 AND id=$2 RETURNING * INTO p;
 RETURN p;
END $$;
-- Deliberately fail unsupported downstream paths instead of pretending to test them.
CREATE FUNCTION public.financeiro_registrar_pagamentos_secretaria_batch(uuid,uuid,jsonb,public.pagamento_metodo,text,text,text,text,jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'FIXTURE_BATCH_NOT_IMPLEMENTED'; END$$;
CREATE FUNCTION internal.curricular_cohort_matrix_ids_v1(uuid,uuid,uuid) RETURNS uuid[] LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'FIXTURE_CURRICULUM_NOT_IMPLEMENTED'; END$$;
CREATE FUNCTION public.create_audit_event(uuid,text,text,text,jsonb,jsonb,text,jsonb) RETURNS void LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'FIXTURE_OVERRIDE_NOT_IMPLEMENTED'; END$$;
GRANT USAGE ON SCHEMA public,auth,storage TO authenticated,anon;
GRANT SELECT,INSERT,UPDATE ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT SELECT ON storage.objects TO authenticated;
DO $$DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['candidaturas','matriculas','pagamentos','alunos','candidaturas_status_log','mensalidades','servicos_escola','idempotency_keys'] LOOP
 EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY tenant_fixture ON public.%I TO authenticated USING(escola_id=public.current_tenant_escola_id()) WITH CHECK(escola_id=public.current_tenant_escola_id())',t);
 END LOOP;
END$$;

CREATE OR REPLACE FUNCTION public.admissao_finalizar_matricula(p_escola_id uuid, p_candidatura_id uuid, p_turma_id uuid, p_pagamento jsonb DEFAULT '{}'::jsonb, p_idempotency_key text DEFAULT NULL::text, p_observacao text DEFAULT NULL::text, p_override_capacidade boolean DEFAULT false, p_override_motivo text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_tenant uuid := public.current_tenant_escola_id();
  v_cand public.candidaturas%ROWTYPE;
  v_turma record;
  v_active_ano integer;
  v_admission_ano integer;
  v_preco_id uuid;
  v_origem_preco text;
  v_valor_matricula numeric(12,2);
  v_valor_mensalidade numeric(12,2);
  v_dia_vencimento integer;
  v_payment jsonb := coalesce(p_pagamento, '{}'::jsonb);
  v_payment_base jsonb := '{}'::jsonb;
  v_payment_metadata jsonb := '{}'::jsonb;
  v_dados jsonb := '{}'::jsonb;
  v_amount numeric(12,2);
  v_amount_raw text;
  v_metodo text;
  v_referencia text;
  v_comprovativo_url text;
  v_is_parcial boolean := false;
  v_status text;
  v_matricula_id uuid;
  v_aluno_id uuid;
  v_numero_matricula text;
  v_idempotency_key text := nullif(trim(coalesce(p_idempotency_key, '')), '');
  v_existing jsonb;
  v_result jsonb;
  v_matriculados_ativos integer := 0;
  v_override_motivo text := nullif(trim(coalesce(p_override_motivo, '')), '');
  v_override_autorizado boolean := false;
  v_capacidade_excedida boolean := false;
  v_capacity_metadata jsonb := '{}'::jsonb;
BEGIN
  IF p_escola_id IS NULL OR p_escola_id <> v_tenant THEN
    RAISE EXCEPTION 'Acesso negado: escola inválida.';
  END IF;

  IF p_candidatura_id IS NULL THEN
    RAISE EXCEPTION 'Candidatura obrigatória.';
  END IF;

  IF p_turma_id IS NULL THEN
    RAISE EXCEPTION 'Selecione a turma antes de finalizar a matrícula.';
  END IF;

  IF NOT public.user_has_role_in_school(
    p_escola_id,
    array['secretaria','admin','admin_escola','staff_admin','financeiro','diretor']
  ) THEN
    RAISE EXCEPTION 'Acesso negado: permissões insuficientes.';
  END IF;

  IF v_idempotency_key IS NOT NULL THEN
    SELECT ik.result
    INTO v_existing
    FROM public.idempotency_keys ik
    WHERE ik.escola_id = p_escola_id
      AND ik.scope = 'admissao_finalizar_matricula'
      AND ik.key = v_idempotency_key;

    IF v_existing IS NOT NULL THEN
      RETURN v_existing;
    END IF;
  END IF;

  SELECT *
  INTO v_cand
  FROM public.candidaturas c
  WHERE c.id = p_candidatura_id
    AND c.escola_id = v_tenant
  FOR UPDATE;

  IF v_cand.id IS NULL THEN
    RAISE EXCEPTION 'Candidatura não encontrada ou acesso negado.';
  END IF;

  v_status := lower(coalesce(v_cand.status, ''));

  IF v_status IN ('matriculado', 'convertida', 'convertido') THEN
    IF v_cand.matricula_id IS NULL THEN
      RAISE EXCEPTION 'Candidatura já convertida, mas sem matrícula vinculada.';
    END IF;

    SELECT m.numero_matricula::text
    INTO v_numero_matricula
    FROM public.matriculas m
    WHERE m.id = v_cand.matricula_id
      AND m.escola_id = p_escola_id;

    v_result := jsonb_build_object(
      'ok', true,
      'already_processed', true,
      'candidatura_id', p_candidatura_id,
      'matricula_id', v_cand.matricula_id,
      'numero_matricula', v_numero_matricula,
      'status', 'matriculado'
    );

    IF v_idempotency_key IS NOT NULL THEN
      INSERT INTO public.idempotency_keys(escola_id, scope, key, result)
      VALUES (p_escola_id, 'admissao_finalizar_matricula', v_idempotency_key, v_result)
      ON CONFLICT (escola_id, scope, key) DO UPDATE
      SET result = EXCLUDED.result;
    END IF;

    RETURN v_result;
  END IF;

  IF v_status NOT IN (
    'rascunho',
    'submetida',
    'em_analise',
    'pendente',
    'lista_espera',
    'aprovada',
    'aguardando_pagamento',
    'aguardando_compensacao'
  ) THEN
    RAISE EXCEPTION 'Transição inválida: status atual = %', coalesce(v_cand.status, 'NULL');
  END IF;

  SELECT
    t.id,
    t.escola_id,
    t.curso_id,
    t.classe_id,
    t.ano_letivo,
    t.turno,
    t.capacidade_maxima
  INTO v_turma
  FROM public.turmas t
  WHERE t.id = p_turma_id
    AND t.escola_id = p_escola_id
  FOR UPDATE;

  IF v_turma.id IS NULL THEN
    RAISE EXCEPTION 'Turma não pertence à escola.';
  END IF;

  -- The existing turma FOR UPDATE is held. Compare the operator's explicit
  -- choice to the current turma, then use the established curriculum resolver.
  -- Ungrouped legacy callers may omit this transport metadata.
  IF EXISTS(SELECT 1 FROM public.turmas t WHERE t.id=p_turma_id AND t.escola_id=p_escola_id
      AND t.opcoes_curriculares_turma<>'{}'::jsonb)
     OR v_payment ? 'opcoes_curriculares_turma'
     OR EXISTS(SELECT 1 FROM public.turmas t
       JOIN public.curso_matriz cm ON cm.escola_id=t.escola_id AND cm.curso_id=t.curso_id
         AND cm.classe_id=t.classe_id AND cm.ativo AND cm.grupo_opcao_turma IS NOT NULL
       JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=t.escola_id
         AND cc.curso_id=t.curso_id AND cc.ano_letivo_id=t.ano_letivo_id AND cc.status='published'
         AND (cc.classe_id IS NULL OR cc.classe_id=t.classe_id)
       WHERE t.id=p_turma_id AND t.escola_id=p_escola_id) THEN
    PERFORM internal.curricular_cohort_matrix_ids_v1(p_escola_id,p_turma_id,NULL);
    IF NOT EXISTS(SELECT 1 FROM public.turmas t WHERE t.id=p_turma_id AND t.escola_id=p_escola_id
      AND t.opcoes_curriculares_turma=coalesce(v_payment->'opcoes_curriculares_turma','{}'::jsonb)) THEN
      RAISE EXCEPTION 'CURRICULAR_COHORT_CHOICE_MISMATCH' USING ERRCODE='23514';
    END IF;
    -- Do not persist academic selection as payment metadata.
    v_payment:=v_payment-'opcoes_curriculares_turma';
  END IF;

  IF v_turma.curso_id IS NULL OR v_turma.ano_letivo IS NULL THEN
    RAISE EXCEPTION 'Turma incompleta: curso ou ano letivo não configurado.';
  END IF;

  SELECT count(*)::integer
  INTO v_matriculados_ativos
  FROM public.matriculas m
  WHERE m.escola_id = p_escola_id
    AND m.turma_id = p_turma_id
    AND lower(coalesce(m.status, '')) IN ('ativa', 'ativo', 'active');

  v_capacidade_excedida :=
    v_turma.capacidade_maxima IS NOT NULL
    AND v_matriculados_ativos + 1 > v_turma.capacidade_maxima;

  IF p_override_capacidade THEN
    v_override_autorizado :=
      public.check_super_admin_role()
      OR public.user_has_role_in_school(
        p_escola_id,
        array['admin','admin_escola','diretor','staff_admin']
      );

    IF NOT v_override_autorizado THEN
      RAISE EXCEPTION 'Override de capacidade não autorizado para este usuário.';
    END IF;

    IF v_override_motivo IS NULL OR length(v_override_motivo) < 10 THEN
      RAISE EXCEPTION 'Motivo obrigatório para override de capacidade.';
    END IF;
  END IF;

  IF v_capacidade_excedida AND NOT p_override_capacidade THEN
    RAISE EXCEPTION 'TURMA_LOTADA_CAPACIDADE: Turma lotada. Use override com motivo obrigatório para efetivar matrícula acima da capacidade.';
  END IF;

  v_capacity_metadata := jsonb_strip_nulls(jsonb_build_object(
    'turma_id', p_turma_id,
    'capacidade_maxima', v_turma.capacidade_maxima,
    'matriculados_antes', v_matriculados_ativos,
    'matriculados_depois_estimado', v_matriculados_ativos + 1,
    'override_capacidade', p_override_capacidade,
    'override_motivo', v_override_motivo,
    'capacidade_excedida', v_capacidade_excedida,
    'source', 'admissao_finalizar_matricula'
  ));

  SELECT al.ano
  INTO v_active_ano
  FROM public.anos_letivos al
  WHERE al.escola_id = p_escola_id
    AND al.ativo = true
  ORDER BY al.ano DESC
  LIMIT 1;

  SELECT
    CASE
      WHEN coalesce(e.config_portal_admissao->>'ano_letivo_admissoes', '') ~ '^[0-9]{4}$'
        THEN (e.config_portal_admissao->>'ano_letivo_admissoes')::integer
      ELSE NULL
    END
  INTO v_admission_ano
  FROM public.escolas e
  WHERE e.id = p_escola_id;

  IF v_active_ano IS NOT NULL
    AND v_turma.ano_letivo IS DISTINCT FROM v_active_ano
    AND (v_admission_ano IS NULL OR v_turma.ano_letivo IS DISTINCT FROM v_admission_ano)
  THEN
    RAISE EXCEPTION
      'Turma selecionada pertence ao ano letivo %, mas o ano operacional ativo é % e o ano de admissões é %.',
      v_turma.ano_letivo,
      v_active_ano,
      coalesce(v_admission_ano::text, 'não configurado');
  END IF;

  SELECT f.id, CASE WHEN f.curso_id IS NOT NULL AND f.classe_id IS NOT NULL THEN 'especifica' WHEN f.classe_id IS NOT NULL THEN 'classe' WHEN f.curso_id IS NOT NULL THEN 'curso' ELSE 'geral' END,
 f.valor_matricula,f.valor_mensalidade,f.dia_vencimento
 INTO v_preco_id,v_origem_preco,v_valor_matricula,v_valor_mensalidade,v_dia_vencimento
 FROM public.financeiro_resolver_preco_v1(p_escola_id,v_turma.ano_letivo,v_turma.curso_id,v_turma.classe_id) f;

  IF v_preco_id IS NULL OR coalesce(v_valor_matricula, 0) <= 0 THEN
    RAISE EXCEPTION
      'Tabela de preço da matrícula não configurada para a turma/ano letivo selecionado.';
  END IF;

  v_metodo := upper(nullif(trim(coalesce(v_payment->>'metodo_pagamento', v_payment->>'metodo', 'CASH')), ''));
  IF v_metodo IS NULL THEN
    v_metodo := 'CASH';
  END IF;

  IF v_metodo NOT IN ('TPA', 'CASH', 'TRANSFERENCIA') THEN
    RAISE EXCEPTION 'Método de pagamento inválido: %', v_metodo;
  END IF;

  v_is_parcial := lower(coalesce(v_payment->>'parcial', 'false')) IN ('true', '1', 'yes', 'sim');
  v_amount_raw := nullif(trim(coalesce(v_payment->>'amount', v_payment->>'valor_pago', '')), '');

  IF v_amount_raw IS NOT NULL THEN
    BEGIN
      v_amount := v_amount_raw::numeric;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'Valor pago inválido.';
    END;
  END IF;

  IF v_is_parcial THEN
    IF v_amount IS NULL OR v_amount <= 0 THEN
      RAISE EXCEPTION 'Informe o valor pago.';
    END IF;

    IF v_amount >= v_valor_matricula THEN
      RAISE EXCEPTION 'Pagamento parcial deve ser menor que o valor total da matrícula.';
    END IF;
  ELSE
    v_amount := v_valor_matricula;
  END IF;

  IF v_amount <= 0 THEN
    RAISE EXCEPTION 'Valor da matrícula inválido.';
  END IF;

  v_referencia := nullif(trim(coalesce(v_payment->>'referencia', '')), '');
  v_comprovativo_url := nullif(trim(coalesce(v_payment->>'comprovativo_url', '')), '');

  IF jsonb_typeof(coalesce(v_cand.dados_candidato, '{}'::jsonb)) = 'object' THEN
    v_dados := coalesce(v_cand.dados_candidato, '{}'::jsonb);
  ELSE
    v_dados := '{}'::jsonb;
  END IF;

  v_payment_base :=
    CASE
      WHEN jsonb_typeof(v_dados->'pagamento') = 'object' THEN v_dados->'pagamento'
      ELSE '{}'::jsonb
    END;

  v_payment_metadata := jsonb_strip_nulls(jsonb_build_object(
    'metodo', v_metodo,
    'amount', v_amount,
    'parcial', v_is_parcial,
    'valor_matricula', v_valor_matricula,
    'financeiro_tabela_id', v_preco_id,
    'origem_preco', v_origem_preco,
    'referencia', v_referencia,
    'comprovativo_url', v_comprovativo_url
  ));

  v_dados :=
    v_dados ||
    jsonb_build_object(
      'curso_id', v_turma.curso_id,
      'classe_id', v_turma.classe_id,
      'turma_preferencial_id', v_turma.id,
      'ano_letivo', v_turma.ano_letivo,
      'turno', v_turma.turno,
      'pagamento', v_payment_base || v_payment_metadata,
      'capacidade', v_capacity_metadata
    );

  UPDATE public.candidaturas
  SET
    curso_id = v_turma.curso_id,
    classe_id = v_turma.classe_id,
    turma_preferencial_id = v_turma.id,
    ano_letivo = v_turma.ano_letivo,
    turno = v_turma.turno,
    dados_candidato = v_dados,
    updated_at = now()
  WHERE id = p_candidatura_id
    AND escola_id = p_escola_id;

  IF v_status = 'rascunho' THEN
    INSERT INTO public.candidaturas_status_log (
      escola_id, candidatura_id, from_status, to_status, motivo, metadata
    ) VALUES (
      p_escola_id, p_candidatura_id, v_cand.status, 'submetida',
      coalesce(p_observacao, 'Finalização de matrícula via RPC oficial'),
      v_capacity_metadata
    );

    PERFORM set_config('app.rpc_internal', 'on', true);

    UPDATE public.candidaturas
    SET status = 'submetida',
        source = coalesce(nullif(source, ''), 'walkin'),
        updated_at = now()
    WHERE id = p_candidatura_id
      AND escola_id = p_escola_id;

    v_status := 'submetida';
  END IF;

  IF v_status IN ('submetida', 'em_analise', 'pendente', 'lista_espera') THEN
    INSERT INTO public.candidaturas_status_log (
      escola_id, candidatura_id, from_status, to_status, motivo, metadata
    ) VALUES (
      p_escola_id, p_candidatura_id, v_status, 'aprovada',
      coalesce(p_observacao, 'Aprovação automática na finalização de matrícula'),
      v_capacity_metadata
    );

    PERFORM set_config('app.rpc_internal', 'on', true);

    UPDATE public.candidaturas
    SET status = 'aprovada',
        dados_candidato = coalesce(dados_candidato, '{}'::jsonb) ||
          jsonb_build_object(
            'aprovacao_obs', p_observacao,
            'aprovada_at', now(),
            'capacidade', v_capacity_metadata
          ),
        updated_at = now()
    WHERE id = p_candidatura_id
      AND escola_id = p_escola_id;

    v_status := 'aprovada';
  END IF;

  SELECT public.admissao_convert_to_matricula(
    p_escola_id,
    p_candidatura_id,
    jsonb_build_object(
      'turma_id', p_turma_id,
      'metodo_pagamento', v_metodo,
      'amount', v_amount,
      'parcial', v_is_parcial,
      'referencia', v_referencia,
      'comprovativo_url', v_comprovativo_url,
      'valor_matricula', v_valor_matricula,
      'financeiro_tabela_id', v_preco_id,
      'origem_preco', v_origem_preco,
      'idempotency_key', v_idempotency_key,
      'capacidade', v_capacity_metadata,
      'source', 'admissao_finalizar_matricula'
    )
  )
  INTO v_matricula_id;

  SELECT m.numero_matricula::text, m.aluno_id
  INTO v_numero_matricula, v_aluno_id
  FROM public.matriculas m
  WHERE m.id = v_matricula_id
    AND m.escola_id = p_escola_id;

  IF p_override_capacidade THEN
    INSERT INTO public.candidaturas_status_log (
      escola_id, candidatura_id, from_status, to_status, motivo, actor_user_id, metadata
    ) VALUES (
      p_escola_id, p_candidatura_id, 'aprovada', 'matriculado',
      v_override_motivo, auth.uid(),
      v_capacity_metadata || jsonb_build_object('matricula_id', v_matricula_id)
    );

    PERFORM public.create_audit_event(
      p_escola_id,
      'ADMISSAO_CAPACIDADE_OVERRIDE',
      'matriculas',
      v_matricula_id::text,
      NULL,
      NULL,
      'secretaria',
      v_capacity_metadata || jsonb_build_object(
        'candidatura_id', p_candidatura_id,
        'matricula_id', v_matricula_id
      )
    );
  END IF;

  v_result := jsonb_build_object(
    'ok', true,
    'candidatura_id', p_candidatura_id,
    'matricula_id', v_matricula_id,
    'aluno_id', v_aluno_id,
    'numero_matricula', v_numero_matricula,
    'turma_id', p_turma_id,
    'curso_id', v_turma.curso_id,
    'classe_id', v_turma.classe_id,
    'ano_letivo', v_turma.ano_letivo,
    'valor_matricula', v_valor_matricula,
    'valor_pago', v_amount,
    'pagamento_parcial', v_is_parcial,
    'origem_preco', v_origem_preco,
    'override_capacidade', p_override_capacidade,
    'override_motivo', v_override_motivo,
    'capacidade_maxima', v_turma.capacidade_maxima,
    'matriculados_antes', v_matriculados_ativos,
    'status', 'matriculado'
  );

  IF v_idempotency_key IS NOT NULL THEN
    INSERT INTO public.idempotency_keys(escola_id, scope, key, result)
    VALUES (p_escola_id, 'admissao_finalizar_matricula', v_idempotency_key, v_result)
    ON CONFLICT (escola_id, scope, key) DO UPDATE
    SET result = EXCLUDED.result;
  END IF;

  RETURN v_result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.admissao_reject(p_escola_id uuid, p_candidatura_id uuid, p_motivo text, p_metadata jsonb DEFAULT '{}'::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
 DECLARE
   v_tenant uuid := public.current_tenant_escola_id();
   v_cand record;
 BEGIN
   IF p_motivo IS NULL OR length(trim(p_motivo)) < 3 THEN
     RAISE EXCEPTION 'Motivo de rejeição é obrigatório.';
   END IF;

   IF p_escola_id IS NULL OR p_escola_id <> v_tenant THEN
     RAISE EXCEPTION 'Acesso negado: escola inválida';
   END IF;

   IF NOT public.user_has_role_in_school(p_escola_id, array['secretaria','admin','admin_escola','staff_admin','financeiro']) THEN
     RAISE EXCEPTION 'Acesso negado: permissões insuficientes';
   END IF;

   SELECT *
   INTO v_cand
   FROM public.candidaturas
   WHERE id = p_candidatura_id
     AND escola_id = v_tenant
   FOR UPDATE;

   IF v_cand.status IS NULL THEN
     RAISE EXCEPTION 'Candidatura não encontrada ou acesso negado';
   END IF;

   IF v_cand.status = 'rejeitada' THEN
     RETURN p_candidatura_id;
   END IF;

   -- ADICIONADO 'pendente' e 'documentos_reenviados' NA LISTA ABAIXO
   IF v_cand.status NOT IN ('submetida', 'em_analise', 'aprovada', 'aguardando_pagamento', 'aguardando_compensacao', 'pendente', 'documentos_reenviados') THEN
     RAISE EXCEPTION 'Transição inválida: % -> rejeitada', v_cand.status;
   END IF;

   INSERT INTO public.candidaturas_status_log (
     escola_id,
     candidatura_id,
     from_status,
     to_status,
     motivo,
     metadata
   ) VALUES (
     p_escola_id,
     p_candidatura_id,
     v_cand.status,
     'rejeitada',
     trim(p_motivo),
     coalesce(p_metadata, '{}'::jsonb)
   );

   PERFORM set_config('app.rpc_internal', 'on', true);

   UPDATE public.candidaturas
   SET
     status = 'rejeitada',
     dados_candidato = coalesce(dados_candidato, '{}'::jsonb) ||
       jsonb_build_object(
         'rejeicao_motivo', trim(p_motivo),
         'rejeitada_at', now()
       ),
     updated_at = now()
   WHERE id = p_candidatura_id
     AND escola_id = v_tenant;

   RETURN p_candidatura_id;
 END;
 $function$;
