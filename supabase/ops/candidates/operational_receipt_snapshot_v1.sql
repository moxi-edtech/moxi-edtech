-- QA candidate: complete the operational receipt at the canonical INSERT, not via Worker service_role.
-- Existing fiscal documents and historic operational snapshots stay untouched.
-- No data correction/replay. Install only against the audited receipt/reversal baseline.
BEGIN;
DO $guard$
BEGIN
 IF EXISTS (SELECT 1 FROM (VALUES
   ('internal.issue_operational_batch_receipt(uuid,uuid)','69ae8ba6803ea873306c6155d4fc9a52'),
   ('internal.operational_batch_payment_for_month(uuid,uuid,uuid)','fad88fcd1d6cfd009b4eeae1ced76f3b'),
   ('internal.operational_receipt_batch_contract(uuid)','dcaa7242c71afe7bdfe02cef85e49129'),
   ('internal.revoke_operational_receipts_on_reversal()','3a878ca4829e9a673279d36ef1c501bc'),
   ('public._emitir_recibo_operacional_internal(uuid)','b797b4c9db8bf0573e8b2f4e73a94dde'),
   ('public._emitir_recibo_servicos_operacional_internal(uuid)','ee7d84a9847fce8e428f2e5315839731'),
   ('public.emitir_recibo(uuid)','c044fbcd779c11d92b97af8fed8f5b3f'),
   ('public.emitir_recibo_servicos(uuid)','b8d992cb38d847a7532d6badd57d409c'),
   ('public.emitir_recibo_system(uuid)','58c43ee1b8071815a4ad0715fe727b04')
 ) v(signature,expected) LEFT JOIN pg_catalog.pg_proc p ON p.oid=to_regprocedure(v.signature)
 WHERE md5(p.prosrc) IS DISTINCT FROM v.expected) THEN
   RAISE EXCEPTION 'OPERATIONAL_RECEIPT_SNAPSHOT_BASELINE_CHANGED';
 END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid='public.pagamentos'::regclass
   AND tgname='trg_revoke_operational_receipts_on_reversal' AND NOT tgisinternal AND tgenabled IN ('O','A')) THEN
   RAISE EXCEPTION 'OPERATIONAL_RECEIPT_REVERSAL_REQUIRED';
 END IF;
END;
$guard$;

