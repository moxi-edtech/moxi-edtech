BEGIN;
SET LOCAL lock_timeout='5s';
-- Receber parte de uma propina: o que falta continua por pagar e cada parte tem o seu recibo.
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
  v_fiscal boolean;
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
    -- Só exige factura prévia a quem emite documentos fiscais, ou a uma propina que já tem um.
    v_fiscal := v_m.fiscal_documento_id IS NOT NULL OR EXISTS (
      SELECT 1 FROM public.fiscal_escola_bindings b
      WHERE b.escola_id=NEW.escola_id AND b.fiscal_enabled
        AND b.effective_from<=CURRENT_DATE AND (b.effective_to IS NULL OR b.effective_to>=CURRENT_DATE)
    );
    IF NOT v_fiscal THEN RETURN NEW; END IF;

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

-- NULL quando a propina foi paga de uma só vez: o recibo é o de sempre.
CREATE FUNCTION internal.recibo_parcela_propina_v1(p_mensalidade_id uuid,p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path TO 'pg_catalog','public'
AS $$
DECLARE m public.mensalidades%ROWTYPE; u public.pagamentos%ROWTYPE; p record; d public.documentos_emitidos%ROWTYPE;
 v_provas jsonb; v_aluno record; v_turma record; v_previsto numeric; v_pago numeric:=0; v_falta numeric; v_hash text; v_num bigint; v_mes text;
BEGIN
 SELECT * INTO m FROM public.mensalidades WHERE id=p_mensalidade_id;
 IF NOT FOUND OR m.status NOT IN ('pago','pago_parcial') THEN RETURN NULL; END IF;
 SELECT * INTO u FROM public.pagamentos x WHERE x.escola_id=m.escola_id AND x.aluno_id=m.aluno_id AND x.mensalidade_id=m.id AND x.status='settled'
  ORDER BY coalesce(x.settled_at,x.created_at) DESC,x.created_at DESC,x.id DESC LIMIT 1;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF m.status='pago' AND NOT EXISTS(SELECT 1 FROM public.pagamentos x WHERE x.escola_id=m.escola_id AND x.mensalidade_id=m.id AND x.status='settled' AND x.id<>u.id)
  AND NOT EXISTS(SELECT 1 FROM public.documentos_emitidos x WHERE x.escola_id=m.escola_id AND x.idempotency_key='pagamento_recibo:'||u.id::text AND x.revoked_at IS NULL)
 THEN RETURN NULL; END IF;
 -- Um recibo antigo do mês inteiro não diz que pagamentos cobre: trata-o o caminho de sempre, sem emitir outro por cima.
 IF EXISTS(SELECT 1 FROM public.documentos_emitidos x WHERE x.escola_id=m.escola_id AND x.mensalidade_id=m.id AND x.tipo='recibo' AND x.revoked_at IS NULL
  AND NOT coalesce(x.dados_snapshot ?| ARRAY['pagamento_id','pagamentos_ids'],false)) THEN RETURN NULL; END IF;
 IF EXISTS(SELECT 1 FROM public.matricula_reclassificacoes r WHERE r.escola_id=m.escola_id AND r.aluno_id=m.aluno_id AND r.status='aguardando_destino') THEN
  RETURN jsonb_build_object('ok',false,'erro','MATRICULA_AGUARDANDO_RECLASSIFICACAO','mensagem','Aluno aguarda definição de destino académico');
 END IF;
 -- Vários meses no mesmo recebimento: um só recibo. Vem antes do bloqueio da propina para manter a ordem dos bloqueios.
 IF nullif(u.meta->>'batch_idempotency_key','') IS NOT NULL THEN RETURN internal.issue_operational_batch_receipt(u.id,p_actor); END IF;

 SELECT * INTO m FROM public.mensalidades WHERE id=p_mensalidade_id FOR UPDATE;
 v_provas:=internal.operational_month_receipt_evidence_v1(m.id,m.escola_id,m.aluno_id);
 IF v_provas->>'invalid'='true' OR NOT (v_provas->'ids') ? u.id::text OR m.valor_pago_total<=0
  OR (v_provas->>'total')::numeric IS DISTINCT FROM m.valor_pago_total
 THEN RETURN jsonb_build_object('ok',false,'erro','RECEIPT_PAYMENT_EVIDENCE_MISMATCH'); END IF;

 SELECT a.nome,a.bi_numero INTO v_aluno FROM public.alunos a WHERE a.id=m.aluno_id AND a.escola_id=m.escola_id;
 SELECT t.nome turma_nome,t.turno,cl.nome classe_nome,c.nome curso_nome INTO v_turma
 FROM public.matriculas mt JOIN public.turmas t ON t.id=mt.turma_id AND t.escola_id=m.escola_id AND t.ano_letivo=mt.ano_letivo
 LEFT JOIN public.classes cl ON cl.id=t.classe_id AND cl.escola_id=m.escola_id
 LEFT JOIN public.cursos c ON c.id=t.curso_id AND c.escola_id=m.escola_id
 WHERE mt.id=m.matricula_id AND mt.aluno_id=m.aluno_id AND mt.escola_id=m.escola_id AND mt.ano_letivo::text=m.ano_letivo;
 v_previsto:=round(coalesce(m.valor_previsto,m.valor,0),2);
 v_mes:=to_char(make_date(m.ano_referencia,m.mes_referencia,1),'MM/YYYY');

 -- Passa por todas as partes, da mais antiga à mais recente: uma que tenha ficado sem recibo recebe-o agora.
 FOR p IN SELECT x.*,round(x.valor_pago,2) parte FROM public.pagamentos x
  WHERE x.escola_id=m.escola_id AND x.aluno_id=m.aluno_id AND x.mensalidade_id=m.id AND x.status='settled'
  ORDER BY coalesce(x.settled_at,x.created_at),x.created_at,x.id
 LOOP
  v_pago:=v_pago+p.parte; v_falta:=greatest(v_previsto-v_pago,0);
  SELECT * INTO d FROM public.documentos_emitidos x WHERE x.escola_id=m.escola_id AND x.aluno_id=m.aluno_id AND x.tipo='recibo' AND x.revoked_at IS NULL
   AND (x.dados_snapshot->>'pagamento_id'=p.id::text OR (x.dados_snapshot->'pagamentos_ids') ? p.id::text) ORDER BY x.created_at DESC LIMIT 1;
  IF FOUND OR nullif(p.meta->>'batch_idempotency_key','') IS NOT NULL THEN CONTINUE; END IF;
  v_hash:=encode(sha256(convert_to(gen_random_uuid()::text||p.id::text,'UTF8')),'hex');
  v_num:=public.next_documento_numero(m.escola_id);
  INSERT INTO public.documentos_emitidos(escola_id,aluno_id,numero_sequencial,tipo,idempotency_key,dados_snapshot,created_by,hash_validacao)
  VALUES(m.escola_id,m.aluno_id,v_num,'recibo','pagamento_recibo:'||p.id::text,jsonb_build_object(
   'numero_sequencial',v_num,'mensalidade_id',m.id,'pagamento_id',p.id,'pagamentos_ids',jsonb_build_array(p.id),'aluno_id',m.aluno_id,
   'escola_nome',(SELECT e.nome FROM public.escolas e WHERE e.id=m.escola_id),'aluno_nome',v_aluno.nome,'aluno_bi',v_aluno.bi_numero,
   'turma_nome',v_turma.turma_nome,'turma_turno',v_turma.turno,'classe_nome',v_turma.classe_nome,'curso_nome',v_turma.curso_nome,
   'referencia',to_char(make_date(m.ano_referencia,m.mes_referencia,1),'TMMon/YYYY'),'tipo_comprovativo','pagamento',
   'itens_pagamento',jsonb_build_array(jsonb_build_object('tipo','mensalidade','id',m.id,'valor',p.parte,
    'descricao','Propina - '||v_mes||CASE WHEN v_falta>0 THEN ' (parte)' WHEN v_pago>p.parte THEN ' (restante)' ELSE '' END)),
   'valor_pago',p.parte,'valor_propina',v_previsto,'em_falta',v_falta,
   'data_pagamento',p.data_pagamento,'metodo',coalesce(p.metodo_pagamento,p.metodo),'hash_validacao',v_hash),p_actor,v_hash)
  RETURNING * INTO d;
  INSERT INTO public.outbox_events(escola_id,event_type,dedupe_key,idempotency_key,payload,tenant_scope)
  VALUES(m.escola_id,'pagamento.registado','recibo:'||d.id::text,'recibo:'||d.id::text,jsonb_build_object('doc_id',d.id,'public_id',d.public_id,
   'valor',p.parte,'nome',v_aluno.nome,'mes',to_char(make_date(m.ano_referencia,m.mes_referencia,1),'TMMon/YYYY')),'escola:'||m.escola_id::text)
  ON CONFLICT DO NOTHING;
 END LOOP;
 -- A última volta é a do pagamento mais recente.
 RETURN jsonb_build_object('ok',true,'doc_id',d.id,'public_id',d.public_id,'emitido_em',d.created_at);
END; $$;
REVOKE ALL ON FUNCTION internal.recibo_parcela_propina_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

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

  -- Uma propina paga em partes tem um recibo por cada parte recebida.
  v_result:=internal.recibo_parcela_propina_v1(p_mensalidade_id,auth.uid());
  IF v_result IS NULL THEN v_result:=public._emitir_recibo_operacional_internal(p_mensalidade_id); END IF;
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

-- Estas funções só mudam numa linha; se o texto instalado não for o esperado, a migração pára.
DO $mudancas$
DECLARE r record; v_def text;
BEGIN
 FOR r IN SELECT * FROM (VALUES
  -- O recibo do lote não fica preso a um mês que ainda tem parte por pagar.
  ('internal.issue_operational_batch_receipt(uuid,uuid)','VALUES(p.escola_id,p.aluno_id,p.mensalidade_id,v_num,',
   'VALUES(p.escola_id,p.aluno_id,(SELECT mm.id FROM public.mensalidades mm WHERE mm.id=p.mensalidade_id AND mm.status=''pago''),v_num,'),
  ('public.emitir_recibo_system(uuid)','  -- 2. Verificar status de pagamento
','  v_evidence:=internal.recibo_parcela_propina_v1(p_mensalidade_id,NULL);
  IF v_evidence IS NOT NULL THEN RETURN v_evidence; END IF;
  -- 2. Verificar status de pagamento
'),
  -- Uma propina paga só em parte continua a ser dívida.
  ('public.aluno_confirmar_rematricula(uuid)','men.status IN (''pendente'', ''atrasado'')','men.status IN (''pendente'', ''atrasado'', ''parcial'', ''pago_parcial'')'),
  ('public.conciliar_transacoes_auto_match(uuid,uuid)','          ''valor'', valor
','          ''valor'', COALESCE(valor_previsto, valor, 0) - COALESCE(valor_pago_total, 0)
'),
  ('public.conciliar_transacoes_auto_match(uuid,uuid)','          AND status = ''pendente'';','          AND status IN (''pendente'', ''atrasado'', ''parcial'', ''pago_parcial'');')
 ) x(funcao,antes,depois) LOOP
  v_def:=pg_get_functiondef(r.funcao::regprocedure);
  IF (length(v_def)-length(replace(v_def,r.antes,'')))/length(r.antes)<>1 THEN RAISE EXCEPTION 'FUNCAO_INESPERADA %',r.funcao; END IF;
  EXECUTE replace(v_def,r.antes,r.depois);
 END LOOP;
END; $mudancas$;

CREATE OR REPLACE VIEW public.vw_mensalidades_operacional_status_ano_ativo WITH (security_invoker=true) AS
 SELECT al.escola_id,
    scoped.status_operacional,
    (sum(scoped.total))::integer AS total
   FROM (anos_letivos al
     CROSS JOIN LATERAL ( SELECT
                CASE
                    WHEN (COALESCE(m.status, ''::text) = ANY (ARRAY['pago'::text])) THEN 'pago'::text
                    WHEN ((COALESCE(m.status, ''::text) = ANY (ARRAY['pendente'::text, 'parcial'::text, 'pago_parcial'::text, 'atrasado'::text])) AND (m.data_vencimento < CURRENT_DATE)) THEN 'inadimplente'::text
                    WHEN (COALESCE(m.status, ''::text) = ANY (ARRAY['pendente'::text, 'parcial'::text, 'pago_parcial'::text, 'atrasado'::text])) THEN 'pendente'::text
                    ELSE 'outros'::text
                END AS status_operacional,
            count(*) AS total
           FROM mensalidades m
          WHERE ((m.escola_id = al.escola_id) AND (m.ano_letivo = (al.ano)::text))
          GROUP BY
                CASE
                    WHEN (COALESCE(m.status, ''::text) = ANY (ARRAY['pago'::text])) THEN 'pago'::text
                    WHEN ((COALESCE(m.status, ''::text) = ANY (ARRAY['pendente'::text, 'parcial'::text, 'pago_parcial'::text, 'atrasado'::text])) AND (m.data_vencimento < CURRENT_DATE)) THEN 'inadimplente'::text
                    WHEN (COALESCE(m.status, ''::text) = ANY (ARRAY['pendente'::text, 'parcial'::text, 'pago_parcial'::text, 'atrasado'::text])) THEN 'pendente'::text
                    ELSE 'outros'::text
                END) scoped)
  WHERE (al.ativo = true)
  GROUP BY al.escola_id, scoped.status_operacional;
COMMIT;
