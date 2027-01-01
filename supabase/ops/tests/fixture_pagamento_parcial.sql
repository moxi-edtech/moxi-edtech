-- Base descartável com as funções reais de cobrança e recibo, tal como estão instaladas.
\set ON_ERROR_STOP on
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA auth; CREATE SCHEMA internal; CREATE SCHEMA extensions; CREATE EXTENSION "uuid-ossp";
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('t.user',true),'')::uuid $$;
CREATE FUNCTION public.safe_auth_uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT auth.uid() $$;
CREATE FUNCTION public.is_super_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('t.escola',true),'')::uuid $$;
CREATE FUNCTION public.user_has_role_in_school(p uuid,r text[]) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT p=public.current_tenant_escola_id() AND current_setting('t.papel',true)=ANY(r) $$;
CREATE TABLE public.escolas(id uuid PRIMARY KEY,nome text);
CREATE TABLE public.profiles(user_id uuid,escola_id uuid,current_escola_id uuid);
CREATE TABLE public.classes(id uuid,nome text,escola_id uuid); CREATE TABLE public.cursos(id uuid,nome text,escola_id uuid);
CREATE TABLE public.turma_janelas_cobranca(turma_id uuid,ano_letivo_id uuid,data_inicio date,data_fim date); CREATE FUNCTION public.is_turma_classe_exame(uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
CREATE TABLE public.matricula_reclassificacoes(escola_id uuid,aluno_id uuid,status text);
CREATE TABLE public.fiscal_documentos(id uuid PRIMARY KEY,empresa_id uuid,tipo_documento text,status text,numero_formatado text,total_bruto_aoa numeric,total_liquido_aoa numeric,total_impostos_aoa numeric);
CREATE SEQUENCE public.numeros; CREATE FUNCTION public.next_documento_numero(uuid) RETURNS bigint LANGUAGE sql AS $$ SELECT nextval('public.numeros') $$;
CREATE TYPE public.financeiro_origem AS ENUM ('mensalidade','matricula','venda_avulsa','multa','taxa_extra','estorno','ajuste','servico_balcao');
CREATE TYPE public.financeiro_status AS ENUM ('pendente','pago','parcial','vencido','cancelado');
CREATE TYPE public.financeiro_tipo_transacao AS ENUM ('debito','credito');
CREATE TYPE public.metodo_pagamento_enum AS ENUM ('numerario','multicaixa','transferencia','deposito');
CREATE TYPE public.outbox_status AS ENUM ('pending','processing','sent','failed','dead');
CREATE TYPE public.pagamento_metodo AS ENUM ('cash','tpa','transfer','mcx','kwik');
CREATE TYPE public.pagamento_status AS ENUM ('pending','settled','rejected','voided');
CREATE TYPE public.tipo_documento AS ENUM ('recibo','declaracao','certificado','historico','declaracao_frequencia','declaracao_notas','comprovante_matricula','boletim_trimestral','ficha_inscricao','cartao_estudante');
CREATE TABLE public.alunos(id uuid DEFAULT uuid_generate_v4(),created_at timestamp with time zone DEFAULT timezone('utc'::text, now()),nome text,responsavel text,telefone_responsavel text,status text DEFAULT 'pendente'::text,profile_id uuid,deleted_at timestamp with time zone,deleted_by uuid,deletion_reason text,escola_id uuid,updated_at timestamp with time zone,import_id uuid,telefone text,bi_numero text,data_nascimento date,email text,sexo text,responsavel_nome text,responsavel_contato text,tsv tsvector,naturalidade text,numero_processo text,nif text,encarregado_nome text,encarregado_telefone text,encarregado_email text,nome_completo text,search_text text,acesso_liberado boolean DEFAULT false,codigo_ativacao text,data_ativacao timestamp with time zone,usuario_auth_id uuid,ultimo_reset_senha timestamp with time zone,numero_processo_legado text,nome_busca text,provincia text,encarregado_relacao text,pai_nome text,mae_nome text,tipo_documento text,numero_documento text,endereco text,responsavel_financeiro_nome text,responsavel_financeiro_nif text,mesmo_que_encarregado boolean,documentos jsonb DEFAULT '{}'::jsonb,campos_extras jsonb DEFAULT '{}'::jsonb,acesso_bloqueado boolean DEFAULT false,motivo_bloqueio text,bloqueado_em timestamp with time zone,bloqueado_por uuid,secretaria_search_tsv tsvector,foto_url text,updated_by uuid,family_pai_key text,family_mae_key text,family_guardian_key text,family_phone_key text);
CREATE TABLE public.anos_letivos(id uuid DEFAULT gen_random_uuid(),escola_id uuid,ano integer,data_inicio date,data_fim date,ativo boolean DEFAULT false,created_at timestamp with time zone DEFAULT now(),updated_at timestamp with time zone DEFAULT now(),descricao text,arquivado_em timestamp with time zone,arquivado_com_pendencias boolean DEFAULT false,arquivado_por uuid,updated_by uuid);
CREATE TABLE public.audit_logs(id bigint,user_id uuid,acao text,tabela text,registro_id text,meta jsonb,created_at timestamp with time zone DEFAULT now(),escola_id uuid,portal text,action text,entity text,entity_id text,details jsonb,actor_id uuid,before jsonb,after jsonb,ip text,user_agent text,actor_role text,command_center_source text);
CREATE TABLE public.documentos_emitidos(id uuid DEFAULT gen_random_uuid(),public_id uuid DEFAULT gen_random_uuid(),escola_id uuid,aluno_id uuid,mensalidade_id uuid,tipo public.tipo_documento,dados_snapshot jsonb,created_at timestamp with time zone DEFAULT now(),created_by uuid,revoked_at timestamp with time zone,revoked_by uuid,hash_validacao text,numero_sequencial integer,print_count integer DEFAULT 0,last_printed_at timestamp with time zone,idempotency_key text,idempotency_fingerprint text);
CREATE TABLE public.financeiro_estornos(id uuid DEFAULT gen_random_uuid(),escola_id uuid,mensalidade_id uuid,valor numeric DEFAULT 0,motivo text,created_by uuid,created_at timestamp with time zone DEFAULT now(),pagamento_id uuid,alocacao_id uuid,reversao_id uuid,idempotency_key text);
CREATE TABLE public.financeiro_lancamentos(id uuid DEFAULT gen_random_uuid(),escola_id uuid,aluno_id uuid,matricula_id uuid,tipo public.financeiro_tipo_transacao,origem public.financeiro_origem,descricao text,valor_original numeric DEFAULT 0,valor_multa numeric DEFAULT 0,valor_desconto numeric DEFAULT 0,valor_total numeric,mes_referencia integer,ano_referencia integer,status public.financeiro_status DEFAULT 'pendente'::financeiro_status,data_vencimento date,data_pagamento timestamp with time zone,metodo_pagamento public.metodo_pagamento_enum,comprovativo_url text,created_at timestamp with time zone DEFAULT now(),created_by uuid,updated_at timestamp with time zone DEFAULT now(),categoria text DEFAULT 'outros'::text,updated_by uuid,item_id uuid,quantidade integer,idempotency_key text);
CREATE TABLE public.financeiro_pagamento_alocacoes(id uuid DEFAULT gen_random_uuid(),escola_id uuid,pagamento_id uuid,mensalidade_id uuid,fiscal_documento_origem_id uuid,natureza text DEFAULT 'aplicacao'::text,alocacao_origem_id uuid,valor_bruto_aoa numeric,valor_liquido_aoa numeric,valor_imposto_aoa numeric,idempotency_key text,metadata jsonb DEFAULT '{}'::jsonb,created_by uuid,created_at timestamp with time zone DEFAULT now());
CREATE TABLE public.financeiro_pagamento_reversoes(id uuid DEFAULT gen_random_uuid(),escola_id uuid,pagamento_id uuid,motivo text,idempotency_key text,created_by uuid,created_at timestamp with time zone DEFAULT now(),metadata jsonb DEFAULT '{}'::jsonb);
CREATE TABLE public.financeiro_transacoes_importadas(id uuid DEFAULT gen_random_uuid(),escola_id uuid,import_id uuid,data date,descricao text,referencia text,valor numeric,tipo text,banco text,conta text,status text DEFAULT 'pendente'::text,match_confianca integer DEFAULT 0,aluno_match_details jsonb,raw_data jsonb,created_at timestamp with time zone DEFAULT now(),updated_at timestamp with time zone DEFAULT now(),updated_by uuid,chave_movimento text,saldo numeric);
CREATE TABLE public.fiscal_escola_bindings(id uuid DEFAULT gen_random_uuid(),escola_id uuid,empresa_id uuid,is_primary boolean DEFAULT false,effective_from date,effective_to date,metadata jsonb DEFAULT '{}'::jsonb,created_at timestamp with time zone DEFAULT now(),updated_at timestamp with time zone DEFAULT now(),fiscal_enabled boolean DEFAULT false,fiscal_enabled_at timestamp with time zone,fiscal_enabled_by uuid,updated_by uuid);
CREATE TABLE public.matriculas(id uuid DEFAULT gen_random_uuid(),escola_id uuid,aluno_id uuid,turma_id uuid,ativo boolean DEFAULT false,created_at timestamp with time zone DEFAULT now(),secao_id uuid,session_id uuid,status text DEFAULT 'pendente'::text,numero_matricula text,data_matricula date,ano_letivo integer,numero_chamada integer,updated_at timestamp with time zone DEFAULT now(),data_inicio_financeiro date,import_id uuid,motivo_fecho text,data_fecho timestamp with time zone,status_fecho_origem text DEFAULT 'manual'::text,origem_transicao_matricula_id uuid,percentagem_desconto numeric DEFAULT 0,motivo_desconto text,percentagem_presencas numeric DEFAULT 0,updated_by uuid,bolsa_integral boolean DEFAULT false,bolsa_integral_motivo text,bolsa_integral_inicio date,bolsa_parcial_periodos jsonb DEFAULT '[]'::jsonb,bolsa_parcial_percentagem numeric DEFAULT 0);
CREATE TABLE public.mensalidades(id uuid DEFAULT uuid_generate_v4(),created_at timestamp with time zone DEFAULT timezone('utc'::text, now()),aluno_id uuid,valor numeric,data_vencimento date,status text,escola_id uuid,turma_id uuid,ano_letivo text,mes_referencia smallint,ano_referencia integer,valor_previsto numeric,valor_pago_total numeric DEFAULT 0,data_pagamento_efetiva date,observacoes text,updated_at timestamp with time zone DEFAULT now(),matricula_id uuid,metodo_pagamento text,observacao text,updated_by uuid,valor_original numeric,desconto_aplicado numeric DEFAULT 0,tabela_id uuid,status_fiscal text,fiscal_documento_id uuid,fiscal_error text,bolsa_isencao_integral boolean DEFAULT false);
CREATE TABLE public.outbox_events(id uuid DEFAULT gen_random_uuid(),escola_id uuid,event_type text,dedupe_key text,idempotency_key text,payload jsonb DEFAULT '{}'::jsonb,attempts integer DEFAULT 0,max_attempts integer,next_attempt_at timestamp with time zone DEFAULT now(),locked_at timestamp with time zone,locked_by text,created_at timestamp with time zone DEFAULT now(),processed_at timestamp with time zone,last_error text,tenant_scope text,status public.outbox_status DEFAULT 'pending'::outbox_status);
CREATE TABLE public.pagamentos(id uuid DEFAULT uuid_generate_v4(),created_at timestamp with time zone DEFAULT timezone('utc'::text, now()),mensalidade_id uuid,valor_pago numeric,data_pagamento date,conciliado boolean DEFAULT false,transacao_id_externo text,metodo_pagamento text,telemovel_origem text,status text DEFAULT 'settled'::text,metodo text DEFAULT 'cash'::text,referencia text,escola_id uuid,aluno_id uuid,reference text,evidence_url text,gateway_ref text,updated_at timestamp with time zone DEFAULT now(),settled_at timestamp with time zone,settled_by uuid,created_by uuid,day_key date DEFAULT ((now() AT TIME ZONE 'Africa/Luanda'::text))::date,meta jsonb DEFAULT '{}'::jsonb,status_fiscal text,fiscal_documento_id uuid,fiscal_error text,idempotency_key text,pagamento_intent_id uuid,updated_by uuid);
CREATE TABLE public.turmas(id uuid DEFAULT gen_random_uuid(),escola_id uuid,nome text,ano_letivo integer,turno text,sala text,session_id uuid,classe_id uuid,capacidade_maxima integer,curso_id uuid,coordenador_pedagogico_id uuid,diretor_turma_id uuid,created_at timestamp with time zone DEFAULT now(),turma_codigo text,status_validacao text DEFAULT 'ativo'::text,turma_code text,classe_num integer,letra text,import_id uuid,updated_at timestamp with time zone DEFAULT now(),ano_letivo_id uuid,status_fecho text DEFAULT 'ABERTO'::text,is_classe_exame boolean DEFAULT false,nivel_ensino text,ano_numero integer,modulo_numero integer,updated_by uuid,regime_docencia text DEFAULT 'pluridocencia'::text,professor_titular_id uuid,tempo_lectivo_minutos integer,opcoes_curriculares_turma jsonb DEFAULT '{}'::jsonb);
ALTER TABLE public.mensalidades ADD PRIMARY KEY(id); ALTER TABLE public.pagamentos ADD PRIMARY KEY(id);
CREATE UNIQUE INDEX uq_documentos_recibo_por_mensalidade ON public.documentos_emitidos(mensalidade_id) WHERE tipo='recibo' AND mensalidade_id IS NOT NULL AND revoked_at IS NULL;
CREATE UNIQUE INDEX ux_documentos_emitidos_escola_idempotency ON public.documentos_emitidos(escola_id,idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX ux_pagamentos_escola_idempotency ON public.pagamentos(escola_id,idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX ux_outbox ON public.outbox_events(escola_id,dedupe_key);
CREATE FUNCTION public.chave_do_pagamento() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.idempotency_key:=coalesce(NEW.idempotency_key,NEW.meta->>'idempotency_key'); RETURN NEW; END $$;
CREATE TRIGGER trg_pagamentos_defaults BEFORE INSERT ON public.pagamentos FOR EACH ROW EXECUTE FUNCTION public.chave_do_pagamento();
SET check_function_bodies=off;
CREATE OR REPLACE FUNCTION public._emitir_recibo_operacional_internal(p_mensalidade_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user_id uuid;
  v_m record;
  v_aluno record;
  v_turma record;
  v_doc record;
  v_hash_validacao text;
  v_batch_payment uuid;
  v_scope_school uuid;
  v_scope_student uuid;
  v_evidence jsonb;
  v_numero_sequencial bigint;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'UNAUTHENTICATED');
  END IF;

  -- Selecionar dados da mensalidade
  SELECT * INTO v_m FROM public.mensalidades WHERE id = p_mensalidade_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Mensalidade não encontrada');
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.matricula_reclassificacoes mr
    WHERE mr.escola_id = v_m.escola_id
      AND mr.aluno_id = v_m.aluno_id
      AND mr.status = 'aguardando_destino'
  ) THEN
    RETURN jsonb_build_object(
      'ok', false,
      'erro', 'MATRICULA_AGUARDANDO_RECLASSIFICACAO',
      'mensagem', 'Aluno aguarda definição de destino académico'
    );
  END IF;

  -- Verificar permissão
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.user_id = v_user_id
      AND (p.escola_id = v_m.escola_id OR p.current_escola_id = v_m.escola_id)
  ) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'FORBIDDEN');
  END IF;

  -- Verificar status de pagamento
  IF v_m.status <> 'pago' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Mensalidade não está paga');
  END IF;

  v_batch_payment := internal.operational_batch_payment_for_month(v_m.id,v_m.escola_id,v_m.aluno_id);
  IF v_batch_payment IS NOT NULL THEN
    RETURN internal.issue_operational_batch_receipt(v_batch_payment,v_user_id);
  END IF;

  -- Ordinary monthly receipts serialize on the debt row. Batch issuance
  -- already holds the payment evidence locks; never acquire these in reverse order.
  v_scope_school:=v_m.escola_id;
  v_scope_student:=v_m.aluno_id;
  SELECT * INTO v_m FROM public.mensalidades WHERE id=p_mensalidade_id
    AND escola_id=v_scope_school AND aluno_id=v_scope_student FOR UPDATE;
  IF NOT FOUND OR v_m.status IS DISTINCT FROM 'pago' THEN
    RETURN jsonb_build_object('ok',false,'erro','Mensalidade não está paga');
  END IF;
  IF internal.operational_batch_payment_for_month(v_m.id,v_m.escola_id,v_m.aluno_id) IS NOT NULL THEN
    RETURN jsonb_build_object('ok',false,'erro','RECEIPT_PAYMENT_CHANGED');
  END IF;

  v_evidence:=internal.operational_month_receipt_evidence_v1(v_m.id,v_m.escola_id,v_m.aluno_id);
  IF v_evidence->>'invalid'='true' OR jsonb_array_length(v_evidence->'ids')=0
     OR v_evidence->>'latest' IS NULL
     OR (v_evidence->>'total')::numeric IS DISTINCT FROM v_m.valor_pago_total OR v_m.valor_pago_total<=0 THEN
    RETURN jsonb_build_object('ok',false,'erro','RECEIPT_PAYMENT_EVIDENCE_MISMATCH');
  END IF;

  -- An immutable old receipt cannot certify a new settlement.
  SELECT id, public_id, created_at, dados_snapshot INTO v_doc
  FROM public.documentos_emitidos
  WHERE tipo='recibo' AND mensalidade_id=p_mensalidade_id
    AND escola_id=v_m.escola_id AND aluno_id=v_m.aluno_id AND revoked_at IS NULL LIMIT 1;

  IF FOUND THEN
    IF NOT internal.operational_receipt_items_complete_v1(v_doc.dados_snapshot) THEN
      RETURN jsonb_build_object('ok',false,'erro','RECIBO_HISTORICO_REQUER_REVISAO');
    END IF;
    IF (v_doc.dados_snapshot->>'valor_pago')::numeric IS DISTINCT FROM v_m.valor_pago_total
       OR v_doc.created_at < (v_evidence->>'latest')::timestamptz
       OR (v_doc.dados_snapshot ? 'pagamentos_ids' AND v_doc.dados_snapshot->'pagamentos_ids' IS DISTINCT FROM v_evidence->'ids') THEN
      RETURN jsonb_build_object('ok',false,'erro','RECIBO_HISTORICO_REQUER_REVISAO');
    END IF;
    RETURN jsonb_build_object('ok', true, 'doc_id', v_doc.id, 'public_id', v_doc.public_id, 'emitido_em', v_doc.created_at);
  END IF;

  -- Buscar dados do Aluno
  SELECT nome, bi_numero INTO v_aluno FROM public.alunos WHERE id = v_m.aluno_id AND escola_id=v_m.escola_id;

  -- Buscar turma pela matrícula da mensalidade, nunca por histórico de outro ano
  SELECT t.nome as turma_nome, t.turno, cl.nome as classe_nome, c.nome as curso_nome
  INTO v_turma
  FROM public.matriculas mt
  JOIN public.turmas t
    ON t.id = mt.turma_id AND t.escola_id = v_m.escola_id
  LEFT JOIN public.classes cl
    ON cl.id = t.classe_id AND cl.escola_id = v_m.escola_id
  LEFT JOIN public.cursos c
    ON c.id = t.curso_id AND c.escola_id = v_m.escola_id
  WHERE mt.id = v_m.matricula_id
    AND mt.aluno_id = v_m.aluno_id
    AND mt.escola_id = v_m.escola_id
    AND mt.ano_letivo::text = v_m.ano_letivo::text
    AND t.ano_letivo::text = mt.ano_letivo::text
    AND (v_m.turma_id IS NULL OR v_m.turma_id = mt.turma_id)
  LIMIT 1;

  v_hash_validacao := encode(sha256(random()::text::bytea), 'hex');

  SELECT public.next_documento_numero(v_m.escola_id) INTO v_numero_sequencial;

  -- Inserir Documento Emitido com Snapshot enriquecido
  INSERT INTO public.documentos_emitidos (
    escola_id, aluno_id, mensalidade_id, numero_sequencial, tipo, dados_snapshot, created_by, hash_validacao
  ) VALUES (
    v_m.escola_id, v_m.aluno_id, v_m.id, v_numero_sequencial, 'recibo',
    jsonb_build_object(
      'numero_sequencial', v_numero_sequencial,
      'mensalidade_id', v_m.id,
      'aluno_id', v_m.aluno_id,
      'escola_nome', (SELECT e.nome FROM public.escolas e WHERE e.id=v_m.escola_id),
      'aluno_nome', v_aluno.nome,
      'aluno_bi', v_aluno.bi_numero,
      'turma_nome', v_turma.turma_nome,
      'turma_turno', v_turma.turno,
      'classe_nome', v_turma.classe_nome,
      'curso_nome', v_turma.curso_nome,
      'referencia', to_char(make_date(v_m.ano_referencia, v_m.mes_referencia, 1), 'TMMon/YYYY'),
      'tipo_comprovativo', 'pagamento',
      'itens_pagamento', jsonb_build_array(jsonb_build_object(
        'descricao', 'Propina - ' || to_char(make_date(v_m.ano_referencia,v_m.mes_referencia,1),'MM/YYYY'),
        'valor', v_m.valor_pago_total)),
      'pagamentos_ids', v_evidence->'ids',
      'valor_pago', v_m.valor_pago_total,
      'data_pagamento', v_m.data_pagamento_efetiva,
      'metodo', v_m.metodo_pagamento,
      'hash_validacao', v_hash_validacao
    ),
    v_user_id, v_hash_validacao
  )
  RETURNING id, public_id, created_at INTO v_doc;

  -- Disparar evento Outbox
  INSERT INTO public.outbox_events (
    escola_id,
    event_type,
    dedupe_key,
    idempotency_key,
    payload,
    tenant_scope
  )
  VALUES (
    v_m.escola_id,
    'pagamento.registado',
    'recibo:' || v_doc.id::text,
    'recibo:' || v_doc.id::text,
    jsonb_build_object(
      'doc_id', v_doc.id,
      'public_id', v_doc.public_id,
      'valor', v_m.valor_pago_total,
      'nome', v_aluno.nome,
      'mes', to_char(make_date(v_m.ano_referencia, v_m.mes_referencia, 1), 'TMMon/YYYY')
    ),
    'escola:' || v_m.escola_id::text
  )
  ON CONFLICT DO NOTHING;

  RETURN jsonb_build_object('ok', true, 'doc_id', v_doc.id, 'public_id', v_doc.public_id, 'emitido_em', v_doc.created_at);
