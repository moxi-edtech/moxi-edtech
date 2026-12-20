BEGIN;

-- Read model: a receipt operation, not one row per obligation. The existing
-- RLS-aware view remains unchanged for compatibility.
CREATE VIEW public.vw_recebimentos_manuais
WITH (security_invoker = true) AS
WITH raw AS (
  SELECT DISTINCT ON (q.escola_id, q.pagamento_id)
    q.*,
    CASE WHEN m.ano_referencia IS NOT NULL AND m.mes_referencia IS NOT NULL THEN m.ano_referencia::text||'-'||lpad(m.mes_referencia::text,2,'0') END AS competencia,
    CASE WHEN q.tipo_entidade='mensalidade'
      THEN COALESCE(NULLIF(p.meta->>'lote_id',''), q.pagamento_id::text)
      ELSE q.pagamento_id::text END AS operation_key,
    CASE WHEN q.tipo_entidade='mensalidade' THEN COALESCE(p.updated_at,q.created_at)
      ELSE COALESCE(pi.updated_at,q.created_at) END AS submitted_at
  FROM public.vw_pagamentos_pendentes q
  LEFT JOIN public.mensalidades m ON q.mensalidade_id=m.id AND q.escola_id=m.escola_id AND q.aluno_id=m.aluno_id
  LEFT JOIN public.pagamentos p ON q.tipo_entidade='mensalidade' AND p.id=q.pagamento_id AND p.escola_id=q.escola_id AND p.aluno_id=q.aluno_id
  LEFT JOIN public.pagamento_intents pi ON q.tipo_entidade='servico' AND pi.id=q.pagamento_id AND pi.escola_id=q.escola_id AND pi.aluno_id=q.aluno_id
  WHERE public.user_has_role_in_school(q.escola_id,ARRAY['secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin_escola','admin','staff_admin'])
  ORDER BY q.escola_id,q.pagamento_id,q.turma_codigo NULLS LAST
), grouped AS (
  SELECT raw.*,
    SUM(valor_esperado) OVER batch AS batch_expected,
    SUM(valor_enviado) OVER batch AS batch_sent,
    COUNT(*) OVER batch AS batch_size,
    ARRAY_AGG(pagamento_id) OVER batch AS batch_ids,
    ARRAY_AGG(competencia) FILTER(WHERE competencia IS NOT NULL) OVER batch AS competencias,
    MIN(submitted_at) OVER batch AS batch_submitted_at,
    ROW_NUMBER() OVER (PARTITION BY escola_id,aluno_id,tipo_entidade,operation_key ORDER BY pagamento_id) AS representative
  FROM raw
  WINDOW batch AS (PARTITION BY escola_id,aluno_id,tipo_entidade,operation_key)
)
SELECT pagamento_id,escola_id,mensalidade_id,aluno_id,aluno_nome,turma_codigo,
  batch_expected AS valor_esperado,batch_sent AS valor_enviado,comprovante_url,reference,metodo,
  batch_submitted_at AS created_at,mensagem_aluno,tipo_entidade,servico_codigo,servico_nome,
  estado_operacional,
  floor(extract(epoch FROM now()-batch_submitted_at)/3600)::integer AS idade_horas,
  CASE WHEN batch_submitted_at < now()-interval '48 hours' THEN 'urgente'
       WHEN batch_submitted_at < now()-interval '24 hours' THEN 'importante' ELSE 'normal' END AS prioridade,
  batch_ids AS pagamento_ids,batch_size::integer AS quantidade_itens,competencias,
  concat_ws(' ',aluno_nome,turma_codigo,reference,servico_nome,metodo) AS search_text
FROM grouped WHERE representative=1;
REVOKE ALL ON public.vw_recebimentos_manuais FROM PUBLIC,anon;
GRANT SELECT ON public.vw_recebimentos_manuais TO authenticated,service_role;
CREATE VIEW public.vw_recebimentos_manuais_resumo WITH (security_invoker=true) AS
SELECT escola_id,tipo_entidade,count(*)::integer AS quantidade,coalesce(sum(valor_enviado),0) AS total
FROM public.vw_recebimentos_manuais GROUP BY escola_id,tipo_entidade;
REVOKE ALL ON public.vw_recebimentos_manuais_resumo FROM PUBLIC,anon;
GRANT SELECT ON public.vw_recebimentos_manuais_resumo TO authenticated,service_role;