-- Read the settled money behind this monthly debt. Canonical allocations take
-- precedence over the legacy direct mensalidade_id; count each payment once.
-- The caller already holds the monthly debt lock; do not acquire payment locks
-- in reverse order versus reversal. No caller-provided amounts or descriptions.
CREATE OR REPLACE FUNCTION internal.operational_month_receipt_evidence_v1(p_month uuid,p_school uuid,p_student uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER
SET search_path=pg_catalog,public AS $sql$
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
$sql$;
REVOKE ALL ON FUNCTION internal.operational_month_receipt_evidence_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Receipt snapshot validation: reject malformed or non-reconciled items without
-- mutating history. Accept legacy item keys from canonical batch/service flows.
CREATE OR REPLACE FUNCTION internal.operational_receipt_items_complete_v1(p_snapshot jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $fn$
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
$fn$;
REVOKE ALL ON FUNCTION internal.operational_receipt_items_complete_v1(jsonb) FROM PUBLIC,anon,authenticated,service_role;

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

CREATE OR REPLACE FUNCTION public._emitir_recibo_servicos_operacional_internal(p_pagamento_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_pagamento record;
  v_aluno record;
  v_turma record;
  v_doc record;
  v_hash text;
  v_numero bigint;
  v_snapshot jsonb;
BEGIN
  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'UNAUTHENTICATED');
  END IF;

  SELECT p.* INTO v_pagamento
  FROM public.pagamentos p
  WHERE p.id = p_pagamento_id
    AND p.mensalidade_id IS NULL
    AND p.status IN ('settled', 'concluido');

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Pagamento de serviço não encontrado ou ainda não liquidado');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.user_id = v_user_id
      AND (p.escola_id = v_pagamento.escola_id OR p.current_escola_id = v_pagamento.escola_id)
  ) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'FORBIDDEN');
  END IF;

  IF nullif(v_pagamento.meta->>'batch_idempotency_key','') IS NOT NULL THEN
    RETURN internal.issue_operational_batch_receipt(v_pagamento.id,v_user_id);
  END IF;

  -- Non-batch receipts share the payment lock with the canonical reversal.
  SELECT p.* INTO v_pagamento FROM public.pagamentos p
    WHERE p.id=p_pagamento_id AND p.mensalidade_id IS NULL
      AND p.status IN ('settled','concluido') FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok',false,'erro','Pagamento de serviço não liquidado');
  END IF;
  SELECT id, public_id, created_at INTO v_doc
  FROM public.documentos_emitidos
  WHERE tipo = 'recibo'
    AND escola_id = v_pagamento.escola_id
    AND aluno_id=v_pagamento.aluno_id AND revoked_at IS NULL
    AND (dados_snapshot->>'pagamento_id') = p_pagamento_id::text
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object('ok', true, 'doc_id', v_doc.id, 'public_id', v_doc.public_id, 'emitido_em', v_doc.created_at);
  END IF;

  SELECT nome, bi_numero INTO v_aluno
  FROM public.alunos
  WHERE id = v_pagamento.aluno_id;

  -- O ano do checkout validado é preferencial; pagamentos antigos sem esse
  -- metadado usam o ano letivo ativo da escola. Nunca ordenar pela alteração
  -- mais recente: uma reconciliação pode atualizar a matrícula concluída.
  -- Sem matrícula ativa desse ano, não inventar a classe de outro ano.
  SELECT t.nome AS turma_nome, cl.nome AS classe_nome, c.nome AS curso_nome
  INTO v_turma
  FROM public.matriculas m
  JOIN public.turmas t
    ON t.id = m.turma_id
   AND t.escola_id = v_pagamento.escola_id
   AND t.ano_letivo = m.ano_letivo
  LEFT JOIN public.classes cl
    ON cl.id = t.classe_id AND cl.escola_id = v_pagamento.escola_id
  LEFT JOIN public.cursos c
    ON c.id = t.curso_id AND c.escola_id = v_pagamento.escola_id
  WHERE m.aluno_id = v_pagamento.aluno_id
    AND m.escola_id = v_pagamento.escola_id
    AND m.status IN ('ativo', 'ativa')
    AND m.ano_letivo = COALESCE(
      (
        SELECT al.ano
        FROM public.anos_letivos al
        WHERE al.escola_id = v_pagamento.escola_id
          AND al.id::text = v_pagamento.meta->>'ano_letivo_id'
        LIMIT 1
      ),
      (
        SELECT al.ano
        FROM public.anos_letivos al
        WHERE al.escola_id = v_pagamento.escola_id
          AND al.ativo IS TRUE
        ORDER BY al.data_inicio DESC, al.id DESC
        LIMIT 1
      )
    )
  ORDER BY m.created_at DESC, m.id DESC
  LIMIT 1;

  v_hash := encode(sha256((random()::text || p_pagamento_id::text)::bytea), 'hex');
  v_snapshot := jsonb_build_object(
    'tipo_comprovativo', CASE
      WHEN lower(COALESCE(v_pagamento.meta->>'tipo_comprovativo', '')) LIKE '%confirm%'
        OR lower(COALESCE(v_pagamento.meta->>'origem', '')) LIKE '%rematric%'
      THEN 'confirmacao' ELSE 'pagamento' END,
    'pagamento_id', v_pagamento.id,
    'aluno_id', v_pagamento.aluno_id,
    'escola_nome', (SELECT e.nome FROM public.escolas e WHERE e.id=v_pagamento.escola_id),
    'aluno_nome', v_aluno.nome,
    'aluno_bi', v_aluno.bi_numero,
    'turma_nome', v_turma.turma_nome,
    'classe_nome', v_turma.classe_nome,
    'curso_nome', v_turma.curso_nome,
    'referencia', COALESCE(v_pagamento.meta->>'referencia', v_pagamento.meta->>'descricao_item', 'Serviços escolares'),
    'itens_pagamento', COALESCE(v_pagamento.meta->'itens_pagamento', v_pagamento.meta->'itens', jsonb_build_array(jsonb_build_object('descricao', COALESCE(v_pagamento.meta->>'descricao_item', 'Serviço escolar'), 'valor', v_pagamento.valor_pago))),
    'valor_pago', v_pagamento.valor_pago,
    'data_pagamento', v_pagamento.data_pagamento,
    'metodo', COALESCE(v_pagamento.metodo, v_pagamento.metodo_pagamento),
    'numero_sequencial', v_numero,
    'hash_validacao', v_hash
  );

  IF NOT internal.operational_receipt_items_complete_v1(v_snapshot) THEN
    RETURN jsonb_build_object('ok',false,'erro','RECEIPT_SERVICE_ITEMS_MISMATCH');
  END IF;
  SELECT public.next_documento_numero(v_pagamento.escola_id) INTO v_numero;
  v_snapshot:=v_snapshot || jsonb_build_object('numero_sequencial',v_numero);

  INSERT INTO public.documentos_emitidos (
    escola_id, aluno_id, numero_sequencial, tipo, dados_snapshot, created_by, hash_validacao
  ) VALUES (
    v_pagamento.escola_id, v_pagamento.aluno_id, v_numero, 'recibo', v_snapshot, v_user_id, v_hash
  )
  RETURNING id, public_id, created_at INTO v_doc;

  RETURN jsonb_build_object('ok', true, 'doc_id', v_doc.id, 'public_id', v_doc.public_id, 'emitido_em', v_doc.created_at);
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