END;
$function$;
CREATE OR REPLACE FUNCTION public.aluno_confirmar_rematricula(p_matricula_id uuid)
 RETURNS TABLE(candidatura_id uuid, next_ano integer, reused boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := public.safe_auth_uid();
  v_escola_id uuid := public.current_tenant_escola_id();
  v_mat record;
  v_aluno record;
  v_next_ano integer;
  v_candidatura_id uuid;
BEGIN
  IF v_uid IS NULL OR v_escola_id IS NULL THEN
    RAISE EXCEPTION 'AUTH: não autenticado';
  END IF;

  SELECT
    m.id,
    m.escola_id,
    m.aluno_id,
    m.ano_letivo,
    t.curso_id
  INTO v_mat
  FROM public.matriculas m
  JOIN public.turmas t
    ON t.id = m.turma_id
   AND t.escola_id = m.escola_id
  WHERE m.id = p_matricula_id
    AND m.escola_id = v_escola_id
    AND m.status IN ('ativo', 'ativa', 'active')
  FOR UPDATE OF m;

  IF v_mat.id IS NULL THEN
    RAISE EXCEPTION 'DATA: matrícula atual não encontrada';
  END IF;

  SELECT
    a.nome,
    a.bi_numero,
    a.telefone,
    a.responsavel_nome,
    a.responsavel_contato
  INTO v_aluno
  FROM public.alunos a
  WHERE a.id = v_mat.aluno_id
    AND a.escola_id = v_escola_id
    AND (a.profile_id = v_uid OR a.usuario_auth_id = v_uid);

  IF v_aluno.nome IS NULL THEN
    RAISE EXCEPTION 'AUTH: aluno não autorizado';
  END IF;

  SELECT rj.ano_letivo
  INTO v_next_ano
  FROM public.rematricula_janelas rj
  JOIN public.anos_letivos al
    ON al.escola_id = rj.escola_id
   AND al.ano = rj.ano_letivo
  WHERE rj.escola_id = v_escola_id
    AND rj.ativa = true
    AND rj.ano_letivo > v_mat.ano_letivo
    AND now() >= rj.data_inicio
    AND now() <= rj.data_fim
  ORDER BY rj.ano_letivo ASC, rj.data_inicio DESC
  LIMIT 1;

  IF v_next_ano IS NULL THEN
    RAISE EXCEPTION 'DATA: período de rematrícula não está aberto';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended(v_escola_id::text || ':' || v_mat.aluno_id::text || ':' || v_next_ano::text, 0)
  );

  IF EXISTS (
    SELECT 1
    FROM public.mensalidades men
    WHERE men.escola_id = v_escola_id
      AND men.aluno_id = v_mat.aluno_id
      AND men.status IN ('pendente', 'atrasado')
  ) THEN
    RAISE EXCEPTION 'FINANCEIRO: possui pendências financeiras';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.matriculas m
    WHERE m.escola_id = v_escola_id
      AND m.aluno_id = v_mat.aluno_id
      AND m.ano_letivo = v_next_ano
  ) THEN
    RAISE EXCEPTION 'CONFLICT: rematrícula já efetivada';
  END IF;

  SELECT c.id
  INTO v_candidatura_id
  FROM public.candidaturas c
  WHERE c.escola_id = v_escola_id
    AND c.aluno_id = v_mat.aluno_id
    AND c.ano_letivo = v_next_ano
    AND c.source = 'PORTAL_ALUNO_REMATRICULA'
    AND c.status <> 'rejeitada'
  ORDER BY c.created_at DESC
  LIMIT 1;

  IF v_candidatura_id IS NOT NULL THEN
    candidatura_id := v_candidatura_id;
    next_ano := v_next_ano;
    reused := true;
    RETURN NEXT;
    RETURN;
  END IF;

  INSERT INTO public.candidaturas (
    escola_id,
    aluno_id,
    curso_id,
    ano_letivo,
    status,
    nome_candidato,
    source,
    dados_candidato
  )
  VALUES (
    v_escola_id,
    v_mat.aluno_id,
    v_mat.curso_id,
    v_next_ano,
    'submetida',
    v_aluno.nome,
    'PORTAL_ALUNO_REMATRICULA',
    jsonb_build_object(
      'nome_completo', v_aluno.nome,
      'bi_numero', v_aluno.bi_numero,
      'telefone', v_aluno.telefone,
      'responsavel_nome', v_aluno.responsavel_nome,
      'responsavel_contato', v_aluno.responsavel_contato,
      'tipo', 'rematricula',
      'matricula_origem_id', v_mat.id
    )
  )
  RETURNING id INTO v_candidatura_id;

  INSERT INTO public.candidaturas_status_log (
    escola_id,
    candidatura_id,
    from_status,
    to_status,
    actor_user_id,
    motivo,
    metadata
  )
  VALUES (
    v_escola_id,
    v_candidatura_id,
    NULL,
    'submetida',
    v_uid,
    'Rematrícula solicitada pelo portal do aluno',
    jsonb_build_object('aluno_id', v_mat.aluno_id, 'next_ano', v_next_ano)
  );

  INSERT INTO public.audit_logs (
    escola_id,
    user_id,
    action,
    entity,
    entity_id,
    portal,
    details
  )
  VALUES (
    v_escola_id,
    v_uid,
    'REMATRICULA_SOLICITADA_PORTAL',
    'candidaturas',
    v_candidatura_id::text,
    'aluno',
    jsonb_build_object('aluno_id', v_mat.aluno_id, 'next_ano', v_next_ano)
  );

  candidatura_id := v_candidatura_id;
  next_ano := v_next_ano;
  reused := false;
  RETURN NEXT;