-- Keep the existing settlement implementation. Deterministic locking and
-- tenant/student-scoped batch membership avoid partial decisions across schools.
CREATE OR REPLACE FUNCTION public.validar_lote_pagamentos(p_pagamento_id uuid,p_aprovado boolean,p_mensagem_secretaria text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
DECLARE
  v_school uuid := public.current_tenant_escola_id();
  v_student uuid;
  v_lote text;
  v_proof text;
  v_row record;
  v_result jsonb;
  v_results jsonb := '[]'::jsonb;
  v_count integer := 0;
BEGIN
  IF public.safe_auth_uid() IS NULL OR v_school IS NULL OR NOT public.user_has_role_in_school(v_school,ARRAY['secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin_escola','admin','staff_admin']) THEN
    RAISE EXCEPTION 'AUTH: forbidden';
  END IF;
  SELECT aluno_id,NULLIF(meta->>'lote_id',''),evidence_url INTO v_student,v_lote,v_proof
  FROM public.pagamentos WHERE id=p_pagamento_id AND escola_id=v_school;
  IF FOUND THEN
    IF v_lote IS NOT NULL AND EXISTS (SELECT 1 FROM public.pagamentos WHERE escola_id=v_school AND aluno_id=v_student AND meta->>'lote_id'=v_lote AND evidence_url IS DISTINCT FROM v_proof) THEN
      RAISE EXCEPTION 'STATE: comprovativos divergentes no lote';
    END IF;
    FOR v_row IN
      SELECT id FROM public.pagamentos
      WHERE escola_id=v_school AND aluno_id=v_student
        AND (id=p_pagamento_id OR (v_lote IS NOT NULL AND meta->>'lote_id'=v_lote))
      ORDER BY id FOR UPDATE
    LOOP
      v_result := public.validar_pagamento(v_row.id,p_aprovado,p_mensagem_secretaria);
      IF NOT COALESCE((v_result->>'ok')::boolean,false) THEN RAISE EXCEPTION 'DATA: falha ao validar lote'; END IF;
      v_results := v_results || jsonb_build_array(v_result);
      v_count := v_count+1;
    END LOOP;
  ELSIF EXISTS (SELECT 1 FROM public.pagamento_intents WHERE id=p_pagamento_id AND escola_id=v_school) THEN
    v_result := public.validar_pagamento(p_pagamento_id,p_aprovado,p_mensagem_secretaria);
    IF NOT COALESCE((v_result->>'ok')::boolean,false) THEN RAISE EXCEPTION 'DATA: falha ao validar serviço'; END IF;
    v_results := jsonb_build_array(v_result);
    v_count := 1;
  ELSE
    RAISE EXCEPTION 'DATA: pagamento não encontrado';
  END IF;
  IF v_count=0 THEN RAISE EXCEPTION 'DATA: pagamento não encontrado'; END IF;
  RETURN jsonb_build_object('ok',true,'lote_id',v_lote,'quantidade',v_count,'aprovado',p_aprovado,'resultados',v_results);
END;
$$;
REVOKE ALL ON FUNCTION public.validar_lote_pagamentos(uuid,boolean,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.validar_lote_pagamentos(uuid,boolean,text) TO authenticated,service_role;

-- A proof in review is immutable until approval/rejection; retry cannot split a batch.
CREATE FUNCTION internal.guard_manual_receiving_proof() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF OLD.status='pending' AND NEW.status='pending' AND OLD.evidence_url IS NOT NULL THEN
    IF TG_TABLE_NAME='pagamentos' THEN
      IF OLD.mensalidade_id IS NOT NULL AND (OLD.evidence_url IS DISTINCT FROM NEW.evidence_url OR OLD.meta->>'lote_id' IS DISTINCT FROM NEW.meta->>'lote_id') THEN
        RAISE EXCEPTION 'STATE: comprovativo já enviado e aguarda validação';
      END IF;
    ELSIF OLD.evidence_url IS DISTINCT FROM NEW.evidence_url THEN
      RAISE EXCEPTION 'STATE: comprovativo já enviado e aguarda validação';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION internal.guard_manual_receiving_proof() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER trg_manual_proof_payment_immutable BEFORE UPDATE OF evidence_url,meta ON public.pagamentos
FOR EACH ROW EXECUTE FUNCTION internal.guard_manual_receiving_proof();
CREATE TRIGGER trg_manual_proof_intent_immutable BEFORE UPDATE OF evidence_url ON public.pagamento_intents
FOR EACH ROW EXECUTE FUNCTION internal.guard_manual_receiving_proof();

-- Exact-byte duplicate prevention for API-submitted tuition proofs. A batch
-- shares one hash across its monthly rows; another batch may not reuse that
-- hash while pending/settled. Rejected evidence may be resubmitted. Legacy rows
-- without hashes remain compatible. This is not bank-transfer authentication.
CREATE INDEX idx_manual_receiving_proof_sha256
ON public.pagamentos(escola_id, aluno_id, (meta->>'proof_sha256'))
WHERE evidence_url IS NOT NULL AND status IN ('pending','settled','concluido','pago') AND meta ? 'proof_sha256';

CREATE FUNCTION internal.guard_manual_receiving_hash() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  v_hash text := NEW.meta->>'proof_sha256';
  v_lote text := NULLIF(NEW.meta->>'lote_id','');
BEGIN
  IF NEW.status <> 'pending' OR NEW.evidence_url IS NULL OR NEW.mensalidade_id IS NULL OR v_hash IS NULL THEN RETURN NEW; END IF;
  IF v_hash !~ '^[0-9a-f]{64}$' OR v_lote IS NULL THEN RAISE EXCEPTION 'DATA: comprovativo inválido'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('manual-proof:'||NEW.escola_id::text||':'||NEW.aluno_id::text||':'||v_hash,0));
  IF EXISTS (
    SELECT 1 FROM public.pagamentos p
    WHERE p.escola_id=NEW.escola_id AND p.aluno_id=NEW.aluno_id
      AND p.evidence_url IS NOT NULL AND p.status IN ('pending','settled','concluido','pago')
      AND p.meta ? 'proof_sha256' AND p.meta->>'proof_sha256'=v_hash
      AND p.id IS DISTINCT FROM NEW.id
      AND NULLIF(p.meta->>'lote_id','') IS DISTINCT FROM v_lote
  ) THEN RAISE EXCEPTION 'STATE: Este comprovativo já foi usado noutra operação.'; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION internal.guard_manual_receiving_hash() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER trg_manual_receiving_hash BEFORE INSERT OR UPDATE OF meta,evidence_url ON public.pagamentos
FOR EACH ROW EXECUTE FUNCTION internal.guard_manual_receiving_hash();

-- Persist only generic activity signals (no names, amounts or proof URLs).
-- One submitted/processed signal per batch and evidence revision.
CREATE FUNCTION internal.capture_manual_receiving_activity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  v_key text;
  v_event text;
  v_revision text;
BEGIN
  IF NEW.escola_id IS NULL OR NEW.aluno_id IS NULL OR NEW.evidence_url IS NULL THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME='pagamentos' THEN
    IF NEW.mensalidade_id IS NULL THEN RETURN NEW; END IF;
  END IF;
  v_key := CASE WHEN TG_TABLE_NAME='pagamentos' THEN COALESCE(NULLIF(NEW.meta->>'lote_id',''),NEW.id::text) ELSE NEW.id::text END;
  v_revision := md5(NEW.evidence_url);
  IF NEW.status='pending' AND (TG_OP='INSERT' OR OLD.status IS DISTINCT FROM NEW.status OR OLD.evidence_url IS DISTINCT FROM NEW.evidence_url) THEN
    v_event := 'COMPROVATIVO_RECEBIDO';
  ELSIF TG_OP='UPDATE' AND OLD.status='pending' AND NEW.status IN ('settled','concluido','rejected','failed') THEN
    v_event := 'COMPROVATIVO_PROCESSADO';
  END IF;
  IF v_event IS NOT NULL THEN
    INSERT INTO public.admin_activity_events(escola_id,event_type,event_family,entity_type,payload,dedupe_key,action_label,action_url)
    VALUES (NEW.escola_id,v_event,'financeiro','recebimento',
      jsonb_build_object('headline',CASE WHEN v_event='COMPROVATIVO_RECEBIDO' THEN 'Novo comprovativo recebido' ELSE 'Comprovativo processado' END),
      'manual-receiving:'||v_event||':'||md5(NEW.aluno_id::text||':'||v_key||':'||v_revision),
      'Ver recebimentos','/secretaria/recebimentos')
    ON CONFLICT (escola_id,dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION internal.capture_manual_receiving_activity() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER trg_manual_receiving_payment_activity AFTER INSERT OR UPDATE OF status,evidence_url ON public.pagamentos
FOR EACH ROW EXECUTE FUNCTION internal.capture_manual_receiving_activity();
CREATE TRIGGER trg_manual_receiving_intent_activity AFTER INSERT OR UPDATE OF status,evidence_url ON public.pagamento_intents
FOR EACH ROW EXECUTE FUNCTION internal.capture_manual_receiving_activity();

-- E-mail only after a human approval of a submitted tuition proof; no SMS,
-- no new gateway and no synchronous external calls in the transaction.
CREATE FUNCTION internal.enqueue_manual_tuition_email() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  v_key text;
BEGIN
  IF OLD.status='pending' AND NEW.status='settled' AND NEW.mensalidade_id IS NOT NULL
     AND NEW.evidence_url IS NOT NULL AND NEW.meta->'validacao'->>'aprovado'='true' THEN
    v_key := 'manual-tuition-email:'||NEW.aluno_id::text||':'||COALESCE(NULLIF(NEW.meta->>'lote_id',''),NEW.id::text);
    INSERT INTO public.outbox_events(escola_id,event_type,dedupe_key,idempotency_key,payload,tenant_scope)
    VALUES(NEW.escola_id,'financeiro_propina_validada_email',v_key,v_key,
      jsonb_build_object('pagamento_id',NEW.id,'aluno_id',NEW.aluno_id),
      'escola:'||NEW.escola_id::text)
    ON CONFLICT(escola_id,dedupe_key) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION internal.enqueue_manual_tuition_email() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER trg_manual_tuition_email AFTER UPDATE OF status ON public.pagamentos
FOR EACH ROW EXECUTE FUNCTION internal.enqueue_manual_tuition_email();
COMMIT;
