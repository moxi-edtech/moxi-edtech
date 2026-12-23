-- Incremental candidate only: operational receipt lifecycle, not fiscal documents.
-- Apply only after the existing operational batch SSOT contract. No historical replay,
-- no updates to old documents during installation. Preserve original snapshots/IDs.
BEGIN;
-- Guard the audited baseline rather than silently overwriting newer functions.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM (VALUES
      ('internal.issue_operational_batch_receipt(uuid,uuid)','37f5b5e43594f1ebf3efef7b82877fa7'),
      ('public._emitir_recibo_operacional_internal(uuid)','aa6fab84f87ba0642450f68ff911bc99'),
      ('public._emitir_recibo_servicos_operacional_internal(uuid)','853b80a6e03aa6056388a040c3381d00'),
      ('public.emitir_recibo_system(uuid)','6a05ab6ffb9f9c6bbb6a03f9d84f8be1'),
      ('public.public_get_documento_by_token(uuid,text)','0b3b58d2d374ef673196e14f4512d7bc')
    ) v(signature,expected)
    LEFT JOIN pg_proc p ON p.oid=to_regprocedure(v.signature)
    WHERE md5(p.prosrc) IS DISTINCT FROM v.expected
  ) THEN RAISE EXCEPTION 'RECEIPT_REVERSAL_BASELINE_CHANGED'; END IF;
END;
$$;
CREATE UNIQUE INDEX uq_documentos_recibo_activo_por_mensalidade
  ON public.documentos_emitidos(mensalidade_id)
  WHERE tipo='recibo' AND mensalidade_id IS NOT NULL AND revoked_at IS NULL;
DROP INDEX public.uq_documentos_recibo_por_mensalidade;
ALTER INDEX public.uq_documentos_recibo_activo_por_mensalidade RENAME TO uq_documentos_recibo_por_mensalidade;

-- A receipt describes the settlement, not just its current balance. Revoking
-- the supporting payment revokes the issued document in that same transaction.
-- This invariant belongs to the actual status transition, including canonical
-- allocation-based reversals. Caller retains existing ACL and fiscal guards.
CREATE OR REPLACE FUNCTION internal.revoke_operational_receipts_on_reversal()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER
SET search_path=pg_catalog,public AS $$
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
$$;
REVOKE ALL ON FUNCTION internal.revoke_operational_receipts_on_reversal() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS trg_revoke_operational_receipts_on_reversal ON public.pagamentos;
CREATE TRIGGER trg_revoke_operational_receipts_on_reversal
AFTER UPDATE OF status ON public.pagamentos
FOR EACH ROW WHEN (NEW.status='voided' AND OLD.status IN ('settled','concluido','pago'))
EXECUTE FUNCTION internal.revoke_operational_receipts_on_reversal();

CREATE OR REPLACE FUNCTION internal.issue_operational_batch_receipt(p_payment_id uuid,p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public
AS $$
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
$$;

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
  SELECT public.next_documento_numero(v_pagamento.escola_id) INTO v_numero;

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

  INSERT INTO public.documentos_emitidos (
    escola_id, aluno_id, numero_sequencial, tipo, dados_snapshot, created_by, hash_validacao
  ) VALUES (
    v_pagamento.escola_id, v_pagamento.aluno_id, v_numero, 'recibo', v_snapshot, v_user_id, v_hash
  )
  RETURNING id, public_id, created_at INTO v_doc;

  RETURN jsonb_build_object('ok', true, 'doc_id', v_doc.id, 'public_id', v_doc.public_id, 'emitido_em', v_doc.created_at);
END;
$function$;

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

  -- Verificar se já existe recibo
  SELECT id, public_id, created_at INTO v_doc
  FROM public.documentos_emitidos
  WHERE tipo='recibo' AND mensalidade_id=p_mensalidade_id
    AND escola_id=v_m.escola_id AND aluno_id=v_m.aluno_id AND revoked_at IS NULL LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object('ok', true, 'doc_id', v_doc.id, 'public_id', v_doc.public_id, 'emitido_em', v_doc.created_at);
  END IF;

  -- Buscar dados do Aluno
  SELECT nome, bi_numero INTO v_aluno FROM public.alunos WHERE id = v_m.aluno_id;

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

  -- Inserir Documento Emitido com Snapshot enriquecido
  INSERT INTO public.documentos_emitidos (
    escola_id, aluno_id, mensalidade_id, tipo, dados_snapshot, created_by, hash_validacao
  ) VALUES (
    v_m.escola_id, v_m.aluno_id, v_m.id, 'recibo',
    jsonb_build_object(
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

  -- 3. Idempotência: Verificar se já existe recibo
  SELECT id, public_id, created_at INTO v_doc
  FROM public.documentos_emitidos
  WHERE tipo='recibo' AND mensalidade_id=p_mensalidade_id
    AND escola_id=v_m.escola_id AND aluno_id=v_m.aluno_id AND revoked_at IS NULL LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object('ok', true, 'doc_id', v_doc.id, 'public_id', v_doc.public_id, 'emitido_em', v_doc.created_at);
  END IF;

  -- 4. Buscar dados do Aluno
  SELECT nome, bi_numero INTO v_aluno FROM public.alunos WHERE id = v_m.aluno_id;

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

-- The QR validation route uses this token RPC, not verificar_documento_publico.
CREATE OR REPLACE FUNCTION public.public_get_documento_by_token(
  p_public_id uuid,
  p_hash text
)
RETURNS TABLE(
  id uuid,
  escola_id uuid,
  tipo text,
  emitted_at timestamp with time zone,
  payload jsonb
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_public_id IS NULL THEN
    RAISE EXCEPTION 'invalid token';
  END IF;
  IF p_hash IS NULL OR length(p_hash) < 16 THEN
    RAISE EXCEPTION 'invalid token';
  END IF;

  RETURN QUERY
  SELECT
    de.id,
    de.escola_id,
    de.tipo::text,
    de.created_at AS emitted_at,
    CASE
      WHEN de.dados_snapshot ? 'escola_nome' THEN de.dados_snapshot
      ELSE jsonb_set(de.dados_snapshot, '{escola_nome}', to_jsonb(e.nome), true)
    END AS payload
  FROM public.documentos_emitidos de
  LEFT JOIN public.escolas e ON e.id = de.escola_id
  WHERE de.public_id = p_public_id
    AND de.hash_validacao = p_hash
    AND de.revoked_at IS NULL
  LIMIT 1;
END;
$$;

COMMIT;