CREATE OR REPLACE FUNCTION public.emitir_recibo_servicos(p_pagamento_id uuid)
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
  SELECT p.escola_id,p.aluno_id
  INTO v_escola_id,v_aluno_id
  FROM public.pagamentos p
  WHERE p.id = p_pagamento_id;

  IF v_escola_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Pagamento não encontrado');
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

  v_result:=public._emitir_recibo_servicos_operacional_internal(p_pagamento_id);
  IF v_result->'ok' IS DISTINCT FROM 'true'::jsonb THEN RETURN v_result; END IF;
  -- Only a persisted, active, reconciled receipt for this school/student and
  -- its own financial event can be advertised as successfully issued.
  SELECT * INTO v_doc FROM public.documentos_emitidos d
   WHERE d.id=(v_result->>'doc_id')::uuid AND d.escola_id=v_escola_id AND d.aluno_id=v_aluno_id
     AND d.tipo='recibo' AND d.revoked_at IS NULL;
  IF NOT FOUND OR NOT internal.operational_receipt_items_complete_v1(v_doc.dados_snapshot) THEN
    RETURN jsonb_build_object('ok',false,'erro','RECIBO_HISTORICO_REQUER_REVISAO');
  END IF;
  IF NOT coalesce(v_doc.dados_snapshot->>'pagamento_id'=p_pagamento_id::text
      OR (v_doc.dados_snapshot->'pagamentos_ids') ? p_pagamento_id::text,false) THEN
    RETURN jsonb_build_object('ok',false,'erro','RECEIPT_EVENT_SCOPE_MISMATCH');
  END IF;
  RETURN v_result || jsonb_build_object('snapshot_complete',true);
END;
$function$;

-- Keep ACL unchanged: private helpers remain callable only by owner; public
-- authenticated wrappers keep their original scoped role checks. No table grants.
COMMIT;