END;
$function$;
CREATE OR REPLACE FUNCTION public.conciliar_transacoes_auto_match(p_escola_id uuid, p_import_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_actor_id uuid := auth.uid();
  v_transacao record;
  v_matched_count int := 0;
  v_total_processed int := 0;
  v_aluno_match_details jsonb;
  v_match_confianca int;
  v_mensalidades_pendentes jsonb;
  v_aluno_by_ref record;
BEGIN
  IF v_actor_id IS NULL OR public.user_has_role_in_school(
    p_escola_id,
    ARRAY['secretaria', 'financeiro', 'secretaria_financeiro', 'admin_financeiro', 'admin', 'admin_escola', 'staff_admin']
  ) IS NOT TRUE THEN
    RAISE EXCEPTION 'AUTH: sem permissão financeira nesta escola' USING ERRCODE = '42501';
  END IF;

  -- Iterar sobre todas as transações importadas pendentes
  FOR v_transacao IN
    SELECT *
    FROM public.financeiro_transacoes_importadas
    WHERE escola_id = p_escola_id
      AND status = 'pendente'
      AND (p_import_id IS NULL OR import_id = p_import_id)
  LOOP
    v_total_processed := v_total_processed + 1;
    v_aluno_match_details := NULL;
    v_match_confianca := 0;
    v_mensalidades_pendentes := '[]'::jsonb;

    -- Tentar encontrar aluno por referencia (BI ou Telefone)
    IF v_transacao.referencia IS NOT NULL AND v_transacao.referencia <> '' THEN
      SELECT
        a.id,
        a.nome,
        a.bi_numero,
        a.telefone_responsavel,
        t.nome AS turma_nome
      INTO v_aluno_by_ref
      FROM public.alunos a
      LEFT JOIN public.matriculas m ON a.id = m.aluno_id AND m.escola_id = p_escola_id AND m.status IN ('ativa', 'ativo')
      LEFT JOIN public.turmas t ON m.turma_id = t.id
      WHERE a.escola_id = p_escola_id
        AND (a.bi_numero = v_transacao.referencia OR a.telefone_responsavel = v_transacao.referencia)
      LIMIT 1;

      IF v_aluno_by_ref.id IS NOT NULL THEN
        v_match_confianca := 90; -- Alta confiança

        -- Buscar mensalidades pendentes para este aluno
        SELECT jsonb_agg(jsonb_build_object(
          'id', id,
          'mes', mes_referencia,
          'ano', ano_referencia,
          'valor', valor
        ) ORDER BY data_vencimento) INTO v_mensalidades_pendentes
        FROM public.mensalidades
        WHERE aluno_id = v_aluno_by_ref.id
          AND escola_id = p_escola_id
          AND status = 'pendente';

        v_aluno_match_details := jsonb_build_object(
          'alunoId', v_aluno_by_ref.id,
          'alunoNome', v_aluno_by_ref.nome,
          'turma', v_aluno_by_ref.turma_nome,
          'mensalidadesPendentes', v_mensalidades_pendentes
        );

        -- Se houver match de valor exato com mensalidade pendente, aumenta confiança
        IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_mensalidades_pendentes) AS mensalidade WHERE (mensalidade->>'valor')::numeric = v_transacao.valor) THEN
          v_match_confianca := 95;
        END IF;

        v_matched_count := v_matched_count + 1;
      END IF;
    END IF;

    -- Atualizar transação importada com os detalhes do match
    UPDATE public.financeiro_transacoes_importadas
    SET
      aluno_match_details = v_aluno_match_details,
      match_confianca = v_match_confianca,
      updated_at = NOW()
    WHERE id = v_transacao.id;

  END LOOP;

  -- Auditoria da operação de auto-match
  INSERT INTO public.audit_logs (escola_id, actor_id, action, entity, entity_id, portal, details)
  VALUES (
    p_escola_id,
    v_actor_id,
    'CONCILIACAO_AUTO_MATCH',
    'financeiro_transacoes_importadas',
    p_import_id::text, -- Associado ao lote de importação
    'financeiro',
    jsonb_build_object(
      'total_processado', v_total_processed,
      'total_matched', v_matched_count,
      'import_id', p_import_id
    )
  );

  RETURN jsonb_build_object('ok', TRUE, 'matched_count', v_matched_count, 'total_processed', v_total_processed);
END;
$function$;
CREATE OR REPLACE FUNCTION public.emitir_recibo(p_mensalidade_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_escola_id uuid;
  v_aluno_id uuid;
  v_result jsonb;
  v_doc public.documentos_emitidos%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RETURN jsonb_build_object('ok',false,'erro','UNAUTHENTICATED'); END IF;
  SELECT m.escola_id,m.aluno_id
  INTO v_escola_id,v_aluno_id
  FROM public.mensalidades m
  WHERE m.id = p_mensalidade_id;

  IF v_escola_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Mensalidade não encontrada');
  END IF;

  IF NOT public.user_has_role_in_school(
    v_escola_id,
    ARRAY[
      'secretaria',
      'financeiro',
      'secretaria_financeiro',
      'admin_financeiro',
      'admin',
      'admin_escola',
      'staff_admin'
    ]::text[]
  ) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'FORBIDDEN');
  END IF;

  v_result:=public._emitir_recibo_operacional_internal(p_mensalidade_id);
  IF v_result->'ok' IS DISTINCT FROM 'true'::jsonb THEN RETURN v_result; END IF;
  -- Only a persisted, active, reconciled receipt for this school/student and
  -- its own financial event can be advertised as successfully issued.
  SELECT * INTO v_doc FROM public.documentos_emitidos d
   WHERE d.id=(v_result->>'doc_id')::uuid AND d.escola_id=v_escola_id AND d.aluno_id=v_aluno_id
     AND d.tipo='recibo' AND d.revoked_at IS NULL;
  IF NOT FOUND OR NOT internal.operational_receipt_items_complete_v1(v_doc.dados_snapshot) THEN
    RETURN jsonb_build_object('ok',false,'erro','RECIBO_HISTORICO_REQUER_REVISAO');
  END IF;
  IF NOT coalesce(v_doc.mensalidade_id=p_mensalidade_id
      OR EXISTS(SELECT 1 FROM jsonb_array_elements(v_doc.dados_snapshot->'itens_pagamento') it
         WHERE it->>'tipo'='mensalidade' AND it->>'id'=p_mensalidade_id::text),false) THEN
    RETURN jsonb_build_object('ok',false,'erro','RECEIPT_EVENT_SCOPE_MISMATCH');
  END IF;
  RETURN v_result || jsonb_build_object('snapshot_complete',true);
END;
$function$;
CREATE OR REPLACE FUNCTION public.emitir_recibo_system(p_mensalidade_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_m record;
  v_aluno record;
  v_turma record;
  v_doc record;
  v_hash_validacao text;
  v_numero_sequencial int;
  v_batch_payment uuid;
  v_scope_school uuid;
  v_scope_student uuid;
  v_evidence jsonb;
BEGIN
  -- 1. Selecionar dados da mensalidade
  SELECT * INTO v_m FROM public.mensalidades WHERE id = p_mensalidade_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Mensalidade não encontrada');
  END IF;

  -- 2. Verificar status de pagamento
  IF v_m.status <> 'pago' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Mensalidade não está paga');
  END IF;

  v_batch_payment := internal.operational_batch_payment_for_month(v_m.id,v_m.escola_id,v_m.aluno_id);
  IF v_batch_payment IS NOT NULL THEN
    RETURN internal.issue_operational_batch_receipt(v_batch_payment,NULL);
  END IF;

  -- Ordinary monthly receipts serialize on the debt row. Batch issuance
  -- already holds the payment evidence locks; never acquire these in reverse order.
  v_scope_school:=v_m.escola_id;
  v_scope_student:=v_m.aluno_id;
  SELECT * INTO v_m FROM public.mensalidades WHERE id=p_mensalidade_id
    AND escola_id=v_scope_school AND aluno_id=v_scope_student FOR UPDATE;
  IF NOT FOUND OR v_m.status IS DISTINCT FROM 'pago' THEN
    RETURN jsonb_build_object('ok',false,'erro','Mensalidade não está paga');
  END IF;
  IF internal.operational_batch_payment_for_month(v_m.id,v_m.escola_id,v_m.aluno_id) IS NOT NULL THEN
    RETURN jsonb_build_object('ok',false,'erro','RECEIPT_PAYMENT_CHANGED');
  END IF;

  v_evidence:=internal.operational_month_receipt_evidence_v1(v_m.id,v_m.escola_id,v_m.aluno_id);
  IF v_evidence->>'invalid'='true' OR jsonb_array_length(v_evidence->'ids')=0
     OR v_evidence->>'latest' IS NULL
     OR (v_evidence->>'total')::numeric IS DISTINCT FROM v_m.valor_pago_total OR v_m.valor_pago_total<=0 THEN
    RETURN jsonb_build_object('ok',false,'erro','RECEIPT_PAYMENT_EVIDENCE_MISMATCH');
  END IF;

  -- An immutable old receipt cannot certify a new settlement.
  SELECT id, public_id, created_at, dados_snapshot INTO v_doc
  FROM public.documentos_emitidos
  WHERE tipo='recibo' AND mensalidade_id=p_mensalidade_id
    AND escola_id=v_m.escola_id AND aluno_id=v_m.aluno_id AND revoked_at IS NULL LIMIT 1;

  IF FOUND THEN
    IF NOT internal.operational_receipt_items_complete_v1(v_doc.dados_snapshot) THEN
      RETURN jsonb_build_object('ok',false,'erro','RECIBO_HISTORICO_REQUER_REVISAO');
    END IF;
    IF (v_doc.dados_snapshot->>'valor_pago')::numeric IS DISTINCT FROM v_m.valor_pago_total
       OR v_doc.created_at < (v_evidence->>'latest')::timestamptz
       OR (v_doc.dados_snapshot ? 'pagamentos_ids' AND v_doc.dados_snapshot->'pagamentos_ids' IS DISTINCT FROM v_evidence->'ids') THEN
      RETURN jsonb_build_object('ok',false,'erro','RECIBO_HISTORICO_REQUER_REVISAO');
    END IF;
    RETURN jsonb_build_object('ok', true, 'doc_id', v_doc.id, 'public_id', v_doc.public_id, 'emitido_em', v_doc.created_at);
  END IF;

  -- 4. Buscar dados do Aluno
  SELECT nome, bi_numero INTO v_aluno FROM public.alunos WHERE id = v_m.aluno_id AND escola_id=v_m.escola_id;

  -- 5. Buscar turma pela matrícula da mensalidade (snapshot de emissão)
  SELECT t.nome as turma_nome, t.turno, cl.nome as classe_nome, c.nome as curso_nome
  INTO v_turma
  FROM public.matriculas mt
  JOIN public.turmas t
    ON t.id = mt.turma_id AND t.escola_id = v_m.escola_id
  LEFT JOIN public.classes cl
    ON cl.id = t.classe_id AND cl.escola_id = v_m.escola_id
  LEFT JOIN public.cursos c
    ON c.id = t.curso_id AND c.escola_id = v_m.escola_id
  WHERE mt.id = v_m.matricula_id
    AND mt.aluno_id = v_m.aluno_id
    AND mt.escola_id = v_m.escola_id
    AND mt.ano_letivo::text = v_m.ano_letivo::text
    AND t.ano_letivo::text = mt.ano_letivo::text
    AND (v_m.turma_id IS NULL OR v_m.turma_id = mt.turma_id)
  LIMIT 1;

  v_hash_validacao := encode(sha256(random()::text::bytea), 'hex');
  
  -- Gerar número sequencial oficial
  SELECT public.next_documento_numero(v_m.escola_id) INTO v_numero_sequencial;

  -- 6. Inserir Documento Emitido com Snapshot enriquecido
  INSERT INTO public.documentos_emitidos (
    escola_id, aluno_id, mensalidade_id, numero_sequencial, tipo, dados_snapshot, created_by, hash_validacao
  ) VALUES (
    v_m.escola_id, v_m.aluno_id, v_m.id, v_numero_sequencial, 'recibo',
    jsonb_build_object(
      'origem', 'sistema_automatico',
      'numero_sequencial', v_numero_sequencial,
      'mensalidade_id', v_m.id,
      'aluno_id', v_m.aluno_id,
      'escola_nome', (SELECT e.nome FROM public.escolas e WHERE e.id=v_m.escola_id),
      'aluno_nome', v_aluno.nome,
      'aluno_bi', v_aluno.bi_numero,
      'turma_nome', v_turma.turma_nome,
      'turma_turno', v_turma.turno,
      'classe_nome', v_turma.classe_nome,
      'curso_nome', v_turma.curso_nome,
      'referencia', to_char(make_date(v_m.ano_referencia, v_m.mes_referencia, 1), 'TMMon/YYYY'),
      'tipo_comprovativo', 'pagamento',
      'itens_pagamento', jsonb_build_array(jsonb_build_object(
        'descricao', 'Propina - ' || to_char(make_date(v_m.ano_referencia,v_m.mes_referencia,1),'MM/YYYY'),
        'valor', v_m.valor_pago_total)),
      'pagamentos_ids', v_evidence->'ids',
      'valor_pago', v_m.valor_pago_total,
      'data_pagamento', v_m.data_pagamento_efetiva,
      'metodo', v_m.metodo_pagamento,
      'hash_validacao', v_hash_validacao
    ),
    NULL, v_hash_validacao
  )
  RETURNING id, public_id, created_at INTO v_doc;

  -- 7. Disparar evento Outbox para notificação (opcional, se desejar notificar o aluno)
  INSERT INTO public.outbox_events (
    escola_id,
    event_type,
    dedupe_key,
    idempotency_key,
    payload,
    tenant_scope
  )
  VALUES (
    v_m.escola_id,
    'notificacao.recibo_gerado',
    'notificacao_recibo:' || v_doc.id::text,
    'notificacao_recibo:' || v_doc.id::text,
    jsonb_build_object(
      'doc_id', v_doc.id,
      'public_id', v_doc.public_id,
      'valor', v_m.valor_pago_total,
      'nome', v_aluno.nome,
      'mes', to_char(make_date(v_m.ano_referencia, v_m.mes_referencia, 1), 'TMMon/YYYY')
    ),
    'escola:' || v_m.escola_id::text
  )
  ON CONFLICT DO NOTHING;

  RETURN jsonb_build_object('ok', true, 'doc_id', v_doc.id, 'public_id', v_doc.public_id, 'emitido_em', v_doc.created_at);
END;
$function$;
CREATE OR REPLACE FUNCTION public.financeiro_aplicar_pagamento_existente(p_pagamento_id uuid, p_actor_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions'
AS $function$
DECLARE
  v_pagamento public.pagamentos%ROWTYPE;
  v_mensalidade public.mensalidades%ROWTYPE;
  v_existing public.financeiro_pagamento_alocacoes%ROWTYPE;
  v_source public.fiscal_documentos%ROWTYPE;
  v_actor uuid;
  v_expected numeric(18,2);
  v_current numeric(18,2);
  v_outstanding numeric(18,2);
  v_payment numeric(18,2);
  v_new_paid numeric(18,2);
  v_new_status text;
  v_alloc_id uuid;
  v_active_gross numeric(18,2) := 0;
  v_active_net numeric(18,2) := 0;
  v_active_tax numeric(18,2) := 0;
  v_remaining_gross numeric(18,2);
  v_remaining_net numeric(18,2);
  v_remaining_tax numeric(18,2);
  v_alloc_net numeric(18,2);
  v_alloc_tax numeric(18,2);
  v_ratio numeric(18,8);
  v_method_legacy text;
  v_lancamento_id uuid;
  v_source_mismatch boolean := false;
BEGIN
  SELECT *
    INTO v_pagamento
  FROM public.pagamentos
  WHERE id = p_pagamento_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DATA: pagamento não encontrado';
  END IF;

  IF v_pagamento.status NOT IN ('settled','concluido','pago') THEN
    RAISE EXCEPTION 'STATE: pagamento precisa estar liquidado antes da aplicação';
  END IF;

  IF v_pagamento.mensalidade_id IS NULL THEN
    RETURN jsonb_build_object(
      'ok', true,
      'idempotent', true,
      'pagamento_id', v_pagamento.id,
      'mensalidade_id', null,
      'requires_rc', false,
      'reason', 'pagamento_sem_mensalidade'
    );
  END IF;

  SELECT *
    INTO v_existing
  FROM public.financeiro_pagamento_alocacoes
  WHERE pagamento_id = v_pagamento.id
    AND mensalidade_id = v_pagamento.mensalidade_id
    AND natureza = 'aplicacao'
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'ok', true,
      'idempotent', true,
      'pagamento_id', v_pagamento.id,
      'mensalidade_id', v_existing.mensalidade_id,
      'alocacao_id', v_existing.id,
      'fiscal_documento_origem_id', v_existing.fiscal_documento_origem_id,
      'requires_rc', v_existing.fiscal_documento_origem_id IS NOT NULL,
      'valor_bruto_aoa', v_existing.valor_bruto_aoa,
      'valor_liquido_aoa', v_existing.valor_liquido_aoa,
      'valor_imposto_aoa', v_existing.valor_imposto_aoa
    );
  END IF;

  SELECT *
    INTO v_mensalidade
  FROM public.mensalidades
  WHERE id = v_pagamento.mensalidade_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DATA: mensalidade associada não encontrada';
  END IF;

  IF v_mensalidade.escola_id IS DISTINCT FROM v_pagamento.escola_id
     OR v_mensalidade.aluno_id IS DISTINCT FROM v_pagamento.aluno_id THEN
    RAISE EXCEPTION 'AUTH: pagamento e mensalidade pertencem a contextos diferentes';
  END IF;

  v_actor := COALESCE(p_actor_id, v_pagamento.settled_by, v_pagamento.created_by);
  v_expected := round(COALESCE(v_mensalidade.valor_previsto, v_mensalidade.valor, 0)::numeric, 2);
  v_current := round(COALESCE(v_mensalidade.valor_pago_total, 0)::numeric, 2);
  v_outstanding := GREATEST(round(v_expected - v_current, 2), 0);
  v_payment := round(COALESCE(v_pagamento.valor_pago, 0)::numeric, 2);

  IF v_payment <= 0 THEN
    RAISE EXCEPTION 'DATA: valor do pagamento inválido';
  END IF;

  IF v_outstanding <= 0 THEN
    RAISE EXCEPTION 'STATE: mensalidade já não possui saldo por liquidar';
  END IF;

  IF v_payment > v_outstanding + 0.01 THEN
    RAISE EXCEPTION
      'DATA: valor do pagamento (%) excede saldo pendente da mensalidade (%)',
      v_payment, v_outstanding;
  END IF;

  IF v_mensalidade.fiscal_documento_id IS NOT NULL THEN
    SELECT *
      INTO v_source
    FROM public.fiscal_documentos
    WHERE id = v_mensalidade.fiscal_documento_id
      AND empresa_id IS NOT NULL
      AND tipo_documento IN ('FT','ND')
      AND status = 'emitido'
    FOR UPDATE;

    IF FOUND THEN
      SELECT
        COALESCE(round(sum(CASE WHEN natureza='aplicacao' THEN valor_bruto_aoa ELSE -valor_bruto_aoa END),2),0),
        COALESCE(round(sum(CASE WHEN natureza='aplicacao' THEN valor_liquido_aoa ELSE -valor_liquido_aoa END),2),0),
        COALESCE(round(sum(CASE WHEN natureza='aplicacao' THEN valor_imposto_aoa ELSE -valor_imposto_aoa END),2),0)
      INTO v_active_gross, v_active_net, v_active_tax
      FROM public.financeiro_pagamento_alocacoes
      WHERE fiscal_documento_origem_id = v_source.id;

      v_remaining_gross := GREATEST(round(v_source.total_bruto_aoa::numeric - v_active_gross,2),0);
      v_remaining_net := GREATEST(round(v_source.total_liquido_aoa::numeric - v_active_net,2),0);
      v_remaining_tax := GREATEST(round(v_source.total_impostos_aoa::numeric - v_active_tax,2),0);

      IF v_remaining_gross <= 0 THEN
        RAISE EXCEPTION 'STATE: documento fiscal origem já se encontra integralmente regularizado';
      END IF;

      IF v_payment > v_remaining_gross + 0.01 THEN
        RAISE EXCEPTION
          'DATA: valor a regularizar (%) excede remanescente do documento fiscal origem (%)',
          v_payment, v_remaining_gross;
      END IF;

      v_source_mismatch := abs(v_expected - round(v_source.total_bruto_aoa::numeric,2)) > 0.01;

      IF abs(v_payment - v_remaining_gross) <= 0.01 THEN
        v_alloc_net := v_remaining_net;
        v_alloc_tax := v_remaining_tax;
      ELSE
        v_ratio := v_payment / NULLIF(v_remaining_gross,0);
        v_alloc_net := LEAST(v_remaining_net, round(v_remaining_net * v_ratio,2));
        v_alloc_tax := round(v_payment - v_alloc_net,2);

        IF v_alloc_tax > v_remaining_tax + 0.01 THEN
          v_alloc_tax := v_remaining_tax;
          v_alloc_net := round(v_payment - v_alloc_tax,2);
        END IF;
      END IF;

      IF v_alloc_net < 0 OR v_alloc_tax < 0
         OR abs(round(v_alloc_net + v_alloc_tax,2) - v_payment) > 0.01 THEN
        RAISE EXCEPTION 'STATE: decomposição fiscal da alocação é inconsistente';
      END IF;
    END IF;
  END IF;

  INSERT INTO public.financeiro_pagamento_alocacoes (
    escola_id,
    pagamento_id,
    mensalidade_id,
    fiscal_documento_origem_id,
    natureza,
    valor_bruto_aoa,
    valor_liquido_aoa,
    valor_imposto_aoa,
    idempotency_key,
    metadata,
    created_by
  )
  VALUES (
    v_pagamento.escola_id,
    v_pagamento.id,
    v_mensalidade.id,
    CASE WHEN v_source.id IS NULL THEN NULL ELSE v_source.id END,
    'aplicacao',
    v_payment,
    CASE WHEN v_source.id IS NULL THEN NULL ELSE v_alloc_net END,
    CASE WHEN v_source.id IS NULL THEN NULL ELSE v_alloc_tax END,
    format('pagamento:%s:mensalidade:%s:aplicacao:v1',v_pagamento.id,v_mensalidade.id),
    jsonb_build_object(
      'allocation_method',
      CASE WHEN v_source.id IS NULL THEN 'financial_only_v1' ELSE 'proportional_residual_v1' END,
      'source_document_type', CASE WHEN v_source.id IS NULL THEN NULL ELSE v_source.tipo_documento END,
      'source_document_no', CASE WHEN v_source.id IS NULL THEN NULL ELSE v_source.numero_formatado END,
      'source_total_mismatch_with_mensalidade', v_source_mismatch,
      'mensalidade_expected_before', v_expected,
      'mensalidade_paid_before', v_current
    ),
    v_actor
  )
  RETURNING id INTO v_alloc_id;

  v_new_paid := round(v_current + v_payment,2);
  v_new_status := CASE
    WHEN v_new_paid >= v_expected - 0.01 THEN 'pago'
    ELSE 'pago_parcial'
  END;

  v_method_legacy := CASE v_pagamento.metodo::text
    WHEN 'cash' THEN 'dinheiro'
    WHEN 'tpa' THEN 'tpa'
    WHEN 'transfer' THEN 'transferencia'
    WHEN 'mcx' THEN 'multicaixa'
    WHEN 'kwik' THEN 'multicaixa'
    ELSE COALESCE(v_pagamento.metodo_pagamento,'desconhecido')
  END;

  UPDATE public.mensalidades
  SET
    status = v_new_status,
    valor_pago_total = v_new_paid,
    data_pagamento_efetiva = CASE
      WHEN v_new_status = 'pago'
        THEN COALESCE(data_pagamento_efetiva, v_pagamento.settled_at::date, v_pagamento.data_pagamento, CURRENT_DATE)
      ELSE data_pagamento_efetiva
    END,
    metodo_pagamento = v_method_legacy,
    updated_at = now(),
    updated_by = v_actor
  WHERE id = v_mensalidade.id;

  SELECT id
    INTO v_lancamento_id
  FROM public.financeiro_lancamentos
  WHERE escola_id = v_mensalidade.escola_id
    AND aluno_id = v_mensalidade.aluno_id
    AND origem = 'mensalidade'
    AND tipo = 'debito'
    AND ano_referencia IS NOT DISTINCT FROM v_mensalidade.ano_referencia
    AND mes_referencia IS NOT DISTINCT FROM v_mensalidade.mes_referencia
    AND status IS DISTINCT FROM 'pago'
  ORDER BY (matricula_id IS DISTINCT FROM v_mensalidade.matricula_id), created_at
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    UPDATE public.financeiro_lancamentos
    SET
      status = CASE
        WHEN v_new_status = 'pago' THEN 'pago'::public.financeiro_status
        ELSE 'parcial'::public.financeiro_status
      END,
      data_pagamento = COALESCE(v_pagamento.settled_at, now()),
      metodo_pagamento = CASE v_pagamento.metodo::text
        WHEN 'cash' THEN 'numerario'::public.metodo_pagamento_enum
        WHEN 'tpa' THEN 'multicaixa'::public.metodo_pagamento_enum
        WHEN 'mcx' THEN 'multicaixa'::public.metodo_pagamento_enum
        WHEN 'kwik' THEN 'multicaixa'::public.metodo_pagamento_enum
        WHEN 'transfer' THEN 'transferencia'::public.metodo_pagamento_enum
        ELSE metodo_pagamento
      END,
      updated_at = now()
    WHERE id = v_lancamento_id;
  END IF;

  INSERT INTO public.audit_logs (
    escola_id, actor_id, action, entity, entity_id, portal, details, before, after
  )
  VALUES (
    v_pagamento.escola_id,
    v_actor,
    'PAGAMENTO_ALOCADO',
    'pagamentos',
    v_pagamento.id::text,
    'financeiro',
    jsonb_build_object(
      'alocacao_id',v_alloc_id,
      'mensalidade_id',v_mensalidade.id,
      'fiscal_documento_origem_id',CASE WHEN v_source.id IS NULL THEN NULL ELSE v_source.id END,
      'valor_bruto_aoa',v_payment,
      'valor_liquido_aoa',CASE WHEN v_source.id IS NULL THEN NULL ELSE v_alloc_net END,
      'valor_imposto_aoa',CASE WHEN v_source.id IS NULL THEN NULL ELSE v_alloc_tax END,
      'requires_rc',v_source.id IS NOT NULL
    ),
    jsonb_build_object(
      'mensalidade_status',v_mensalidade.status,
      'valor_pago_total',v_current
    ),
    jsonb_build_object(
      'mensalidade_status',v_new_status,
      'valor_pago_total',v_new_paid
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'idempotent', false,
    'pagamento_id',v_pagamento.id,
    'mensalidade_id',v_mensalidade.id,
    'alocacao_id',v_alloc_id,
    'fiscal_documento_origem_id',CASE WHEN v_source.id IS NULL THEN NULL ELSE v_source.id END,
    'requires_rc',v_source.id IS NOT NULL,
    'valor_bruto_aoa',v_payment,
    'valor_liquido_aoa',CASE WHEN v_source.id IS NULL THEN NULL ELSE v_alloc_net END,
    'valor_imposto_aoa',CASE WHEN v_source.id IS NULL THEN NULL ELSE v_alloc_tax END,
    'mensalidade_status',v_new_status,
    'valor_pago_total',v_new_paid,
    'source_total_mismatch_with_mensalidade',v_source_mismatch
  );
END;
$function$;
CREATE OR REPLACE FUNCTION public.financeiro_registrar_pagamento_secretaria(p_escola_id uuid, p_aluno_id uuid, p_mensalidade_id uuid, p_valor numeric, p_metodo pagamento_metodo, p_reference text DEFAULT NULL::text, p_evidence_url text DEFAULT NULL::text, p_gateway_ref text DEFAULT NULL::text, p_meta jsonb DEFAULT '{}'::jsonb)
 RETURNS pagamentos
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions'
AS $function$
DECLARE
  v_actor uuid := public.safe_auth_uid();
  v_row public.pagamentos%ROWTYPE;
  v_status public.pagamento_status;
  v_legacy_metodo text;
  v_ordem jsonb;
  v_idem text := NULLIF(btrim(COALESCE(p_meta->>'idempotency_key','')), '');
  v_m public.mensalidades%ROWTYPE;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'AUTH: not_authenticated';
  END IF;

  IF NOT public.is_super_admin()
     AND NOT public.user_has_role_in_school(
       p_escola_id,
       ARRAY['secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin_escola','admin','staff_admin']
     ) THEN
    RAISE EXCEPTION 'AUTH: forbidden';
  END IF;

  IF COALESCE(p_valor,0) <= 0 THEN
    RAISE EXCEPTION 'DATA: valor inválido';
  END IF;

  -- Serialize financial writes for the same school/student. This prevents
  -- concurrent checkouts from acquiring mensalidades/pagamentos locks in
  -- opposite order while preserving concurrency across different students.
  PERFORM pg_advisory_xact_lock(
    hashtextextended(
      'financeiro:student:' || p_escola_id::text || ':' || p_aluno_id::text,
      0
    )
  );

  IF v_idem IS NOT NULL THEN
    SELECT *
      INTO v_row
    FROM public.pagamentos
    WHERE escola_id = p_escola_id
      AND idempotency_key = v_idem
    LIMIT 1;

    IF FOUND THEN
      RETURN v_row;
    END IF;
  END IF;

  IF p_metodo = 'tpa' AND COALESCE(btrim(p_reference),'') = '' THEN
    RAISE EXCEPTION 'DATA: reference_required_for_tpa';
  END IF;

  IF p_metodo = 'transfer' AND COALESCE(btrim(p_evidence_url),'') = '' THEN
    RAISE EXCEPTION 'DATA: evidence_required_for_transfer';
  END IF;

  IF p_mensalidade_id IS NOT NULL THEN
    SELECT *
      INTO v_m
    FROM public.mensalidades
    WHERE id = p_mensalidade_id
    FOR SHARE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'DATA: mensalidade não encontrada';
    END IF;

    IF v_m.escola_id IS DISTINCT FROM p_escola_id
       OR v_m.aluno_id IS DISTINCT FROM p_aluno_id THEN
      RAISE EXCEPTION 'AUTH: mensalidade fora do contexto informado';
    END IF;

    v_ordem := public.financeiro_validar_ordem_pagamento_mensalidade(
      p_escola_id,p_aluno_id,p_mensalidade_id
    );

    IF COALESCE((v_ordem->>'ok')::boolean,false) IS NOT TRUE THEN
      RAISE EXCEPTION '%',COALESCE(v_ordem->>'message','Existe uma mensalidade anterior em aberto.');
    END IF;
  END IF;

  v_status := CASE WHEN p_metodo = 'cash' THEN 'settled' ELSE 'pending' END;
  v_legacy_metodo := CASE p_metodo
    WHEN 'cash' THEN 'dinheiro'
    WHEN 'tpa' THEN 'tpa'
    WHEN 'transfer' THEN 'transferencia'
    WHEN 'mcx' THEN 'multicaixa'
    WHEN 'kwik' THEN 'multicaixa'
  END;

  INSERT INTO public.pagamentos (
    escola_id,aluno_id,mensalidade_id,valor_pago,data_pagamento,
    metodo,metodo_pagamento,status,reference,evidence_url,gateway_ref,
    created_by,settled_at,settled_by,meta,idempotency_key
  )
  VALUES (
    p_escola_id,p_aluno_id,p_mensalidade_id,round(p_valor,2),CURRENT_DATE,
    p_metodo,v_legacy_metodo,v_status,p_reference,p_evidence_url,p_gateway_ref,
    v_actor,
    CASE WHEN v_status='settled' THEN now() ELSE NULL END,
    CASE WHEN v_status='settled' THEN v_actor ELSE NULL END,
    COALESCE(p_meta,'{}'::jsonb),
    v_idem
  )
  ON CONFLICT (escola_id,idempotency_key)
    WHERE idempotency_key IS NOT NULL
  DO NOTHING
  RETURNING * INTO v_row;

  IF NOT FOUND AND v_idem IS NOT NULL THEN
    SELECT *
      INTO v_row
    FROM public.pagamentos
    WHERE escola_id=p_escola_id AND idempotency_key=v_idem
    LIMIT 1;
    RETURN v_row;
  END IF;

  IF v_status='settled' AND p_mensalidade_id IS NOT NULL THEN
    PERFORM public.financeiro_aplicar_pagamento_existente(v_row.id,v_actor);
  END IF;

  RETURN v_row;
END;
$function$;
CREATE OR REPLACE FUNCTION public.financeiro_registrar_pagamentos_secretaria_batch(p_escola_id uuid, p_aluno_id uuid, p_itens jsonb, p_metodo pagamento_metodo, p_idempotency_key text, p_reference text DEFAULT NULL::text, p_evidence_url text DEFAULT NULL::text, p_gateway_ref text DEFAULT NULL::text, p_meta jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions'
AS $function$
DECLARE
  v_actor uuid := public.safe_auth_uid();
  v_count integer;
  v_existing_count integer;
  v_existing jsonb;
  v_existing_fingerprint text;
  v_fingerprint text;
  v_item jsonb;
  v_index integer;
  v_type text;
  v_item_id uuid;
  v_amount numeric;
  v_mensalidade public.mensalidades%ROWTYPE;
  v_matricula public.matriculas%ROWTYPE;
  v_ano public.anos_letivos%ROWTYPE;
  v_window record;
  v_billing_year integer;
  v_billing_turma_id uuid;
  v_competencia date;
  v_inicio_mes date;
  v_fim_mes date;
  v_matricula_origem_id uuid;
  v_child_key text;
  v_child_meta jsonb;
  v_payment public.pagamentos%ROWTYPE;
  v_payments jsonb := '[]'::jsonb;
  v_last_payment jsonb := NULL;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'AUTH: not_authenticated';
  END IF;

  IF NOT public.is_super_admin()
     AND NOT public.user_has_role_in_school(
       p_escola_id,
       ARRAY[
         'secretaria',
         'financeiro',
         'secretaria_financeiro',
         'admin_financeiro',
         'admin_escola',
         'admin',
         'staff_admin'
       ]
     ) THEN
    RAISE EXCEPTION 'AUTH: forbidden';
  END IF;

  IF COALESCE(btrim(p_idempotency_key), '') = '' THEN
    RETURN jsonb_build_object(
      'ok', false,
      'status', 400,
      'code', 'IDEMPOTENCY_KEY_REQUIRED',
      'error', 'Idempotency-Key é obrigatório.'
    );
  END IF;

  IF jsonb_typeof(p_itens) <> 'array' THEN
    RETURN jsonb_build_object(
      'ok', false,
      'status', 400,
      'code', 'INVALID_ITEMS',
      'error', 'Os itens do checkout devem formar uma lista.'
    );
  END IF;

  v_count := jsonb_array_length(p_itens);
  IF v_count < 1 OR v_count > 50 THEN
    RETURN jsonb_build_object(
      'ok', false,
      'status', 400,
      'code', 'INVALID_ITEMS_COUNT',
      'error', 'O checkout deve conter entre 1 e 50 itens.'
    );
  END IF;

  IF p_metodo = 'tpa' AND COALESCE(btrim(p_reference), '') = '' THEN
    RETURN jsonb_build_object(
      'ok', false,
      'status', 400,
      'code', 'REFERENCE_REQUIRED_FOR_TPA',
      'error', 'Referência é obrigatória para pagamentos TPA.'
    );
  END IF;

  IF p_metodo = 'transfer' AND COALESCE(btrim(p_evidence_url), '') = '' THEN
    RETURN jsonb_build_object(
      'ok', false,
      'status', 400,
      'code', 'EVIDENCE_REQUIRED_FOR_TRANSFER',
      'error', 'Comprovativo é obrigatório para transferência.'
    );
  END IF;

  IF EXISTS (
    SELECT 1
    FROM (
      SELECT value->>'tipo' AS tipo, value->>'id' AS id, count(*) AS total
      FROM jsonb_array_elements(p_itens)
      GROUP BY value->>'tipo', value->>'id'
      HAVING count(*) > 1
    ) duplicated
  ) THEN
    RETURN jsonb_build_object(
      'ok', false,
      'status', 400,
      'code', 'DUPLICATE_CHECKOUT_ITEM',
      'error', 'O checkout contém itens duplicados.'
    );
  END IF;

  v_fingerprint := md5(
    jsonb_build_object(
      'escola_id', p_escola_id,
      'aluno_id', p_aluno_id,
      'itens', p_itens,
      'metodo', p_metodo::text,
      'reference', p_reference,
      'evidence_url', p_evidence_url,
      'gateway_ref', p_gateway_ref
    )::text
  );

  PERFORM pg_advisory_xact_lock(
    hashtextextended('financeiro:batch:' || p_escola_id::text || ':' || p_idempotency_key, 0)
  );

  SELECT
    count(*),
    COALESCE(
      jsonb_agg(to_jsonb(p) ORDER BY COALESCE((p.meta->>'batch_index')::integer, 0)),
      '[]'::jsonb
    ),
    min(p.meta->>'batch_fingerprint')
  INTO v_existing_count, v_existing, v_existing_fingerprint
  FROM public.pagamentos p
  WHERE p.escola_id = p_escola_id
    AND p.meta->>'batch_idempotency_key' = p_idempotency_key;

  IF v_existing_count > 0 THEN
    IF v_existing_fingerprint IS DISTINCT FROM v_fingerprint THEN
      RETURN jsonb_build_object(
        'ok', false,
        'status', 409,
        'code', 'IDEMPOTENCY_KEY_CONFLICT',
        'error', 'A mesma Idempotency-Key já foi usada com outro checkout.'
      );
    END IF;

    IF v_existing_count = v_count THEN
      SELECT value
      INTO v_last_payment
      FROM jsonb_array_elements(v_existing)
      WITH ORDINALITY AS x(value, ordinality)
      ORDER BY ordinality DESC
      LIMIT 1;

      RETURN jsonb_build_object(
        'ok', true,
        'idempotent', true,
        'data', v_last_payment,
        'pagamentos', v_existing
      );
    END IF;

    RETURN jsonb_build_object(
      'ok', false,
      'status', 409,
      'code', 'PARTIAL_BATCH_REQUIRES_RECONCILIATION',
      'error', 'Foi detectado um checkout parcialmente liquidado com esta chave. É necessária reconciliação manual.'
    );
  END IF;

  -- Validate the complete batch before the first financial write. This keeps
  -- application-only billing-window rules from becoming partial settlements.
  FOR v_item, v_index IN
    SELECT value, ordinality::integer
    FROM jsonb_array_elements(p_itens) WITH ORDINALITY
  LOOP
    IF jsonb_typeof(v_item) <> 'object' THEN
      RETURN jsonb_build_object(
        'ok', false,
        'status', 400,
        'code', 'INVALID_ITEM',
        'error', format('Item inválido na posição %s.', v_index)
      );
    END IF;

    v_type := v_item->>'tipo';
    IF v_type NOT IN ('mensalidade', 'servico') THEN
      RETURN jsonb_build_object(
        'ok', false,
        'status', 400,
        'code', 'INVALID_ITEM_TYPE',
        'error', format('Tipo de item inválido na posição %s.', v_index)
      );
    END IF;

    BEGIN
      v_item_id := (v_item->>'id')::uuid;
      v_amount := (v_item->>'preco')::numeric;
    EXCEPTION WHEN OTHERS THEN
      RETURN jsonb_build_object(
        'ok', false,
        'status', 400,
        'code', 'INVALID_ITEM',
        'error', format('ID ou valor inválido na posição %s.', v_index)
      );
    END;

    IF v_amount <= 0 THEN
      RETURN jsonb_build_object(
        'ok', false,
        'status', 400,
        'code', 'INVALID_ITEM_VALUE',
        'error', format('O valor do item na posição %s deve ser positivo.', v_index)
      );
    END IF;

    IF v_type = 'mensalidade' THEN
      SELECT *
      INTO v_mensalidade
      FROM public.mensalidades
      WHERE id = v_item_id
        AND escola_id = p_escola_id
      LIMIT 1;

      IF NOT FOUND OR v_mensalidade.matricula_id IS NULL THEN
        RETURN jsonb_build_object(
          'ok', false,
          'status', 404,
          'code', 'ACADEMIC_ENTITY_NOT_FOUND',
          'error', 'Mensalidade não encontrada.'
        );
      END IF;

      SELECT *
      INTO v_matricula
      FROM public.matriculas
      WHERE id = v_mensalidade.matricula_id
        AND escola_id = p_escola_id
      LIMIT 1;

      IF NOT FOUND THEN
        RETURN jsonb_build_object(
          'ok', false,
          'status', 409,
          'code', 'ACADEMIC_ENTITY_NOT_FOUND',
          'error', 'A matrícula da mensalidade não foi encontrada.'
        );
      END IF;

      IF v_mensalidade.aluno_id IS DISTINCT FROM p_aluno_id
         AND v_matricula.aluno_id IS DISTINCT FROM p_aluno_id THEN
        RETURN jsonb_build_object(
          'ok', false,
          'status', 409,
          'code', 'ACADEMIC_ENTITY_NOT_FOUND',
          'error', 'A mensalidade não pertence ao aluno selecionado.'
        );
      END IF;

      v_billing_year := COALESCE(
        CASE
          WHEN btrim(COALESCE(v_mensalidade.ano_letivo, '')) SIMILAR TO '[0-9][0-9][0-9][0-9]'
            THEN btrim(v_mensalidade.ano_letivo)::integer
          ELSE NULL
        END,
        NULLIF(v_mensalidade.ano_referencia, 0),
        NULLIF(v_matricula.ano_letivo, 0)
      );

      IF v_billing_year IS NULL THEN
        RETURN jsonb_build_object(
          'ok', false,
          'status', 409,
          'code', 'ACADEMIC_YEAR_NOT_FOUND',
          'error', 'O ano letivo da mensalidade não foi encontrado.'
        );
      END IF;

      SELECT *
      INTO v_ano
      FROM public.anos_letivos
      WHERE escola_id = p_escola_id
        AND ano = v_billing_year
      ORDER BY ativo DESC NULLS LAST, data_inicio DESC
      LIMIT 1;

      IF NOT FOUND THEN
        RETURN jsonb_build_object(
          'ok', false,
          'status', 409,
          'code', 'ACADEMIC_YEAR_NOT_FOUND',
          'error', 'O ano letivo da mensalidade não foi encontrado.'
        );
      END IF;

      v_billing_turma_id := COALESCE(v_mensalidade.turma_id, v_matricula.turma_id);

      IF v_mensalidade.mes_referencia IS NOT NULL
         AND v_mensalidade.ano_referencia IS NOT NULL
         AND v_billing_turma_id IS NOT NULL THEN
        SELECT *
        INTO v_window
        FROM public.resolve_turma_janela_cobranca(v_billing_turma_id, v_ano.id)
        LIMIT 1;

        IF NOT FOUND OR v_window.data_inicio IS NULL OR v_window.data_fim IS NULL THEN
          RETURN jsonb_build_object(
            'ok', false,
            'status', 500,
            'code', 'BILLING_WINDOW_RESOLUTION_FAILED',
            'error', 'Não foi possível resolver a janela de cobrança da turma.'
          );
        END IF;

        v_competencia := make_date(
          v_mensalidade.ano_referencia,
          v_mensalidade.mes_referencia,
          1
        );
        v_inicio_mes := date_trunc('month', v_window.data_inicio)::date;
        v_fim_mes := date_trunc('month', v_window.data_fim)::date;

        IF v_competencia < v_inicio_mes
           OR v_competencia > v_fim_mes
           OR (
             COALESCE(v_window.is_classe_exame, false) IS FALSE
             AND v_competencia = v_fim_mes
           ) THEN
          RETURN jsonb_build_object(
            'ok', false,
            'status', 409,
            'code', 'MONTH_OUTSIDE_ACADEMIC_YEAR',
            'error', 'Esta mensalidade está fora da janela de cobrança da turma e não pode ser liquidada.',
            'context', jsonb_build_object(
              'turma_id', v_billing_turma_id,
              'ano_letivo_id', v_ano.id,
              'ano', v_ano.ano,
              'data_inicio_permitida', v_window.data_inicio,
              'data_fim_permitida', v_window.data_fim,
              'competencia', format(
                '%s-%s',
                v_mensalidade.ano_referencia,
                lpad(v_mensalidade.mes_referencia::text, 2, '0')
              )
            ),
            'next_action', jsonb_build_object(
              'type', 'contact_secretaria',
              'label', 'Rever o ano letivo, a turma e a competência',
              'href', '/secretaria/operacoes-academicas'
            )
          );
        END IF;
      END IF;

      IF COALESCE(p_meta->>'origem', '') = 'pos_virada' THEN
        BEGIN
          v_matricula_origem_id := COALESCE(
            NULLIF(v_item->>'origem_matricula_id', '')::uuid,
            NULLIF(p_meta->>'matricula_origem_id', '')::uuid,
            NULLIF(p_meta->>'matricula_id', '')::uuid
          );
        EXCEPTION WHEN OTHERS THEN
          v_matricula_origem_id := NULL;
        END;

        IF v_matricula_origem_id IS NULL
           OR v_matricula_origem_id IS DISTINCT FROM v_mensalidade.matricula_id THEN
          RETURN jsonb_build_object(
            'ok', false,
            'status', 409,
            'code', 'POS_VIRADA_CONTEXT_MISMATCH',
            'error', 'A mensalidade não pertence à matrícula de origem da pendência.'
          );
        END IF;
      ELSIF COALESCE(v_matricula.ano_letivo, 0) > 0
            AND v_matricula.ano_letivo IS DISTINCT FROM v_billing_year THEN
        RETURN jsonb_build_object(
          'ok', false,
          'status', 409,
          'code', 'CROSS_YEAR_ENTITY_MISMATCH',
          'error', 'A entidade não pertence ao ano letivo da mensalidade.'
        );
      END IF;
    END IF;
  END LOOP;

  -- Writers run in one PostgreSQL statement/transaction. If any canonical
  -- writer raises, PostgreSQL rolls back every earlier item in this batch.
  -- Mensalidades are processed oldest-first so a checkout may settle several
  -- consecutive competencies even if the UI added them in another order.
  FOR v_item, v_index IN
    SELECT x.value, x.ordinality::integer
    FROM jsonb_array_elements(p_itens) WITH ORDINALITY AS x(value, ordinality)
    LEFT JOIN public.mensalidades m
      ON x.value->>'tipo' = 'mensalidade'
     AND m.id = (x.value->>'id')::uuid
     AND m.escola_id = p_escola_id
     AND m.aluno_id = p_aluno_id
    ORDER BY
      CASE WHEN x.value->>'tipo' = 'mensalidade' THEN 0 ELSE 1 END,
      COALESCE(m.ano_referencia, EXTRACT(YEAR FROM m.data_vencimento)::integer, 9999),
      COALESCE(m.mes_referencia, EXTRACT(MONTH FROM m.data_vencimento)::integer, 12),
      m.data_vencimento NULLS LAST,
      x.ordinality
  LOOP
    v_type := v_item->>'tipo';
    v_item_id := (v_item->>'id')::uuid;
    v_amount := (v_item->>'preco')::numeric;
    v_child_key := p_idempotency_key || ':' || (v_index - 1)::text;

    v_child_meta := COALESCE(p_meta, '{}'::jsonb)
      || jsonb_build_object(
        'idempotency_key', v_child_key,
        'batch_idempotency_key', p_idempotency_key,
        'batch_fingerprint', v_fingerprint,
        'batch_index', v_index - 1,
        'batch_method', p_metodo::text,
        'descricao_item', COALESCE(
          NULLIF(btrim(v_item->>'nome'), ''),
          CASE WHEN v_type = 'mensalidade' THEN 'Mensalidade' ELSE 'Serviço escolar' END
        ),
        'matricula_id', COALESCE(
          NULLIF(p_meta->>'matricula_id', ''),
          NULLIF(v_item->>'origem_matricula_id', '')
        ),
        'matricula_origem_id', COALESCE(
          NULLIF(v_item->>'origem_matricula_id', ''),
          NULLIF(p_meta->>'matricula_origem_id', ''),
          NULLIF(p_meta->>'matricula_id', '')
        ),
        'itens', p_itens,
        'emitir_recibo', v_index = v_count
      );

    SELECT *
    INTO v_payment
    FROM public.financeiro_registrar_pagamento_secretaria(
      p_escola_id,
      p_aluno_id,
      CASE WHEN v_type = 'mensalidade' THEN v_item_id ELSE NULL END,
      v_amount,
      p_metodo,
      p_reference,
      p_evidence_url,
      p_gateway_ref,
      v_child_meta
    );

    v_payments := v_payments || jsonb_build_array(
      jsonb_build_object(
        'batch_index', v_index - 1,
        'payment', to_jsonb(v_payment)
      )
    );
  END LOOP;

  SELECT entry->'payment'
  INTO v_last_payment
  FROM jsonb_array_elements(v_payments) entry
  WHERE (entry->>'batch_index')::integer = v_count - 1
  LIMIT 1;

  RETURN jsonb_build_object(
    'ok', true,
    'idempotent', false,
    'data', v_last_payment,
    'pagamentos', (
      SELECT COALESCE(
        jsonb_agg(entry->'payment' ORDER BY (entry->>'batch_index')::integer),
        '[]'::jsonb
      )
      FROM jsonb_array_elements(v_payments) entry
    )
  );
END;
$function$;
CREATE OR REPLACE FUNCTION public.financeiro_require_source_for_partial_settlement()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_m public.mensalidades%ROWTYPE;
  v_expected numeric(18,2);
  v_paid numeric(18,2);
  v_outstanding numeric(18,2);
  v_source_ok boolean := false;
BEGIN
  IF NEW.mensalidade_id IS NULL
     OR NEW.status NOT IN ('settled','concluido','pago')
     OR (TG_OP='UPDATE' AND OLD.status IN ('settled','concluido','pago')) THEN
    RETURN NEW;
  END IF;

  SELECT * INTO v_m
  FROM public.mensalidades
  WHERE id=NEW.mensalidade_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DATA: mensalidade associada não encontrada';
  END IF;

  v_expected := round(COALESCE(v_m.valor_previsto,v_m.valor,0)::numeric,2);
  v_paid := round(COALESCE(v_m.valor_pago_total,0)::numeric,2);
  v_outstanding := GREATEST(round(v_expected-v_paid,2),0);

  IF round(COALESCE(NEW.valor_pago,0)::numeric,2) < v_outstanding - 0.01 THEN
    IF v_m.fiscal_documento_id IS NOT NULL THEN
      SELECT EXISTS (
        SELECT 1
        FROM public.fiscal_documentos d
        WHERE d.id=v_m.fiscal_documento_id
          AND d.tipo_documento IN ('FT','ND')
          AND d.status='emitido'
      ) INTO v_source_ok;
    END IF;

    IF NOT v_source_ok THEN
      RAISE EXCEPTION
        'STATE: pagamento parcial exige FT/ND fiscal de origem emitida antes da liquidação';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.financeiro_settle_pagamento(p_escola_id uuid, p_pagamento_id uuid, p_settle_meta jsonb DEFAULT '{}'::jsonb)
 RETURNS pagamentos
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions'
AS $function$
DECLARE
  v_actor uuid := public.safe_auth_uid();
  v_row public.pagamentos%ROWTYPE;
  v_ordem jsonb;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'AUTH: not_authenticated';
  END IF;

  IF NOT public.is_super_admin()
     AND NOT public.user_has_role_in_school(
       p_escola_id,
       ARRAY['secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin_escola','admin','staff_admin']
     ) THEN
    RAISE EXCEPTION 'AUTH: forbidden';
  END IF;

  SELECT *
    INTO v_row
  FROM public.pagamentos
  WHERE id=p_pagamento_id
  FOR UPDATE;

  IF NOT FOUND OR v_row.escola_id IS DISTINCT FROM p_escola_id THEN
    RAISE EXCEPTION 'DATA: pagamento não encontrado';
  END IF;

  IF v_row.status='settled' THEN
    IF v_row.mensalidade_id IS NOT NULL THEN
      PERFORM public.financeiro_aplicar_pagamento_existente(v_row.id,v_actor);
    END IF;
    RETURN v_row;
  END IF;

  IF v_row.status <> 'pending' THEN
    RAISE EXCEPTION 'STATE: pagamento não está pendente';
  END IF;

  IF v_row.mensalidade_id IS NOT NULL THEN
    v_ordem := public.financeiro_validar_ordem_pagamento_mensalidade(
      v_row.escola_id,v_row.aluno_id,v_row.mensalidade_id
    );
    IF COALESCE((v_ordem->>'ok')::boolean,false) IS NOT TRUE THEN
      RAISE EXCEPTION '%',COALESCE(v_ordem->>'message','Existe uma mensalidade anterior em aberto.');
    END IF;
  END IF;

  UPDATE public.pagamentos
  SET status='settled',
      settled_at=now(),
      settled_by=v_actor,
      updated_at=now(),
      meta=COALESCE(meta,'{}'::jsonb) ||
        jsonb_build_object('settle_meta',COALESCE(p_settle_meta,'{}'::jsonb))
  WHERE id=v_row.id
  RETURNING * INTO v_row;

  IF v_row.mensalidade_id IS NOT NULL THEN
    PERFORM public.financeiro_aplicar_pagamento_existente(v_row.id,v_actor);
  END IF;

  RETURN v_row;
END;
$function$;
CREATE OR REPLACE FUNCTION public.financeiro_validar_ordem_pagamento_mensalidade(p_escola_id uuid, p_aluno_id uuid, p_mensalidade_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_target public.mensalidades%ROWTYPE;
  v_blocking public.mensalidades%ROWTYPE;
  v_target_ref text;
  v_blocking_ref text;
BEGIN
  IF p_mensalidade_id IS NULL THEN
    RETURN jsonb_build_object('ok', true);
  END IF;

  SELECT *
    INTO v_target
  FROM public.mensalidades
  WHERE id = p_mensalidade_id
    AND escola_id = p_escola_id
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error_code', 'mensalidade_not_found',
      'message', 'Mensalidade não encontrada.'
    );
  END IF;

  IF v_target.aluno_id IS DISTINCT FROM p_aluno_id THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error_code', 'mensalidade_aluno_mismatch',
      'message', 'A mensalidade informada não pertence ao aluno selecionado.'
    );
  END IF;

  SELECT *
    INTO v_blocking
  FROM public.mensalidades m
  WHERE m.escola_id = v_target.escola_id
    AND m.aluno_id = v_target.aluno_id
    AND m.id <> v_target.id
    AND COALESCE(lower(m.status), 'pendente') NOT IN ('pago', 'cancelado', 'isento')
    AND (
      ROW(
        COALESCE(m.ano_referencia, EXTRACT(YEAR FROM m.data_vencimento)::int),
        COALESCE(m.mes_referencia, EXTRACT(MONTH FROM m.data_vencimento)::int),
        m.data_vencimento,
        m.created_at,
        m.id
      ) < ROW(
        COALESCE(v_target.ano_referencia, EXTRACT(YEAR FROM v_target.data_vencimento)::int),
        COALESCE(v_target.mes_referencia, EXTRACT(MONTH FROM v_target.data_vencimento)::int),
        v_target.data_vencimento,
        v_target.created_at,
        v_target.id
      )
    )
  ORDER BY
    COALESCE(m.ano_referencia, EXTRACT(YEAR FROM m.data_vencimento)::int),
    COALESCE(m.mes_referencia, EXTRACT(MONTH FROM m.data_vencimento)::int),
    m.data_vencimento,
    m.created_at,
    m.id
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', true);
  END IF;

  v_target_ref := lpad(
    COALESCE(v_target.mes_referencia, EXTRACT(MONTH FROM v_target.data_vencimento)::int)::text,
    2,
    '0'
  ) || '/' || COALESCE(v_target.ano_referencia, EXTRACT(YEAR FROM v_target.data_vencimento)::int)::text;

  v_blocking_ref := lpad(
    COALESCE(v_blocking.mes_referencia, EXTRACT(MONTH FROM v_blocking.data_vencimento)::int)::text,
    2,
    '0'
  ) || '/' || COALESCE(v_blocking.ano_referencia, EXTRACT(YEAR FROM v_blocking.data_vencimento)::int)::text;

  RETURN jsonb_build_object(
    'ok', false,
    'error_code', 'mensalidade_anterior_em_aberto',
    'message', format(
      'Regularize primeiro a mensalidade %s antes de receber %s.',
      v_blocking_ref,
      v_target_ref
    ),
    'blocking_mensalidade_id', v_blocking.id,
    'blocking_status', v_blocking.status,
    'blocking_data_vencimento', v_blocking.data_vencimento
  );
END;
$function$;
CREATE OR REPLACE FUNCTION internal.issue_operational_batch_receipt(p_payment_id uuid, p_actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  c jsonb;
  p public.pagamentos%ROWTYPE;
  d public.documentos_emitidos%ROWTYPE;
  v_student record;
  v_academic record;
  v_num bigint;
  v_hash text;
  v_key text;
  v_existing_count integer;
BEGIN
  c := internal.operational_receipt_batch_contract(p_payment_id);
  SELECT * INTO STRICT p FROM public.pagamentos WHERE id=(c->>'pagamento_id')::uuid;
  v_key := 'operational_batch:' || encode(sha256(convert_to(
     p.escola_id::text || ':' || p.aluno_id::text || ':' || (c->>'batch_idempotency_key'),'UTF8')),'hex');
  SELECT count(*) INTO v_existing_count FROM public.documentos_emitidos x
   WHERE x.escola_id=p.escola_id AND x.aluno_id=p.aluno_id AND x.tipo='recibo'
     AND (x.idempotency_key=v_key OR x.dados_snapshot->>'pagamento_id'=p.id::text);
  IF v_existing_count>1 THEN RAISE EXCEPTION 'RECEIPT_BATCH_DUPLICATE_DOCUMENT'; END IF;
  SELECT * INTO d FROM public.documentos_emitidos x
   WHERE x.escola_id=p.escola_id AND x.aluno_id=p.aluno_id AND x.tipo='recibo'
     AND (x.idempotency_key=v_key OR x.dados_snapshot->>'pagamento_id'=p.id::text);
  IF FOUND THEN
    IF d.revoked_at IS NOT NULL THEN RAISE EXCEPTION 'RECEIPT_BATCH_REVOKED'; END IF;
    IF NOT internal.operational_receipt_items_complete_v1(d.dados_snapshot) THEN RAISE EXCEPTION 'RECEIPT_BATCH_HISTORICAL_INCOMPLETE'; END IF;
    RETURN jsonb_build_object('ok',true,'doc_id',d.id,'public_id',d.public_id,'emitido_em',d.created_at);
  END IF;
  -- Do not silently duplicate or overwrite a legacy receipt of the terminal month.
  IF p.mensalidade_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.documentos_emitidos x WHERE x.escola_id=p.escola_id
      AND x.aluno_id=p.aluno_id AND x.tipo='recibo' AND x.mensalidade_id=p.mensalidade_id AND x.revoked_at IS NULL
  ) THEN RAISE EXCEPTION 'RECEIPT_BATCH_LEGACY_REQUIRES_RECONCILIATION'; END IF;

  SELECT a.nome,a.bi_numero INTO STRICT v_student FROM public.alunos a
   WHERE a.id=p.aluno_id AND a.escola_id=p.escola_id;
  -- Only use the charged enrollment or explicit checkout enrollment; no latest-year fallback.
  SELECT t.nome turma_nome,t.turno,cl.nome classe_nome,cu.nome curso_nome INTO v_academic
  FROM public.matriculas m
  JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=p.escola_id AND t.ano_letivo=m.ano_letivo
  LEFT JOIN public.classes cl ON cl.id=t.classe_id AND cl.escola_id=p.escola_id
  LEFT JOIN public.cursos cu ON cu.id=t.curso_id AND cu.escola_id=p.escola_id
  WHERE m.escola_id=p.escola_id AND m.aluno_id=p.aluno_id
    AND (CASE WHEN p.mensalidade_id IS NOT NULL THEN m.id=(
      SELECT mm.matricula_id FROM public.mensalidades mm WHERE mm.id=p.mensalidade_id
        AND mm.escola_id=p.escola_id AND mm.aluno_id=p.aluno_id AND mm.ano_letivo::text=m.ano_letivo::text)
      ELSE m.id::text=p.meta->>'matricula_id' AND EXISTS (
        SELECT 1 FROM public.anos_letivos y WHERE y.escola_id=p.escola_id
          AND y.id::text=p.meta->>'ano_letivo_id' AND y.ano=m.ano_letivo) END)
  LIMIT 1;
  IF NOT internal.operational_receipt_items_complete_v1(c) THEN RAISE EXCEPTION 'RECEIPT_BATCH_ITEMS_INCOMPLETE'; END IF;
  -- A new document also supplies the standard display label, without
  -- altering the immutable original item evidence or payment linkage.
  c:=jsonb_set(c,'{itens_pagamento}',(
    SELECT jsonb_agg(it || jsonb_build_object('descricao',
      coalesce(nullif(btrim(coalesce(it->>'descricao',it->>'nome',it->>'referencia',it->>'label')),''),
        CASE it->>'tipo' WHEN 'mensalidade' THEN 'Propina' ELSE 'Serviço escolar' END)) ORDER BY idx)
    FROM jsonb_array_elements(c->'itens_pagamento') WITH ORDINALITY AS e(it,idx)
  ));
  v_hash := encode(sha256(convert_to(gen_random_uuid()::text || p.id::text,'UTF8')),'hex');
  v_num := public.next_documento_numero(p.escola_id);
  INSERT INTO public.documentos_emitidos(escola_id,aluno_id,mensalidade_id,numero_sequencial,
    tipo,idempotency_key,idempotency_fingerprint,dados_snapshot,created_by,hash_validacao)
  VALUES(p.escola_id,p.aluno_id,p.mensalidade_id,v_num,'recibo',v_key,c->>'batch_fingerprint',
    (c-'itens_originais') || jsonb_build_object(
      'origem','operational_batch_ssot','tipo_comprovativo',CASE
       WHEN lower(coalesce(p.meta->>'tipo_comprovativo','')) LIKE '%confirm%'
        OR lower(coalesce(p.meta->>'origem','')) LIKE '%rematric%' THEN 'confirmacao' ELSE 'pagamento' END,
      'escola_nome',(SELECT e.nome FROM public.escolas e WHERE e.id=p.escola_id),'aluno_nome',v_student.nome,'aluno_bi',v_student.bi_numero,'turma_nome',v_academic.turma_nome,
      'turma_turno',v_academic.turno,'classe_nome',v_academic.classe_nome,'curso_nome',v_academic.curso_nome,
      'referencia',coalesce(p.meta->>'referencia',p.meta->>'descricao_item','Pagamento escolar'),
      'data_pagamento',p.data_pagamento,'metodo',coalesce(p.metodo,p.metodo_pagamento),
      'numero_sequencial',v_num,'hash_validacao',v_hash),p_actor,v_hash)
  RETURNING * INTO d;
  RETURN jsonb_build_object('ok',true,'doc_id',d.id,'public_id',d.public_id,'emitido_em',d.created_at);
END;
$function$;
CREATE OR REPLACE FUNCTION internal.operational_batch_payment_for_month(p_month uuid, p_school uuid, p_student uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE p public.pagamentos%ROWTYPE;
BEGIN
  SELECT * INTO p FROM public.pagamentos x WHERE x.escola_id=p_school AND x.aluno_id=p_student
    AND x.mensalidade_id=p_month AND x.status='settled'
    ORDER BY x.created_at DESC,x.id DESC LIMIT 1;
  IF FOUND AND nullif(p.meta->>'batch_idempotency_key','') IS NOT NULL THEN RETURN p.id; END IF;
  RETURN NULL;
END;
$function$;
CREATE OR REPLACE FUNCTION internal.operational_month_receipt_evidence_v1(p_month uuid, p_school uuid, p_student uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
 WITH amounts AS (
   SELECT p.id,coalesce(p.settled_at,p.created_at) settled_at,
     CASE WHEN EXISTS(SELECT 1 FROM public.financeiro_pagamento_alocacoes a
       WHERE a.escola_id=p_school AND a.pagamento_id=p.id)
     THEN (SELECT coalesce(sum(CASE a.natureza WHEN 'aplicacao' THEN a.valor_bruto_aoa WHEN 'reversao' THEN -a.valor_bruto_aoa ELSE 0 END),0)
       FROM public.financeiro_pagamento_alocacoes a
       WHERE a.escola_id=p_school AND a.pagamento_id=p.id AND a.mensalidade_id=p_month)
     ELSE CASE WHEN p.mensalidade_id=p_month THEN coalesce(p.valor_pago,0) ELSE 0 END END AS amount
   FROM public.pagamentos p
   WHERE p.escola_id=p_school AND p.aluno_id=p_student AND p.status IN ('settled','concluido','pago')
     AND (p.mensalidade_id=p_month OR EXISTS(SELECT 1 FROM public.financeiro_pagamento_alocacoes a
       WHERE a.escola_id=p_school AND a.pagamento_id=p.id AND a.mensalidade_id=p_month))
 )
 SELECT jsonb_build_object('ids',coalesce(jsonb_agg(id ORDER BY id) FILTER(WHERE amount>0),'[]'::jsonb),
    'total',coalesce(sum(amount),0),'latest',max(settled_at) FILTER(WHERE amount>0),
    'invalid',coalesce(bool_or(amount<0),false))
 FROM amounts;
$function$;
CREATE OR REPLACE FUNCTION internal.operational_receipt_batch_contract(p_payment_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_source public.pagamentos%ROWTYPE;
  v_issuer public.pagamentos%ROWTYPE;
  v_batch text;
  v_fingerprint text;
  v_items jsonb;
  v_item jsonb;
  v_payment public.pagamentos%ROWTYPE;
  v_amount numeric;
  v_total numeric := 0;
  v_count integer;
  v_issuer_count integer;
  v_idx integer;
  v_ids jsonb := '[]'::jsonb;
  v_normalized jsonb := '[]'::jsonb;
BEGIN
  SELECT * INTO STRICT v_source FROM public.pagamentos WHERE id=p_payment_id;
  v_batch := nullif(v_source.meta->>'batch_idempotency_key','');
  v_fingerprint := nullif(v_source.meta->>'batch_fingerprint','');
  IF v_batch IS NULL OR v_fingerprint IS NULL OR v_source.status <> 'settled'
     OR v_source.escola_id IS NULL OR v_source.aluno_id IS NULL THEN
    RAISE EXCEPTION 'RECEIPT_BATCH_INVALID_SOURCE';
  END IF;
  -- Serialize all issuers/reconciliation on the same scoped identity.
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'operational-receipt:' || v_source.escola_id::text || ':' || v_source.aluno_id::text || ':' || v_batch, 0));
  -- Lock the settled evidence through the document insert/audit transaction.
  PERFORM 1 FROM public.pagamentos p
   WHERE p.escola_id=v_source.escola_id AND p.aluno_id=v_source.aluno_id
     AND p.meta->>'batch_idempotency_key'=v_batch ORDER BY p.id FOR SHARE;
  SELECT count(*),count(*) FILTER (WHERE p.meta->'emitir_recibo'='true'::jsonb)
    INTO v_count,v_issuer_count
    FROM public.pagamentos p
   WHERE p.escola_id=v_source.escola_id AND p.aluno_id=v_source.aluno_id
     AND p.meta->>'batch_idempotency_key'=v_batch;
  IF v_count<1 OR v_issuer_count<>1 OR EXISTS (
    SELECT 1 FROM public.pagamentos p
     WHERE p.escola_id=v_source.escola_id AND p.aluno_id=v_source.aluno_id
       AND p.meta->>'batch_idempotency_key'=v_batch
       AND (p.status IS DISTINCT FROM 'settled' OR p.valor_pago IS NULL OR p.valor_pago<=0
         OR p.meta->>'batch_fingerprint' IS DISTINCT FROM v_fingerprint
         OR coalesce(p.meta->'emitir_recibo' IN ('true'::jsonb,'false'::jsonb),false)=false)
  ) THEN RAISE EXCEPTION 'RECEIPT_BATCH_UNSETTLED_OR_AMBIGUOUS'; END IF;
  SELECT * INTO STRICT v_issuer FROM public.pagamentos p
   WHERE p.escola_id=v_source.escola_id AND p.aluno_id=v_source.aluno_id
     AND p.meta->>'batch_idempotency_key'=v_batch AND p.meta->'emitir_recibo'='true'::jsonb;
  v_items := coalesce(v_issuer.meta->'itens_pagamento',v_issuer.meta->'itens');
  IF jsonb_typeof(v_items) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'RECEIPT_BATCH_ITEMS_REQUIRED'; END IF;
  IF jsonb_array_length(v_items)<>v_count THEN RAISE EXCEPTION 'RECEIPT_BATCH_ITEM_COUNT'; END IF;
  FOR v_idx IN 0..v_count-1 LOOP
    v_item := v_items->v_idx;
    IF jsonb_typeof(v_item) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'RECEIPT_BATCH_ITEM_INVALID'; END IF;
    SELECT * INTO STRICT v_payment FROM public.pagamentos p
     WHERE p.escola_id=v_source.escola_id AND p.aluno_id=v_source.aluno_id
       AND p.meta->>'batch_idempotency_key'=v_batch AND p.meta->>'batch_index'=v_idx::text;
    IF (v_payment.id=v_issuer.id) IS DISTINCT FROM (v_idx=v_count-1) THEN RAISE EXCEPTION 'RECEIPT_BATCH_TERMINAL_MISMATCH'; END IF;
    v_amount := coalesce(v_item->>'valor',v_item->>'amount',v_item->>'preco')::numeric;
    IF v_amount IS NULL OR v_amount IS DISTINCT FROM v_payment.valor_pago
      OR NOT coalesce((v_item->>'tipo'='mensalidade' AND v_payment.mensalidade_id::text=v_item->>'id')
          OR (v_item->>'tipo'='servico' AND v_payment.mensalidade_id IS NULL),false)
      OR (v_payment.mensalidade_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.mensalidades m WHERE m.id=v_payment.mensalidade_id
          AND m.escola_id=v_source.escola_id AND m.aluno_id=v_source.aluno_id))
      THEN RAISE EXCEPTION 'RECEIPT_BATCH_ITEM_PAYMENT_MISMATCH'; END IF;
    v_total := v_total+v_payment.valor_pago;
    v_ids := v_ids || jsonb_build_array(v_payment.id);
    v_normalized := v_normalized || jsonb_build_array(v_item || jsonb_build_object(
      'valor',v_payment.valor_pago,'pagamento_id',v_payment.id));
  END LOOP;
  RETURN jsonb_build_object('escola_id',v_source.escola_id,'aluno_id',v_source.aluno_id,
    'batch_idempotency_key',v_batch,'batch_fingerprint',v_fingerprint,'pagamento_id',v_issuer.id,
    'mensalidade_id',v_issuer.mensalidade_id,'pagamentos_ids',v_ids,
    'itens_originais',v_items,'itens_pagamento',v_normalized,'valor_pago',v_total);
END;
$function$;
CREATE OR REPLACE FUNCTION internal.operational_receipt_items_complete_v1(p_snapshot jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE v_item jsonb; v_raw text; v_value numeric; v_total numeric:=0;
BEGIN
  IF jsonb_typeof(p_snapshot->'itens_pagamento') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
  IF jsonb_array_length(p_snapshot->'itens_pagamento')=0 THEN RETURN false; END IF;
  FOR v_item IN SELECT value FROM jsonb_array_elements(p_snapshot->'itens_pagamento') LOOP
    IF jsonb_typeof(v_item) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
    IF nullif(btrim(coalesce(v_item->>'descricao',v_item->>'nome',v_item->>'referencia',v_item->>'label',CASE v_item->>'tipo' WHEN 'mensalidade' THEN 'Propina' WHEN 'servico' THEN 'Serviço escolar' ELSE NULL END,'')),'') IS NULL THEN RETURN false; END IF;
    v_raw:=coalesce(v_item->>'valor',v_item->>'amount',v_item->>'preco');
    IF v_raw IS NULL OR v_raw !~ '^[0-9]{1,16}(\.[0-9]{1,2})?$' THEN RETURN false; END IF;
    v_value:=v_raw::numeric;
    v_total:=v_total+v_value;
  END LOOP;
  v_raw:=p_snapshot->>'valor_pago';
  IF v_raw IS NULL OR v_raw !~ '^[0-9]{1,16}(\.[0-9]{1,2})?$' THEN RETURN false; END IF;
  RETURN v_total>0 AND v_total=v_raw::numeric;
END;
$function$;
CREATE OR REPLACE FUNCTION public.resolve_turma_janela_cobranca(p_turma_id uuid, p_ano_letivo_id uuid)
 RETURNS TABLE(data_inicio date, data_fim date, is_classe_exame boolean)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT
    COALESCE(j.data_inicio, a.data_inicio),
    COALESCE(j.data_fim, a.data_fim),
    public.is_turma_classe_exame(p_turma_id)
  FROM public.anos_letivos a
  LEFT JOIN public.turma_janelas_cobranca j
    ON j.turma_id = p_turma_id
   AND j.ano_letivo_id = a.id
  WHERE a.id = p_ano_letivo_id;
$function$;
CREATE OR REPLACE FUNCTION public.reverter_pagamento_realizado(p_pagamento_id uuid, p_motivo text, p_idempotency_key text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions'
AS $function$
DECLARE
  v_actor_id uuid := public.safe_auth_uid();
  v_escola_id uuid := public.current_tenant_escola_id();
  v_pagamento public.pagamentos%ROWTYPE;
  v_mensalidade public.mensalidades%ROWTYPE;
  v_motivo text := NULLIF(btrim(p_motivo),'');
  v_idem text := NULLIF(btrim(p_idempotency_key),'');
  v_reversao public.financeiro_pagamento_reversoes%ROWTYPE;
  v_app public.financeiro_pagamento_alocacoes%ROWTYPE;
  v_rev_alloc_id uuid;
  v_estorno_id uuid;
  v_expected numeric(18,2);
  v_paid_before numeric(18,2);
  v_paid_after numeric(18,2);
  v_status_after text;
BEGIN
  IF v_actor_id IS NULL OR v_escola_id IS NULL THEN
    RAISE EXCEPTION 'AUTH: not_authenticated_or_tenant_not_resolved';
  END IF;

  IF v_motivo IS NULL THEN
    RAISE EXCEPTION 'DATA: motivo obrigatório para reversão';
  END IF;

  IF v_idem IS NULL THEN
    RAISE EXCEPTION 'DATA: idempotency_key obrigatória para reversão';
  END IF;

  IF NOT public.user_has_role_in_school(
    v_escola_id,
    ARRAY['secretaria','financeiro','admin_financeiro','secretaria_financeiro','admin_escola','admin','staff_admin']
  ) THEN
    RAISE EXCEPTION 'AUTH: forbidden';
  END IF;

  SELECT *
    INTO v_pagamento
  FROM public.pagamentos
  WHERE id=p_pagamento_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DATA: pagamento não encontrado';
  END IF;

  IF v_pagamento.escola_id IS DISTINCT FROM v_escola_id THEN
    RAISE EXCEPTION 'AUTH: cross_tenant_forbidden';
  END IF;

  SELECT *
    INTO v_reversao
  FROM public.financeiro_pagamento_reversoes
  WHERE pagamento_id=v_pagamento.id
     OR idempotency_key=v_idem
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'ok',true,
      'idempotent',true,
      'pagamento_id',v_pagamento.id,
      'reversao_id',v_reversao.id,
      'status',v_pagamento.status
    );
  END IF;

  IF v_pagamento.status NOT IN ('settled','concluido','pago') THEN
    RAISE EXCEPTION 'STATE: apenas pagamentos realizados podem ser revertidos';
  END IF;

  INSERT INTO public.financeiro_pagamento_reversoes (
    escola_id,pagamento_id,motivo,idempotency_key,created_by,metadata
  )
  VALUES (
    v_pagamento.escola_id,v_pagamento.id,v_motivo,v_idem,v_actor_id,
    jsonb_build_object(
      'payment_status_before',v_pagamento.status,
      'valor_pago',v_pagamento.valor_pago,
      'fiscal_documento_id',v_pagamento.fiscal_documento_id,
      'fiscal_action_required',v_pagamento.fiscal_documento_id IS NOT NULL,
      'fiscal_action_owner','BILL-010'
    )
  )
  RETURNING * INTO v_reversao;

  FOR v_app IN
    SELECT a.*
    FROM public.financeiro_pagamento_alocacoes a
    WHERE a.pagamento_id=v_pagamento.id
      AND a.natureza='aplicacao'
      AND NOT EXISTS (
        SELECT 1
        FROM public.financeiro_pagamento_alocacoes r
        WHERE r.alocacao_origem_id=a.id
          AND r.natureza='reversao'
      )
    ORDER BY a.created_at,a.id
    FOR UPDATE
  LOOP
    INSERT INTO public.financeiro_pagamento_alocacoes (
      escola_id,pagamento_id,mensalidade_id,fiscal_documento_origem_id,
      natureza,alocacao_origem_id,valor_bruto_aoa,valor_liquido_aoa,
      valor_imposto_aoa,idempotency_key,metadata,created_by
    )
    VALUES (
      v_app.escola_id,v_app.pagamento_id,v_app.mensalidade_id,
      v_app.fiscal_documento_origem_id,'reversao',v_app.id,
      v_app.valor_bruto_aoa,v_app.valor_liquido_aoa,v_app.valor_imposto_aoa,
      format('reversao:%s:alocacao:%s:v1',v_reversao.id,v_app.id),
      jsonb_build_object(
        'reversao_id',v_reversao.id,
        'motivo',v_motivo
      ),
      v_actor_id
    )
    RETURNING id INTO v_rev_alloc_id;

    IF v_app.mensalidade_id IS NOT NULL THEN
      SELECT *
        INTO v_mensalidade
      FROM public.mensalidades
      WHERE id=v_app.mensalidade_id
      FOR UPDATE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'DATA: mensalidade da alocação não encontrada';
      END IF;

      v_expected := round(COALESCE(v_mensalidade.valor_previsto,v_mensalidade.valor,0)::numeric,2);
      v_paid_before := round(COALESCE(v_mensalidade.valor_pago_total,0)::numeric,2);

      IF v_paid_before + 0.01 < v_app.valor_bruto_aoa THEN
        RAISE EXCEPTION 'STATE: mensalidade possui saldo pago inferior à alocação a reverter';
      END IF;

      v_paid_after := GREATEST(round(v_paid_before-v_app.valor_bruto_aoa,2),0);
      v_status_after := CASE
        WHEN v_paid_after <= 0 THEN 'pendente'
        WHEN v_paid_after >= v_expected-0.01 THEN 'pago'
        ELSE 'pago_parcial'
      END;

      UPDATE public.mensalidades
      SET
        status=v_status_after,
        valor_pago_total=v_paid_after,
        data_pagamento_efetiva=CASE
          WHEN v_paid_after<=0 THEN NULL ELSE data_pagamento_efetiva
        END,
        metodo_pagamento=CASE
          WHEN v_paid_after<=0 THEN NULL ELSE metodo_pagamento
        END,
        observacao=concat_ws(
          ' ',
          NULLIF(observacao,''),
          '[REVERSAO_PAGAMENTO]',
          v_motivo
        ),
        updated_at=now(),
        updated_by=v_actor_id
      WHERE id=v_mensalidade.id;

      INSERT INTO public.financeiro_estornos (
        escola_id,mensalidade_id,valor,motivo,created_by,
        pagamento_id,alocacao_id,reversao_id,idempotency_key
      )
      VALUES (
        v_pagamento.escola_id,
        v_mensalidade.id,
        v_app.valor_bruto_aoa,
        v_motivo,
        v_actor_id,
        v_pagamento.id,
        v_rev_alloc_id,
        v_reversao.id,
        format('reversao:%s:mensalidade:%s:v1',v_reversao.id,v_mensalidade.id)
      )
      RETURNING id INTO v_estorno_id;
    END IF;
  END LOOP;

  UPDATE public.pagamentos
  SET
    status='voided',
    updated_at=now(),
    meta=COALESCE(meta,'{}'::jsonb) ||
      jsonb_build_object(
        'reversao',
        jsonb_build_object(
          'reversao_id',v_reversao.id,
          'motivo',v_motivo,
          'actor_id',v_actor_id,
          'reversed_at',now(),
          'idempotency_key',v_idem
        )
      )
  WHERE id=v_pagamento.id;

  INSERT INTO public.audit_logs (
    escola_id,actor_id,action,entity,entity_id,portal,details,before,after
  )
  VALUES (
    v_pagamento.escola_id,
    v_actor_id,
    'PAGAMENTO_REVERTIDO',
    'pagamentos',
    v_pagamento.id::text,
    'financeiro',
    jsonb_build_object(
      'reversao_id',v_reversao.id,
      'motivo',v_motivo,
      'valor_revertido',v_pagamento.valor_pago
    ),
    jsonb_build_object(
      'status',v_pagamento.status,
      'settled_at',v_pagamento.settled_at,
      'settled_by',v_pagamento.settled_by
    ),
    jsonb_build_object(
      'status','voided',
      'reversao_id',v_reversao.id
    )
  );

  RETURN jsonb_build_object(
    'ok',true,
    'idempotent',false,
    'pagamento_id',v_pagamento.id,
    'reversao_id',v_reversao.id,
    'status','voided'
  );
END;
$function$;
CREATE OR REPLACE FUNCTION internal.revoke_operational_receipts_on_reversal()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v_actor uuid:=public.safe_auth_uid();
BEGIN
  WITH revoked AS (
    UPDATE public.documentos_emitidos d
       SET revoked_at=clock_timestamp(), revoked_by=v_actor
     WHERE d.escola_id=NEW.escola_id AND d.aluno_id=NEW.aluno_id
       AND d.tipo='recibo' AND d.revoked_at IS NULL
       AND (
         d.dados_snapshot->>'pagamento_id'=NEW.id::text
         OR (d.dados_snapshot->'pagamentos_ids') ? NEW.id::text
         OR d.idempotency_key='pagamento_recibo:'||NEW.id::text
         OR (
           d.dados_snapshot->>'pagamento_id' IS NULL
           AND NOT (d.dados_snapshot ? 'pagamentos_ids')
           AND d.mensalidade_id IS NOT NULL
           -- A later payment cannot have backed this historical snapshot.
           AND d.created_at>=COALESCE(OLD.settled_at,OLD.created_at)
           AND (d.mensalidade_id=NEW.mensalidade_id OR EXISTS (
             SELECT 1 FROM public.financeiro_pagamento_alocacoes a
             WHERE a.escola_id=NEW.escola_id AND a.pagamento_id=NEW.id
               AND a.mensalidade_id=d.mensalidade_id AND a.natureza='aplicacao'
           ))
         )
       )
     RETURNING d.id,d.escola_id,d.revoked_at
  )
  INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details,before,after)
  SELECT escola_id,v_actor,'RECIBO_OPERACIONAL_REVOGADO','documentos_emitidos',id::text,'financeiro',
    jsonb_build_object('pagamento_id',NEW.id,'motivo',NEW.meta->'reversao'->>'motivo'),
    jsonb_build_object('revoked_at',NULL),jsonb_build_object('revoked_at',revoked_at)
  FROM revoked;
  RETURN NEW;
END;
$function$;
CREATE VIEW public.vw_mensalidades_operacional_status_ano_ativo WITH (security_invoker=true) AS
 SELECT al.escola_id,
    scoped.status_operacional,
    (sum(scoped.total))::integer AS total
   FROM (anos_letivos al
     CROSS JOIN LATERAL ( SELECT
                CASE
                    WHEN (COALESCE(m.status, ''::text) = ANY (ARRAY['pago'::text, 'pago_parcial'::text])) THEN 'pago'::text
                    WHEN ((COALESCE(m.status, ''::text) = ANY (ARRAY['pendente'::text, 'parcial'::text, 'atrasado'::text])) AND (m.data_vencimento < CURRENT_DATE)) THEN 'inadimplente'::text
                    WHEN (COALESCE(m.status, ''::text) = ANY (ARRAY['pendente'::text, 'parcial'::text, 'atrasado'::text])) THEN 'pendente'::text
                    ELSE 'outros'::text
                END AS status_operacional,
            count(*) AS total
           FROM mensalidades m
          WHERE ((m.escola_id = al.escola_id) AND (m.ano_letivo = (al.ano)::text))
          GROUP BY
                CASE
                    WHEN (COALESCE(m.status, ''::text) = ANY (ARRAY['pago'::text, 'pago_parcial'::text])) THEN 'pago'::text
                    WHEN ((COALESCE(m.status, ''::text) = ANY (ARRAY['pendente'::text, 'parcial'::text, 'atrasado'::text])) AND (m.data_vencimento < CURRENT_DATE)) THEN 'inadimplente'::text
                    WHEN (COALESCE(m.status, ''::text) = ANY (ARRAY['pendente'::text, 'parcial'::text, 'atrasado'::text])) THEN 'pendente'::text
                    ELSE 'outros'::text
                END) scoped)
  WHERE (al.ativo = true)
  GROUP BY al.escola_id, scoped.status_operacional;
REVOKE ALL ON FUNCTION public.emitir_recibo(uuid) FROM PUBLIC; GRANT EXECUTE ON FUNCTION public.emitir_recibo(uuid) TO authenticated;
CREATE TRIGGER trg_pagamentos_partial_requires_source BEFORE INSERT OR UPDATE OF status ON public.pagamentos FOR EACH ROW EXECUTE FUNCTION public.financeiro_require_source_for_partial_settlement();
CREATE TRIGGER trg_revoke_operational_receipts_on_reversal AFTER UPDATE OF status ON public.pagamentos FOR EACH ROW WHEN (NEW.status='voided' AND OLD.status IN ('settled','concluido','pago')) EXECUTE FUNCTION internal.revoke_operational_receipts_on_reversal();

-- Escola sem documentos fiscais (1) e escola que os emite (2); um aluno em cada, com três propinas.
INSERT INTO public.escolas VALUES('20000000-0000-4000-8000-000000000001','Escola A'),('20000000-0000-4000-8000-000000000002','Escola B');
INSERT INTO public.fiscal_escola_bindings(id,escola_id,empresa_id,is_primary,effective_from,fiscal_enabled) VALUES
 (gen_random_uuid(),'20000000-0000-4000-8000-000000000001',gen_random_uuid(),true,'2026-01-01',false),
 (gen_random_uuid(),'20000000-0000-4000-8000-000000000002',gen_random_uuid(),true,'2026-01-01',true);
INSERT INTO public.profiles SELECT '10000000-0000-4000-8000-000000000001',id,id FROM public.escolas;
INSERT INTO public.anos_letivos(id,escola_id,ano,data_inicio,data_fim,ativo) SELECT gen_random_uuid(),id,2026,'2026-09-01','2027-07-31',true FROM public.escolas;
INSERT INTO public.turmas(id,escola_id,nome,ano_letivo) SELECT ('3'||substr(id::text,2))::uuid,id,'Turma A',2026 FROM public.escolas;
INSERT INTO public.alunos(id,escola_id,nome) SELECT ('4'||substr(id::text,2))::uuid,id,'Aluno de teste' FROM public.escolas;
INSERT INTO public.matriculas(id,escola_id,aluno_id,turma_id,ano_letivo,status) SELECT ('5'||substr(id::text,2))::uuid,id,('4'||substr(id::text,2))::uuid,('3'||substr(id::text,2))::uuid,2026,'ativo' FROM public.escolas;
INSERT INTO public.mensalidades(id,escola_id,aluno_id,matricula_id,turma_id,ano_letivo,ano_referencia,mes_referencia,valor,valor_previsto,data_vencimento,status)
 SELECT (mes::text||'0'||substr(e.id::text,3))::uuid,e.id,('4'||substr(e.id::text,2))::uuid,('5'||substr(e.id::text,2))::uuid,('3'||substr(e.id::text,2))::uuid,'2026',2026,8+mes,10000,10000,make_date(2026,8+mes,5),'pendente'
 FROM public.escolas e,generate_series(1,3) mes;
