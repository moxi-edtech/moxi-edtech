-- Candidate incremental change; install only after fixture + full schema + concurrency tests.
-- No backfill or changes to existing paid/cancelled/isento records.
BEGIN;

-- Operational holds are separate from accounting status: no fake cancellation,
-- waiver, settled payment or ledger event is introduced by a technical review.
CREATE TABLE IF NOT EXISTS internal.mensalidade_transfer_holds (
 mensalidade_id uuid PRIMARY KEY REFERENCES public.mensalidades(id) ON DELETE RESTRICT,
 escola_id uuid NOT NULL, aluno_id uuid NOT NULL, matricula_id uuid NOT NULL,
 turma_origem_id uuid, turma_destino_id uuid NOT NULL,
 motivo text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE internal.mensalidade_transfer_holds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE internal.mensalidade_transfer_holds FROM PUBLIC,anon,authenticated,service_role;


-- Legacy titles without turma_id may be legitimate: use the scoped
-- enrollment and exact current price only when that equivalence is provable.
-- A real divergent turma or a persistent hold is never inferred away.
CREATE OR REPLACE FUNCTION internal.mensalidade_em_revisao_v1(
 p_bill public.mensalidades,p_enrollment public.matriculas)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path='' AS $review$
DECLARE v_price numeric; v_count bigint;
BEGIN
 IF EXISTS(SELECT 1 FROM internal.mensalidade_transfer_holds h
   WHERE h.mensalidade_id=p_bill.id AND h.escola_id=p_bill.escola_id) THEN RETURN true; END IF;
 IF p_enrollment.id IS NULL OR p_enrollment.ativo IS DISTINCT FROM TRUE
   OR p_bill.ano_letivo IS DISTINCT FROM p_enrollment.ano_letivo::text THEN RETURN false; END IF;
 IF p_bill.turma_id IS NOT NULL THEN RETURN p_bill.turma_id IS DISTINCT FROM p_enrollment.turma_id; END IF;
 IF p_enrollment.turma_id IS NULL OR coalesce(p_enrollment.percentagem_desconto,0)<>0
   OR coalesce(p_enrollment.bolsa_integral,false)
   OR coalesce(p_enrollment.bolsa_parcial_percentagem,0)<>0
   OR coalesce(p_enrollment.bolsa_parcial_periodos,'[]'::jsonb)<>'[]'::jsonb
   OR coalesce(p_bill.desconto_aplicado,0)<>0 OR coalesce(p_bill.bolsa_isencao_integral,false)
 THEN RETURN true; END IF;
 SELECT count(*),min(valor_mensalidade) INTO v_count,v_price FROM (
   SELECT f.valor_mensalidade,dense_rank() OVER(ORDER BY CASE WHEN f.session_id=p_enrollment.session_id THEN 0 ELSE 1 END) priority
   FROM public.financeiro_tabelas f JOIN public.turmas t ON t.id=p_enrollment.turma_id AND t.escola_id=p_enrollment.escola_id
   WHERE f.escola_id=p_enrollment.escola_id AND f.ano_letivo=p_enrollment.ano_letivo
     AND (f.session_id=p_enrollment.session_id OR f.session_id IS NULL)
     AND f.curso_id=t.curso_id AND f.classe_id=t.classe_id AND f.valor_mensalidade>=0
 ) ranked WHERE priority=1;
 RETURN v_count<>1 OR p_bill.valor IS DISTINCT FROM v_price
   OR coalesce(p_bill.valor_previsto,p_bill.valor) IS DISTINCT FROM v_price;
END;
$review$;
REVOKE ALL ON FUNCTION internal.mensalidade_em_revisao_v1(public.mensalidades,public.matriculas) FROM PUBLIC,anon,authenticated,service_role;

-- Same row lock used by the synchronization trigger. Do not lock the
-- enrollment here: it may already be locked by a transfer waiting on this title.
CREATE OR REPLACE FUNCTION internal.assert_mensalidade_cobravel_v1(
 p_school uuid,p_student uuid,p_bill uuid,p_full_amount numeric DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $charge$
DECLARE v_bill public.mensalidades%ROWTYPE; v_enrollment public.matriculas%ROWTYPE;
BEGIN
 SELECT * INTO v_bill FROM public.mensalidades
 WHERE id=p_bill AND escola_id=p_school AND aluno_id=p_student FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'FINANCEIRO: mensalidade não encontrada.' USING ERRCODE='P1060'; END IF;
 SELECT * INTO v_enrollment FROM public.matriculas
 WHERE id=v_bill.matricula_id AND escola_id=p_school AND aluno_id=p_student;
 IF internal.mensalidade_em_revisao_v1(v_bill,v_enrollment)
 THEN RAISE EXCEPTION 'FINANCEIRO: mensalidade temporariamente indisponível para pagamento.' USING ERRCODE='P1061'; END IF;
 IF v_bill.status IS NULL OR v_bill.status NOT IN ('pendente','atrasado','parcial','pago_parcial')
   OR coalesce(v_bill.valor_previsto,v_bill.valor,0)-coalesce(v_bill.valor_pago_total,0)<=0
 THEN RAISE EXCEPTION 'FINANCEIRO: mensalidade sem saldo disponível.' USING ERRCODE='P1062'; END IF;
 IF p_full_amount IS NOT NULL AND round(p_full_amount,2) IS DISTINCT FROM
       round(coalesce(v_bill.valor_previsto,v_bill.valor,0)-coalesce(v_bill.valor_pago_total,0),2)
 THEN RAISE EXCEPTION 'FINANCEIRO: saldo alterado, actualize a cobrança.' USING ERRCODE='P1063'; END IF;
END;
$charge$;
REVOKE ALL ON FUNCTION internal.assert_mensalidade_cobravel_v1(uuid,uuid,uuid,numeric) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION internal.guard_mensalidade_payment_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $pay$
BEGIN
 IF NEW.mensalidade_id IS NULL OR NEW.status::text NOT IN ('pending','settled') THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' THEN
   IF ROW(NEW.status,NEW.valor_pago,NEW.mensalidade_id,NEW.escola_id,NEW.aluno_id)
      IS NOT DISTINCT FROM ROW(OLD.status,OLD.valor_pago,OLD.mensalidade_id,OLD.escola_id,OLD.aluno_id)
   THEN RETURN NEW; END IF;
 END IF;
 PERFORM internal.assert_mensalidade_cobravel_v1(NEW.escola_id,NEW.aluno_id,NEW.mensalidade_id,NULL);
 RETURN NEW;
END;
$pay$;
REVOKE ALL ON FUNCTION internal.guard_mensalidade_payment_v1() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS trg_transfer_hold_payment ON public.pagamentos;
CREATE TRIGGER trg_transfer_hold_payment BEFORE INSERT OR UPDATE ON public.pagamentos
 FOR EACH ROW EXECUTE FUNCTION internal.guard_mensalidade_payment_v1();

-- Covers allocations that bypass a single-title payment and legacy settlement
-- writers that update the bill directly. Do not block reversals or receipt reads.
CREATE OR REPLACE FUNCTION internal.guard_mensalidade_liquidacao_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $settle$
BEGIN
 IF coalesce(NEW.valor_pago_total,0)>coalesce(OLD.valor_pago_total,0)
   OR (NEW.status IN ('pago','pago_parcial','parcial') AND NEW.status IS DISTINCT FROM OLD.status
       AND NOT (OLD.status='pago' AND NEW.status IN ('pago_parcial','parcial')
         AND coalesce(NEW.valor_pago_total,0)<coalesce(OLD.valor_pago_total,0)))
 THEN
   PERFORM internal.assert_mensalidade_cobravel_v1(OLD.escola_id,OLD.aluno_id,OLD.id,NULL);
 END IF;
 RETURN NEW;
END;
$settle$;
REVOKE ALL ON FUNCTION internal.guard_mensalidade_liquidacao_v1() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS trg_transfer_hold_liquidacao ON public.mensalidades;
CREATE TRIGGER trg_transfer_hold_liquidacao BEFORE UPDATE OF valor_pago_total,status ON public.mensalidades
 FOR EACH ROW EXECUTE FUNCTION internal.guard_mensalidade_liquidacao_v1();

CREATE OR REPLACE FUNCTION internal.guard_mensalidade_alocacao_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $alloc$
DECLARE v_student uuid;
BEGIN
 IF NEW.natureza::text <> 'aplicacao' THEN RETURN NEW; END IF;
 SELECT aluno_id INTO v_student FROM public.mensalidades WHERE id=NEW.mensalidade_id AND escola_id=NEW.escola_id;
 PERFORM internal.assert_mensalidade_cobravel_v1(NEW.escola_id,v_student,NEW.mensalidade_id,NULL);
 RETURN NEW;
END;
$alloc$;
REVOKE ALL ON FUNCTION internal.guard_mensalidade_alocacao_v1() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS trg_transfer_hold_alocacao ON public.financeiro_pagamento_alocacoes;
CREATE TRIGGER trg_transfer_hold_alocacao BEFORE INSERT ON public.financeiro_pagamento_alocacoes
 FOR EACH ROW EXECUTE FUNCTION internal.guard_mensalidade_alocacao_v1();

CREATE OR REPLACE FUNCTION internal.guard_mensalidade_reference_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $ref$
DECLARE v_student uuid;
BEGIN
 IF NEW.status::text NOT IN ('pending','active') THEN RETURN NEW; END IF;
 -- A prior external reservation may already have been issued. Persist its
 -- provider identity for reconciliation; do not mistake recovery for new issuance.
 IF TG_OP='UPDATE' THEN
   IF OLD.status::text IN ('pending','active') AND NEW.status::text='active'
     AND ROW(NEW.school_id,NEW.obligation_id,NEW.amount)
       IS NOT DISTINCT FROM ROW(OLD.school_id,OLD.obligation_id,OLD.amount)
   THEN RETURN NEW; END IF;
 END IF;
 SELECT aluno_id INTO v_student FROM public.mensalidades WHERE id=NEW.obligation_id AND escola_id=NEW.school_id;
 PERFORM internal.assert_mensalidade_cobravel_v1(NEW.school_id,v_student,NEW.obligation_id,NEW.amount);
 RETURN NEW;
END;
$ref$;
REVOKE ALL ON FUNCTION internal.guard_mensalidade_reference_v1() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS trg_transfer_hold_reference ON public.payment_references;
CREATE TRIGGER trg_transfer_hold_reference BEFORE INSERT OR UPDATE OF status,amount,school_id,obligation_id ON public.payment_references
 FOR EACH ROW EXECUTE FUNCTION internal.guard_mensalidade_reference_v1();

CREATE OR REPLACE FUNCTION internal.guard_mensalidade_cobranca_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $collection$
BEGIN
 IF NEW.mensalidade_id IS NOT NULL THEN
   IF TG_OP='UPDATE' THEN
     -- Updating the response to a historic collection is not a new charge.
     IF ROW(NEW.mensalidade_id,NEW.escola_id,NEW.aluno_id,NEW.status)
        IS NOT DISTINCT FROM ROW(OLD.mensalidade_id,OLD.escola_id,OLD.aluno_id,OLD.status)
       OR NEW.status IN ('respondida','cancelada') THEN RETURN NEW; END IF;
   END IF;
   PERFORM internal.assert_mensalidade_cobravel_v1(NEW.escola_id,NEW.aluno_id,NEW.mensalidade_id,NULL);
 END IF;
 RETURN NEW;
END;
$collection$;
REVOKE ALL ON FUNCTION internal.guard_mensalidade_cobranca_v1() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS trg_transfer_hold_cobranca ON public.financeiro_cobrancas;
CREATE TRIGGER trg_transfer_hold_cobranca BEFORE INSERT OR UPDATE OF mensalidade_id,escola_id,aluno_id,status ON public.financeiro_cobrancas
 FOR EACH ROW EXECUTE FUNCTION internal.guard_mensalidade_cobranca_v1();

-- Only a positively scoped read is exposed. No client can delete a hold.
CREATE OR REPLACE FUNCTION public.financeiro_estado_cobranca_mensalidade(
 p_escola_id uuid,p_aluno_id uuid,p_mensalidade_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $read$
DECLARE v_bill public.mensalidades%ROWTYPE; v_enrollment public.matriculas%ROWTYPE; v_blocked boolean;
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND (auth.uid() IS NULL OR NOT (
   coalesce(public.is_super_admin(),false)
   OR (public.current_tenant_escola_id() IS NOT DISTINCT FROM p_escola_id
       AND (coalesce(public.user_has_role_in_school(p_escola_id,ARRAY['admin_escola','secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin','staff_admin']),false)
        OR EXISTS(SELECT 1 FROM public.alunos a WHERE a.escola_id=p_escola_id AND a.id=p_aluno_id
          AND (a.usuario_auth_id=auth.uid() OR a.profile_id=auth.uid()))))
 )) THEN RAISE EXCEPTION 'AUTH: permissão negada.' USING ERRCODE='42501'; END IF;
 SELECT * INTO v_bill FROM public.mensalidades WHERE id=p_mensalidade_id AND escola_id=p_escola_id AND aluno_id=p_aluno_id;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'bloqueada',true); END IF;
 SELECT * INTO v_enrollment FROM public.matriculas WHERE id=v_bill.matricula_id AND escola_id=p_escola_id AND aluno_id=p_aluno_id;
 v_blocked := internal.mensalidade_em_revisao_v1(v_bill,v_enrollment);
 RETURN jsonb_build_object('ok',true,'bloqueada',coalesce(v_blocked,false)
   AND v_bill.status IN ('pendente','atrasado','parcial','pago_parcial'));
END;
$read$;
REVOKE ALL ON FUNCTION public.financeiro_estado_cobranca_mensalidade(uuid,uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.financeiro_estado_cobranca_mensalidade(uuid,uuid,uuid) TO authenticated,service_role;

CREATE OR REPLACE FUNCTION internal.sync_matricula_financeiro_turma_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $sync$
DECLARE
 v_source public.turmas%ROWTYPE;
 v_target public.turmas%ROWTYPE;
 v_bill public.mensalidades%ROWTYPE;
 v_after public.mensalidades%ROWTYPE;
 v_price public.financeiro_tabelas%ROWTYPE;
 v_old_price public.financeiro_tabelas%ROWTYPE;
 v_price_ids uuid[];
 v_same_class boolean;
 v_total integer := 0;
 v_review integer := 0;
 v_changed integer := 0;
 v_delta numeric := 0;
 v_reason text;
 v_rate numeric;
 v_target_net numeric;
 v_expected_origin numeric;
BEGIN
 -- A historical transfer or promotion must use its separate academic workflow.
 IF NEW.turma_id IS NOT DISTINCT FROM OLD.turma_id
    OR OLD.turma_id IS NULL OR NEW.turma_id IS NULL
    OR NEW.ativo IS DISTINCT FROM TRUE OR OLD.ativo IS DISTINCT FROM TRUE
    OR public.canonicalize_matricula_status_text(NEW.status) IS DISTINCT FROM 'ativo'
    OR public.canonicalize_matricula_status_text(OLD.status) IS DISTINCT FROM 'ativo'
 THEN RETURN NEW; END IF;
 IF NEW.escola_id IS DISTINCT FROM OLD.escola_id OR NEW.aluno_id IS DISTINCT FROM OLD.aluno_id
    OR NEW.session_id IS NULL OR NEW.session_id IS DISTINCT FROM OLD.session_id
    OR NEW.ano_letivo IS DISTINCT FROM OLD.ano_letivo
 THEN RAISE EXCEPTION 'FINANCEIRO: transferência exige matrícula, escola e ano imutáveis.'; END IF;
 SELECT * INTO STRICT v_source FROM public.turmas WHERE id=OLD.turma_id AND escola_id=NEW.escola_id;
 SELECT * INTO STRICT v_target FROM public.turmas WHERE id=NEW.turma_id AND escola_id=NEW.escola_id;
 IF v_source.session_id IS DISTINCT FROM NEW.session_id OR v_target.session_id IS DISTINCT FROM NEW.session_id
    OR v_source.ano_letivo IS DISTINCT FROM NEW.ano_letivo OR v_target.ano_letivo IS DISTINCT FROM NEW.ano_letivo
    OR v_source.ano_letivo_id IS DISTINCT FROM NEW.session_id OR v_target.ano_letivo_id IS DISTINCT FROM NEW.session_id
 THEN RAISE EXCEPTION 'FINANCEIRO: turma fora da sessão da matrícula.'; END IF;
 v_same_class := v_source.classe_id IS NOT DISTINCT FROM v_target.classe_id
             AND v_source.curso_id IS NOT DISTINCT FROM v_target.curso_id;

 -- The existing canonical checkout uses this per-student advisory key.
 -- A trigger already owns an enrollment row; do not wait for an inverse
 -- lock ordering. Abort/retry rather than permit a deadlock.
 IF NOT pg_try_advisory_xact_lock(hashtextextended(
   'financeiro:student:'||NEW.escola_id::text||':'||NEW.aluno_id::text,0))
 THEN RAISE EXCEPTION 'FINANCEIRO: pagamento em processamento; tente novamente.' USING ERRCODE='40001'; END IF;
 -- All writers converge here. Lock titles before inspecting payment evidence.
 PERFORM 1 FROM public.mensalidades mn WHERE mn.escola_id=NEW.escola_id
   AND mn.matricula_id=NEW.id AND mn.aluno_id=NEW.aluno_id
 ORDER BY mn.id FOR UPDATE;

 -- Never change academic context while an external reference or submitted
 -- payment is live: local cancellation cannot revoke an external commitment.
 IF EXISTS(SELECT 1 FROM public.mensalidades mn
   WHERE mn.escola_id=NEW.escola_id AND mn.matricula_id=NEW.id
    AND (EXISTS(SELECT 1 FROM public.pagamentos p WHERE p.escola_id=NEW.escola_id AND p.mensalidade_id=mn.id AND p.status::text='pending')
     OR EXISTS(SELECT 1 FROM public.payment_references r WHERE r.school_id=NEW.escola_id AND r.obligation_id=mn.id AND r.status::text IN ('pending','active'))
     OR EXISTS(SELECT 1 FROM public.finance_payment_intents pi WHERE pi.escola_id=NEW.escola_id AND pi.mensalidade_id=mn.id AND pi.status::text='pending')
     OR EXISTS(SELECT 1 FROM public.pagamento_intents pi WHERE pi.escola_id=NEW.escola_id AND pi.aluno_id=NEW.aluno_id
       AND pi.meta->>'mensalidade_id'=mn.id::text AND coalesce(pi.status,'') NOT IN ('settled','canceled','cancelado','cancelled','failed','expired'))))
 THEN RAISE EXCEPTION 'FINANCEIRO: existe um pagamento ou referência em processamento; tente novamente após conciliação.' USING ERRCODE='P1064'; END IF;

 IF NOT v_same_class AND EXISTS (
   SELECT 1 FROM public.mensalidades mn WHERE mn.escola_id=NEW.escola_id
   AND mn.matricula_id=NEW.id AND mn.aluno_id=NEW.aluno_id
   AND mn.ano_letivo=NEW.ano_letivo::text AND mn.status IN ('pendente','atrasado','parcial','pago_parcial')
 ) THEN
   -- Same precedence as the previous rectification RPC; reject ambiguous ties.
   SELECT array_agg(id ORDER BY id) INTO v_price_ids FROM (
     SELECT f.id,dense_rank() OVER(ORDER BY
       CASE WHEN f.classe_id=v_target.classe_id AND f.curso_id=v_target.curso_id THEN 0
            WHEN f.classe_id=v_target.classe_id THEN 1 WHEN f.curso_id=v_target.curso_id THEN 2 ELSE 3 END,
       CASE WHEN f.session_id=NEW.session_id THEN 0 ELSE 1 END) AS priority
     FROM public.financeiro_tabelas f WHERE f.escola_id=NEW.escola_id AND f.ano_letivo=NEW.ano_letivo
       AND (f.session_id=NEW.session_id OR f.session_id IS NULL)
       AND (f.classe_id=v_target.classe_id OR f.classe_id IS NULL)
       AND (f.curso_id=v_target.curso_id OR f.curso_id IS NULL)
       AND f.valor_mensalidade>=0
   ) ranked WHERE priority=1;
   IF coalesce(cardinality(v_price_ids),0)<>1 THEN
     RAISE EXCEPTION 'FINANCEIRO: preçário destino ausente ou ambíguo.' USING ERRCODE='P1051';
   END IF;
   SELECT * INTO STRICT v_price FROM public.financeiro_tabelas WHERE id=v_price_ids[1]
     AND escola_id=NEW.escola_id AND ano_letivo=NEW.ano_letivo FOR SHARE;
 END IF;

 FOR v_bill IN SELECT mn.* FROM public.mensalidades mn
   WHERE mn.escola_id=NEW.escola_id AND mn.aluno_id=NEW.aluno_id AND mn.matricula_id=NEW.id
     AND mn.ano_letivo=NEW.ano_letivo::text
     AND mn.turma_id IS DISTINCT FROM NEW.turma_id
     AND mn.status IN ('pendente','atrasado','parcial','pago_parcial')
   ORDER BY mn.id
 LOOP
   v_total := v_total+1;
   v_reason := NULL;
   v_rate := 0;
   v_target_net := NULL;
   IF NOT v_same_class AND coalesce(NEW.bolsa_parcial_periodos,'[]'::jsonb)<>'[]'::jsonb
      AND v_bill.data_vencimento IS NOT NULL THEN
     v_rate := public.klasse_percentagem_bolsa_parcial(NEW.bolsa_parcial_periodos,v_bill.data_vencimento);
   END IF;
   IF EXISTS(SELECT 1 FROM internal.mensalidade_transfer_holds h
        WHERE h.mensalidade_id=v_bill.id AND h.escola_id=NEW.escola_id) THEN
     v_reason := 'revisao_anterior';
   ELSIF v_bill.turma_id IS DISTINCT FROM OLD.turma_id AND v_bill.turma_id IS NOT NULL THEN
     v_reason := 'origem_divergente';
   ELSIF v_bill.status NOT IN ('pendente','atrasado') OR v_bill.valor_pago_total IS DISTINCT FROM 0
      OR v_bill.fiscal_documento_id IS NOT NULL OR coalesce(v_bill.status_fiscal,'pending')<>'pending'
      OR EXISTS(SELECT 1 FROM public.pagamentos p WHERE p.escola_id=NEW.escola_id AND p.mensalidade_id=v_bill.id)
      OR EXISTS(SELECT 1 FROM public.financeiro_pagamento_alocacoes p WHERE p.escola_id=NEW.escola_id AND p.mensalidade_id=v_bill.id)
      OR EXISTS(SELECT 1 FROM public.documentos_emitidos d WHERE d.escola_id=NEW.escola_id AND d.mensalidade_id=v_bill.id)
      OR EXISTS(SELECT 1 FROM public.financeiro_cobrancas c WHERE c.escola_id=NEW.escola_id AND c.mensalidade_id=v_bill.id)
      OR EXISTS(SELECT 1 FROM public.pagamento_intents pi WHERE pi.escola_id=NEW.escola_id AND pi.aluno_id=NEW.aluno_id
        AND (pi.meta->>'mensalidade_id'=v_bill.id::text OR coalesce(pi.status,'') NOT IN ('settled','canceled','cancelado','cancelled','failed','expired')))
   THEN v_reason := 'evidencia_financeira';
   ELSIF NOT v_same_class AND (
      coalesce(NEW.percentagem_desconto,0)<>0 OR coalesce(NEW.bolsa_integral,false)
      OR (coalesce(NEW.bolsa_parcial_percentagem,0)<>0 AND coalesce(NEW.bolsa_parcial_periodos,'[]'::jsonb)='[]'::jsonb)
      OR (coalesce(NEW.bolsa_parcial_periodos,'[]'::jsonb)<>'[]'::jsonb AND v_bill.data_vencimento IS NULL)
      OR v_rate IS NULL OR v_rate<0 OR v_rate>=100
      OR coalesce(v_bill.bolsa_isencao_integral,false)
      OR v_bill.valor IS NULL OR v_bill.valor_previsto IS DISTINCT FROM v_bill.valor
      OR (v_rate=0 AND (coalesce(v_bill.desconto_aplicado,0)<>0 OR (v_bill.valor_original IS NOT NULL AND v_bill.valor_original IS DISTINCT FROM v_bill.valor)))
      OR EXISTS(SELECT 1 FROM public.financeiro_contratos fc WHERE fc.escola_id=NEW.escola_id AND fc.matricula_id=NEW.id AND coalesce(fc.desconto_percentual,0)<>0)
   ) THEN v_reason := 'condicao_financeira_especial';
   ELSIF NOT v_same_class THEN
     -- A missing legacy tabela_id is not a reason to skip a provable price.
     -- Require the exact origin class/course and same year/session; never guess.
     SELECT array_agg(id ORDER BY id) INTO v_price_ids FROM (
       SELECT f.id,dense_rank() OVER(ORDER BY CASE WHEN f.session_id=NEW.session_id THEN 0 ELSE 1 END) AS priority
       FROM public.financeiro_tabelas f
       WHERE f.escola_id=NEW.escola_id AND f.ano_letivo=NEW.ano_letivo
         AND f.classe_id=v_source.classe_id AND f.curso_id=v_source.curso_id
         AND (f.session_id=NEW.session_id OR f.session_id IS NULL)
         AND (v_bill.tabela_id IS NULL OR f.id=v_bill.tabela_id)
     ) ranked WHERE priority=1;
     IF coalesce(cardinality(v_price_ids),0)<>1 THEN v_reason:='origem_preco_indeterminada';
     ELSE
       SELECT * INTO STRICT v_old_price FROM public.financeiro_tabelas
       WHERE id=v_price_ids[1] AND escola_id=NEW.escola_id AND ano_letivo=NEW.ano_letivo FOR SHARE;
       IF v_rate>0 THEN
         IF v_old_price.valor_mensalidade<0.01 OR v_price.valor_mensalidade<0.01
           OR v_bill.valor_original IS DISTINCT FROM v_old_price.valor_mensalidade
         THEN v_reason:='base_bolsa_indeterminada';
         ELSE
           v_expected_origin := greatest(0.01,round(v_old_price.valor_mensalidade*(1-v_rate/100),2));
           IF v_bill.valor IS DISTINCT FROM v_expected_origin
             OR v_bill.desconto_aplicado IS DISTINCT FROM v_old_price.valor_mensalidade-v_expected_origin
           THEN v_reason:='desconto_origem_divergente';
           ELSE v_target_net := greatest(0.01,round(v_price.valor_mensalidade*(1-v_rate/100),2));
           END IF;
         END IF;
       ELSIF v_old_price.valor_mensalidade IS DISTINCT FROM v_bill.valor THEN v_reason:='valor_origem_divergente';
       ELSE v_target_net:=v_price.valor_mensalidade;
       END IF;
     END IF;
   END IF;
   IF v_reason IS NOT NULL THEN
     v_review:=v_review+1;
     INSERT INTO internal.mensalidade_transfer_holds(mensalidade_id,escola_id,aluno_id,matricula_id,turma_origem_id,turma_destino_id,motivo)
     VALUES(v_bill.id,NEW.escola_id,NEW.aluno_id,NEW.id,v_bill.turma_id,NEW.turma_id,v_reason)
     ON CONFLICT(mensalidade_id) DO UPDATE SET turma_destino_id=EXCLUDED.turma_destino_id,updated_at=now()
       WHERE internal.mensalidade_transfer_holds.escola_id=EXCLUDED.escola_id
         AND internal.mensalidade_transfer_holds.aluno_id=EXCLUDED.aluno_id
         AND internal.mensalidade_transfer_holds.matricula_id=EXCLUDED.matricula_id;
     IF NOT FOUND THEN RAISE EXCEPTION 'FINANCEIRO: bloqueio com contexto inválido.'; END IF;
     INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
     VALUES(NEW.escola_id,auth.uid(),'MATRICULA_FINANCEIRO_REVISAO_NECESSARIA','mensalidades',v_bill.id::text,'super_admin',
       jsonb_build_object('matricula_id',NEW.id,'turma_origem_id',OLD.turma_id,'turma_destino_id',NEW.turma_id,'motivo',v_reason));
     CONTINUE;
   END IF;

   IF v_same_class THEN
     -- Do not reprice a parallel-class move. The canonical calendar trigger
     -- may exempt an untouched title under the destination billing window.
     UPDATE public.mensalidades SET turma_id=NEW.turma_id WHERE id=v_bill.id AND escola_id=NEW.escola_id
       RETURNING * INTO STRICT v_after;
   ELSE
     UPDATE public.mensalidades SET turma_id=NEW.turma_id,tabela_id=v_price.id,
       valor=v_target_net,valor_previsto=v_target_net,valor_original=v_price.valor_mensalidade,
       desconto_aplicado=v_price.valor_mensalidade-v_target_net
     WHERE id=v_bill.id AND escola_id=NEW.escola_id RETURNING * INTO STRICT v_after;
   END IF;
   IF v_after.turma_id IS DISTINCT FROM NEW.turma_id OR v_after.valor_pago_total IS DISTINCT FROM v_bill.valor_pago_total
     OR v_after.matricula_id IS DISTINCT FROM v_bill.matricula_id OR v_after.aluno_id IS DISTINCT FROM v_bill.aluno_id
     OR v_after.escola_id IS DISTINCT FROM v_bill.escola_id
     OR v_after.status NOT IN ('pendente','atrasado','isento')
     OR (v_after.status IN ('pendente','atrasado') AND NOT v_same_class AND
       (v_after.valor IS DISTINCT FROM v_target_net OR v_after.valor_previsto IS DISTINCT FROM v_target_net
        OR v_after.valor_original IS DISTINCT FROM v_price.valor_mensalidade
        OR v_after.desconto_aplicado IS DISTINCT FROM v_price.valor_mensalidade-v_target_net))
   THEN RAISE EXCEPTION 'FINANCEIRO: pós-condições de sincronização violadas.'; END IF;
   v_delta := v_delta+coalesce(v_after.valor_previsto, v_after.valor,0)-coalesce(v_bill.valor_previsto,v_bill.valor,0);
   v_changed:=v_changed+1;
 END LOOP;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,created_at,details)
 VALUES(NEW.escola_id,auth.uid(),'MATRICULA_FINANCEIRO_SINCRONIZADO','matriculas',NEW.id::text,'super_admin',clock_timestamp(),
   jsonb_build_object('txid',txid_current()::text,'turma_origem_id',OLD.turma_id,'turma_destino_id',NEW.turma_id,
     'abertas',v_total,'sincronizadas',v_changed,'pendentes_protegidas',v_review,'ajuste_total',v_delta,
     'tabela_destino_id',v_price.id,'propina_destino',v_price.valor_mensalidade));
 RETURN NEW;
END;
$sync$;
REVOKE ALL ON FUNCTION internal.sync_matricula_financeiro_turma_v1() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS trg_sync_matricula_financeiro_turma_v1 ON public.matriculas;
CREATE TRIGGER trg_sync_matricula_financeiro_turma_v1
AFTER UPDATE OF turma_id ON public.matriculas FOR EACH ROW
WHEN (OLD.turma_id IS DISTINCT FROM NEW.turma_id)
EXECUTE FUNCTION internal.sync_matricula_financeiro_turma_v1();

CREATE OR REPLACE FUNCTION public.retificar_classe_matricula(p_matricula_id uuid, p_turma_destino_id uuid, p_motivo text, p_confirmar_historico boolean DEFAULT false)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
 v_escola uuid := public.current_tenant_escola_id();
 v_m public.matriculas%ROWTYPE;
 v_origem public.turmas%ROWTYPE;
 v_destino public.turmas%ROWTYPE;
 v_motivo text := nullif(btrim(p_motivo),'');
 v_historico jsonb;
 v_historico_apos jsonb;
 v_m_apos public.matriculas%ROWTYPE;
 v_observed public.matriculas%ROWTYPE;
 v_locked_turmas integer;
 v_tabela_destino uuid;
 v_valor_destino numeric;
 v_abertas integer := 0;
 v_reprecificadas integer := 0;
 v_revisao_manual integer := 0;
BEGIN
 IF auth.uid() IS NULL OR v_escola IS NULL OR NOT coalesce(public.user_has_role_in_school(v_escola,ARRAY['secretaria','admin_secretaria','admin_secretario','admin_financeiro','admin','admin_escola','staff_admin','diretor']),false)
 THEN RAISE EXCEPTION 'AUTH: Sem permissão para corrigir esta matrícula.'; END IF;
 IF v_motivo IS NULL OR length(v_motivo) NOT BETWEEN 10 AND 300 THEN RAISE EXCEPTION 'DATA: Motivo deve ter entre 10 e 300 caracteres.'; END IF;
 -- Follow the existing transfer writer's lock order: both turmas first,
 -- then the enrollment. This serialises publication of turma-only pautas
 -- and avoids a deadlock with concurrent transfers and academic evidence.
 SELECT * INTO v_observed FROM public.matriculas
 WHERE id=p_matricula_id AND escola_id=v_escola;
 IF NOT FOUND OR v_observed.turma_id IS NULL OR v_observed.turma_id=p_turma_destino_id
 THEN RAISE EXCEPTION 'DATA: Escolha uma turma de destino diferente.'; END IF;
 PERFORM 1 FROM public.turmas t
 WHERE t.escola_id=v_escola AND t.id IN (v_observed.turma_id,p_turma_destino_id)
 ORDER BY t.id FOR UPDATE;
 GET DIAGNOSTICS v_locked_turmas = ROW_COUNT;
 IF v_locked_turmas <> 2
 THEN RAISE EXCEPTION 'DATA: Turma atual ou destino inválida.'; END IF;
 SELECT * INTO v_m FROM public.matriculas
 WHERE id=p_matricula_id AND escola_id=v_escola FOR UPDATE;
 IF NOT FOUND OR v_m.turma_id IS DISTINCT FROM v_observed.turma_id
    OR v_m.session_id IS DISTINCT FROM v_observed.session_id
    OR v_m.ano_letivo IS DISTINCT FROM v_observed.ano_letivo
 THEN RAISE EXCEPTION 'CONFLICT: Matrícula alterada; atualize antes de repetir.'
    USING ERRCODE='40001'; END IF;
 IF v_m.ativo IS DISTINCT FROM true
    OR public.canonicalize_matricula_status_text(v_m.status) <> 'ativo'
 THEN RAISE EXCEPTION 'DATA: Matrícula inativa ou inexistente.'; END IF;
 SELECT * INTO v_origem FROM public.turmas WHERE id=v_m.turma_id AND escola_id=v_escola;
 IF NOT FOUND THEN RAISE EXCEPTION 'DATA: Turma atual inválida.'; END IF;
 SELECT * INTO v_destino FROM public.turmas WHERE id=p_turma_destino_id AND escola_id=v_escola;
 IF NOT FOUND THEN RAISE EXCEPTION 'DATA: Turma destino inválida.'; END IF;
 IF v_origem.classe_id IS NOT DISTINCT FROM v_destino.classe_id THEN RAISE EXCEPTION 'DATA: Use transferência de turma para a mesma classe.'; END IF;
 IF v_origem.ano_letivo IS DISTINCT FROM v_destino.ano_letivo OR v_origem.session_id IS DISTINCT FROM v_destino.session_id
 THEN RAISE EXCEPTION 'DATA: As turmas devem pertencer ao mesmo ano e sessão.'; END IF;
 IF v_destino.capacidade_maxima IS NULL OR v_destino.capacidade_maxima <= 0 THEN RAISE EXCEPTION 'DATA: Configure a capacidade da turma destino.'; END IF;
 IF (SELECT count(*) FROM public.matriculas m WHERE m.turma_id=v_destino.id AND m.escola_id=v_escola AND public.canonicalize_matricula_status_text(m.status)='ativo') >= v_destino.capacidade_maxima
 THEN RAISE EXCEPTION 'DATA: Turma sem vagas.'; END IF;
 -- Corrigir matrícula não é progressão: apenas o ano atualmente ativo,
 -- sem alterar ligações de turma para avaliações ou pautas já emitidas.
 IF v_m.session_id IS NULL OR v_m.session_id IS DISTINCT FROM v_origem.session_id
    OR v_m.ano_letivo IS DISTINCT FROM v_origem.ano_letivo
    OR v_destino.ano_letivo_id IS DISTINCT FROM v_destino.session_id
    OR v_origem.status_validacao IS DISTINCT FROM 'ativo'
    OR v_destino.status_validacao IS DISTINCT FROM 'ativo'
    OR NOT EXISTS (SELECT 1 FROM public.anos_letivos y
                   WHERE y.id=v_m.session_id AND y.escola_id=v_escola
                     AND y.ativo IS TRUE AND y.ano=v_m.ano_letivo)
 THEN RAISE EXCEPTION 'DATA: Matrícula ou turmas não pertencem ao ano ativo.'; END IF;
 IF coalesce((public.turma_transfer_academic_evidence_v1(v_m.id)->>'has_evidence')::boolean,true)
 THEN RAISE EXCEPTION 'HISTORICO: Existem notas, pautas ou frequência. Regularize antes de corrigir a classe.'
   USING ERRCODE='P1050'; END IF;
 -- Existing records stay intact and retain their original references.
 SELECT jsonb_build_object(
  'notas',(SELECT count(*) FROM public.notas WHERE matricula_id=v_m.id),
  'avaliacoes',(SELECT count(*) FROM public.notas_avaliacoes WHERE matricula_id=v_m.id),
  'pedidos_melhoria',(SELECT count(*) FROM public.melhoria_nota_pedidos WHERE matricula_id=v_m.id),
  'pautas_turma_origem',(SELECT count(*) FROM public.pautas_oficiais WHERE turma_id=v_origem.id),
  'pagamentos',(SELECT count(*) FROM public.pagamentos WHERE aluno_id=v_m.aluno_id AND escola_id=v_escola),
  'cobrancas',(SELECT count(*) FROM public.financeiro_cobrancas WHERE aluno_id=v_m.aluno_id AND escola_id=v_escola),
  'mensalidades',(SELECT count(*) FROM public.mensalidades WHERE matricula_id=v_m.id),
  'contratos',(SELECT count(*) FROM public.financeiro_contratos WHERE matricula_id=v_m.id),
  'lancamentos',(SELECT count(*) FROM public.financeiro_lancamentos WHERE matricula_id=v_m.id),
  'exames',(SELECT count(*) FROM public.exame_resultados WHERE matricula_id=v_m.id),
  'frequencia',(SELECT count(*) FROM public.frequencia_status_periodo WHERE matricula_id=v_m.id)
 ) INTO v_historico;
 IF EXISTS(SELECT 1 FROM jsonb_each_text(v_historico) AS h(k,v) WHERE v::integer>0) AND NOT coalesce(p_confirmar_historico,false)
 THEN RAISE EXCEPTION 'CONFIRMACAO: Revise o histórico e confirme a preservação dos registos anteriores.'; END IF;
 IF NOT pg_try_advisory_xact_lock(hashtextextended('financeiro:student:'||v_m.escola_id::text||':'||v_m.aluno_id::text,0))
 THEN RAISE EXCEPTION 'FINANCEIRO: pagamento em processamento; tente novamente.' USING ERRCODE='40001'; END IF;
 -- Lock all monthly records (including paid ones) before moving the enrollment.
 -- Settlements racing with this correction must finish first or see the new price.
 PERFORM 1 FROM public.mensalidades mn
 WHERE mn.matricula_id = v_m.id AND mn.escola_id = v_escola
 ORDER BY mn.id FOR UPDATE;

 SELECT count(*) INTO v_abertas FROM public.mensalidades mn
 WHERE mn.matricula_id = v_m.id AND mn.escola_id = v_escola
   AND mn.status IN ('pendente','atrasado','parcial','pago_parcial');

 -- Contexto temporário acessível só à função, eliminado na mesma transação.
 -- Os guards globais preservam as regras para qualquer outro UPDATE.
 INSERT INTO public.balcao_pauta_turma_correction_nonce(
   escola_id,matricula_id,actor_id,turma_origem_id,turma_destino_id
 ) VALUES(v_escola,v_m.id,auth.uid(),v_origem.id,v_destino.id);
 UPDATE public.matriculas SET turma_id=v_destino.id, updated_at=now(), updated_by=auth.uid() WHERE id=v_m.id AND escola_id=v_escola;
 DELETE FROM public.balcao_pauta_turma_correction_nonce
 WHERE escola_id=v_escola AND matricula_id=v_m.id AND actor_id=auth.uid();

 -- The synchronous enrollment trigger owns the financial write.
 SELECT (al.details->>'sincronizadas')::integer,
        (al.details->>'pendentes_protegidas')::integer,
        (al.details->>'tabela_destino_id')::uuid,
        (al.details->>'propina_destino')::numeric
 INTO v_reprecificadas,v_revisao_manual,v_tabela_destino,v_valor_destino
 FROM public.audit_logs al
 WHERE al.escola_id=v_escola AND al.entity_id=v_m.id::text
   AND al.action='MATRICULA_FINANCEIRO_SINCRONIZADO'
   AND al.details->>'txid'=txid_current()::text
   AND al.details->>'turma_origem_id'=v_origem.id::text AND al.details->>'turma_destino_id'=v_destino.id::text
 ORDER BY al.created_at DESC, al.id DESC LIMIT 1;
 IF NOT FOUND THEN RAISE EXCEPTION 'INTEGRIDADE: sincronização financeira não executada.'; END IF;

 -- Transactional postconditions: any broken link aborts the correction and rolls back.
 SELECT * INTO v_m_apos FROM public.matriculas WHERE id=v_m.id AND escola_id=v_escola;
 IF NOT FOUND OR v_m_apos.aluno_id IS DISTINCT FROM v_m.aluno_id
   OR v_m_apos.session_id IS DISTINCT FROM v_m.session_id
   OR v_m_apos.ano_letivo IS DISTINCT FROM v_m.ano_letivo
   OR v_m_apos.data_inicio_financeiro IS DISTINCT FROM v_m.data_inicio_financeiro
   OR v_m_apos.turma_id IS DISTINCT FROM v_destino.id
 THEN RAISE EXCEPTION 'INTEGRIDADE: matrícula, aluno ou contexto académico alterado indevidamente.'; END IF;
 SELECT jsonb_build_object(
  'notas',(SELECT count(*) FROM public.notas WHERE matricula_id=v_m.id),
  'avaliacoes',(SELECT count(*) FROM public.notas_avaliacoes WHERE matricula_id=v_m.id),
  'pedidos_melhoria',(SELECT count(*) FROM public.melhoria_nota_pedidos WHERE matricula_id=v_m.id),
  'pautas_turma_origem',(SELECT count(*) FROM public.pautas_oficiais WHERE turma_id=v_origem.id),
  'pagamentos',(SELECT count(*) FROM public.pagamentos WHERE aluno_id=v_m.aluno_id AND escola_id=v_escola),
  'cobrancas',(SELECT count(*) FROM public.financeiro_cobrancas WHERE aluno_id=v_m.aluno_id AND escola_id=v_escola),
  'mensalidades',(SELECT count(*) FROM public.mensalidades WHERE matricula_id=v_m.id),
  'contratos',(SELECT count(*) FROM public.financeiro_contratos WHERE matricula_id=v_m.id),
  'lancamentos',(SELECT count(*) FROM public.financeiro_lancamentos WHERE matricula_id=v_m.id),
  'exames',(SELECT count(*) FROM public.exame_resultados WHERE matricula_id=v_m.id),
  'frequencia',(SELECT count(*) FROM public.frequencia_status_periodo WHERE matricula_id=v_m.id)
 ) INTO v_historico_apos;
 IF v_historico_apos IS DISTINCT FROM v_historico THEN
  RAISE EXCEPTION 'INTEGRIDADE: alteração inesperada nos vínculos académicos ou financeiros.';
 END IF;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details,before,after)
 VALUES(v_escola,auth.uid(),'MATRICULA_CLASSE_RETIFICADA','matriculas',v_m.id::text,'secretaria',jsonb_build_object('motivo',v_motivo,'tipo','retificacao_classe','historico_preservado',v_historico,'matricula_id_preservado',v_m.id,'aluno_id_preservado',v_m.aluno_id,'sessao_preservada',v_m.session_id,'confirmacao_historico',p_confirmar_historico,'mensalidades_abertas',v_abertas,'mensalidades_reprecificadas',v_reprecificadas,'mensalidades_para_revisao',v_revisao_manual,'tabela_destino_id',v_tabela_destino,'propina_destino',v_valor_destino),jsonb_build_object('turma_id',v_origem.id,'classe_id',v_origem.classe_id),jsonb_build_object('turma_id',v_destino.id,'classe_id',v_destino.classe_id));
 RETURN v_m.id;
END;
$$;
REVOKE ALL ON FUNCTION public.retificar_classe_matricula(uuid,uuid,text,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.retificar_classe_matricula(uuid,uuid,text,boolean) TO authenticated;

-- Retire the historical mutation switch from the Super Admin path. Keep the
-- RPC signature/result shape, but use the same guarded enrollment writers.
CREATE OR REPLACE FUNCTION public.super_admin_reclassificar_aluno_turma(
 p_matricula_id uuid,p_turma_destino_id uuid,p_reprecificar_abertas boolean DEFAULT true,
 p_reprecificar_pagas boolean DEFAULT false,p_motivo text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $admin$
DECLARE
 v_m public.matriculas%ROWTYPE; v_target public.turmas%ROWTYPE; v_source public.turmas%ROWTYPE;
 v_locked integer; v_details jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.check_super_admin_role(),false)
 THEN RAISE EXCEPTION 'AUTH: Somente Super Admin.'; END IF;
 IF coalesce(p_reprecificar_pagas,false) OR p_reprecificar_abertas IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'FINANCEIRO: sincronização de títulos abertos obrigatória; pagamentos históricos imutáveis.'; END IF;
 SELECT * INTO STRICT v_m FROM public.matriculas WHERE id=p_matricula_id;
 IF v_m.turma_id IS NULL OR v_m.ativo IS DISTINCT FROM true
   OR public.canonicalize_matricula_status_text(v_m.status) IS DISTINCT FROM 'ativo'
 THEN RAISE EXCEPTION 'DATA: matrícula activa obrigatória.'; END IF;
 IF v_m.turma_id=p_turma_destino_id THEN RETURN jsonb_build_object('ok',true,'matricula_id',v_m.id,'matriculas_atualizadas',0); END IF;
 PERFORM 1 FROM public.turmas t WHERE t.escola_id=v_m.escola_id AND t.id IN(v_m.turma_id,p_turma_destino_id) ORDER BY t.id FOR UPDATE;
 GET DIAGNOSTICS v_locked=ROW_COUNT;
 IF v_locked<>2 THEN RAISE EXCEPTION 'DATA: destino não pertence à escola.'; END IF;
 PERFORM 1 FROM public.matriculas m WHERE m.id=v_m.id AND m.escola_id=v_m.escola_id
  AND m.turma_id=v_m.turma_id AND m.session_id=v_m.session_id AND m.ativo IS TRUE FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'CONFLICT: matrícula alterada.' USING ERRCODE='40001'; END IF;
 SELECT * INTO STRICT v_source FROM public.turmas WHERE id=v_m.turma_id AND escola_id=v_m.escola_id;
 SELECT * INTO STRICT v_target FROM public.turmas WHERE id=p_turma_destino_id AND escola_id=v_m.escola_id;
 IF v_target.session_id IS DISTINCT FROM v_m.session_id OR v_target.ano_letivo IS DISTINCT FROM v_m.ano_letivo
    OR v_target.capacidade_maxima IS NULL OR v_target.capacidade_maxima<=0
    OR (SELECT count(*) FROM public.matriculas m WHERE m.escola_id=v_m.escola_id AND m.turma_id=v_target.id AND m.ativo) >= v_target.capacidade_maxima
 THEN RAISE EXCEPTION 'DATA: destino incompatível ou sem vagas.'; END IF;
 -- Cross-class corrections retain the existing academic-evidence and nonce
 -- contract; do not grant a privileged shortcut around it.
 IF v_source.classe_id IS DISTINCT FROM v_target.classe_id OR v_source.curso_id IS DISTINCT FROM v_target.curso_id
 THEN RAISE EXCEPTION 'DATA: utilizar a rectificação de classe autorizada no contexto da escola.'; END IF;
 UPDATE public.matriculas SET turma_id=v_target.id,updated_at=now(),updated_by=auth.uid()
 WHERE id=v_m.id AND escola_id=v_m.escola_id;
 SELECT al.details INTO STRICT v_details FROM public.audit_logs al WHERE al.escola_id=v_m.escola_id
 AND al.entity_id=v_m.id::text AND al.action='MATRICULA_FINANCEIRO_SINCRONIZADO'
 AND al.details->>'txid'=txid_current()::text
 AND al.details->>'turma_origem_id'=v_source.id::text AND al.details->>'turma_destino_id'=v_target.id::text ORDER BY al.created_at DESC,al.id DESC LIMIT 1;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
 VALUES(v_m.escola_id,auth.uid(),'SUPER_ADMIN_RECLASSIFICAR_ALUNO_TURMA','matriculas',v_m.id::text,'super_admin',
   v_details||jsonb_build_object('motivo',p_motivo));
 RETURN jsonb_build_object('ok',true,'matricula_id',v_m.id,'aluno_id',v_m.aluno_id,
   'turma_origem_id',v_source.id,'turma_destino_id',v_target.id,'turma_destino_nome',v_target.nome,
   'tabela_id',v_details->'tabela_destino_id','valor_novo',v_details->'propina_destino',
   'matriculas_atualizadas',1,'mensalidades_turma_atualizadas',(v_details->>'sincronizadas')::int,
   'mensalidades_abertas_reprecificadas',0,'mensalidades_pagas_reprecificadas',0,'pagamentos_reprecificados',0,
   'lancamentos_reprecificados',0,'mensalidades_para_revisao',(v_details->>'pendentes_protegidas')::int);
END;
$admin$;
REVOKE ALL ON FUNCTION public.super_admin_reclassificar_aluno_turma(uuid,uuid,boolean,boolean,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.super_admin_reclassificar_aluno_turma(uuid,uuid,boolean,boolean,text) TO authenticated;

-- Existing Super Admin operational surface can query technical cases with
-- explicit school/student scope; no administrative or student client can
-- mutate the private queue directly.
CREATE OR REPLACE FUNCTION public.super_admin_mensalidades_transfer_revisao(p_escola_id uuid,p_aluno_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $list$
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.check_super_admin_role(),false)
 THEN RAISE EXCEPTION 'AUTH: Somente Super Admin.' USING ERRCODE='42501'; END IF;
 IF p_escola_id IS NULL OR p_aluno_id IS NULL THEN RAISE EXCEPTION 'DATA: contexto obrigatório.'; END IF;
 RETURN coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.created_at,q.mensalidade_id)
 FROM (SELECT h.mensalidade_id,h.matricula_id,h.turma_origem_id,h.turma_destino_id,h.motivo,h.created_at,
             m.status,m.valor,m.valor_pago_total,m.data_vencimento
       FROM internal.mensalidade_transfer_holds h JOIN public.mensalidades m
         ON m.id=h.mensalidade_id AND m.escola_id=h.escola_id AND m.aluno_id=h.aluno_id
       WHERE h.escola_id=p_escola_id AND h.aluno_id=p_aluno_id
       ORDER BY h.created_at,h.mensalidade_id LIMIT 100) q),'[]'::jsonb);
END;
$list$;
REVOKE ALL ON FUNCTION public.super_admin_mensalidades_transfer_revisao(uuid,uuid) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.super_admin_mensalidades_transfer_revisao(uuid,uuid) TO authenticated;

-- Restricted deterministic retry. No arbitrary manual "unblock" or price
-- input. Cases with financial evidence or special discounts remain held.
CREATE OR REPLACE FUNCTION public.super_admin_reconciliar_mensalidade_transferida(p_escola_id uuid,p_mensalidade_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $retry$
DECLARE
 v_h internal.mensalidade_transfer_holds%ROWTYPE;
 v_m public.matriculas%ROWTYPE; v_bill public.mensalidades%ROWTYPE; v_after public.mensalidades%ROWTYPE;
 v_source public.turmas%ROWTYPE; v_target public.turmas%ROWTYPE;
 v_price public.financeiro_tabelas%ROWTYPE; v_origin public.financeiro_tabelas%ROWTYPE;
 v_ids uuid[];
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.check_super_admin_role(),false)
 THEN RAISE EXCEPTION 'AUTH: Somente Super Admin.' USING ERRCODE='42501'; END IF;
 SELECT * INTO v_h FROM internal.mensalidade_transfer_holds WHERE escola_id=p_escola_id AND mensalidade_id=p_mensalidade_id;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',true,'estado','sem_bloqueio'); END IF;
 SELECT * INTO v_m FROM public.matriculas WHERE id=v_h.matricula_id AND escola_id=p_escola_id AND aluno_id=v_h.aluno_id FOR UPDATE;
 IF NOT FOUND OR v_m.ativo IS DISTINCT FROM true OR v_m.turma_id IS DISTINCT FROM v_h.turma_destino_id
 THEN RETURN jsonb_build_object('ok',false,'estado','contexto_alterado'); END IF;
 IF NOT pg_try_advisory_xact_lock(hashtextextended('financeiro:student:'||p_escola_id::text||':'||v_h.aluno_id::text,0))
 THEN RAISE EXCEPTION 'FINANCEIRO: operação concorrente.' USING ERRCODE='40001'; END IF;
 SELECT * INTO v_bill FROM public.mensalidades WHERE id=p_mensalidade_id AND escola_id=p_escola_id
   AND aluno_id=v_h.aluno_id AND matricula_id=v_m.id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'estado','contexto_alterado'); END IF;
 PERFORM 1 FROM internal.mensalidade_transfer_holds h WHERE h.mensalidade_id=v_bill.id AND h.escola_id=p_escola_id
   AND h.turma_destino_id=v_m.turma_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'estado','contexto_alterado'); END IF;
 IF v_bill.ano_letivo IS DISTINCT FROM v_m.ano_letivo::text
   OR v_bill.status NOT IN ('pendente','atrasado') OR v_bill.valor_pago_total IS DISTINCT FROM 0
   OR v_bill.fiscal_documento_id IS NOT NULL OR coalesce(v_bill.status_fiscal,'pending')<>'pending'
   OR coalesce(v_m.percentagem_desconto,0)<>0 OR coalesce(v_m.bolsa_integral,false)
   OR coalesce(v_m.bolsa_parcial_percentagem,0)<>0 OR coalesce(v_m.bolsa_parcial_periodos,'[]'::jsonb)<>'[]'::jsonb
   OR coalesce(v_bill.desconto_aplicado,0)<>0 OR coalesce(v_bill.bolsa_isencao_integral,false)
   OR v_bill.valor IS NULL OR v_bill.valor_previsto IS DISTINCT FROM v_bill.valor
   OR (v_bill.valor_original IS NOT NULL AND v_bill.valor_original IS DISTINCT FROM v_bill.valor)
   OR EXISTS(SELECT 1 FROM public.financeiro_contratos c WHERE c.escola_id=p_escola_id AND c.matricula_id=v_m.id AND coalesce(c.desconto_percentual,0)<>0)
   OR EXISTS(SELECT 1 FROM public.pagamentos p WHERE p.escola_id=p_escola_id AND p.mensalidade_id=v_bill.id)
   OR EXISTS(SELECT 1 FROM public.financeiro_pagamento_alocacoes p WHERE p.escola_id=p_escola_id AND p.mensalidade_id=v_bill.id)
   OR EXISTS(SELECT 1 FROM public.financeiro_cobrancas p WHERE p.escola_id=p_escola_id AND p.mensalidade_id=v_bill.id)
   OR EXISTS(SELECT 1 FROM public.documentos_emitidos p WHERE p.escola_id=p_escola_id AND p.mensalidade_id=v_bill.id)
   OR EXISTS(SELECT 1 FROM public.payment_references p WHERE p.school_id=p_escola_id AND p.obligation_id=v_bill.id)
   OR EXISTS(SELECT 1 FROM public.finance_payment_intents p WHERE p.escola_id=p_escola_id AND p.mensalidade_id=v_bill.id)
   OR EXISTS(SELECT 1 FROM public.pagamento_intents p WHERE p.escola_id=p_escola_id AND p.aluno_id=v_h.aluno_id
       AND (p.meta->>'mensalidade_id'=v_bill.id::text OR coalesce(p.status,'') NOT IN ('settled','canceled','cancelado','cancelled','failed','expired')))
 THEN RETURN jsonb_build_object('ok',false,'estado','revisao_financeira_necessaria'); END IF;
 SELECT * INTO v_source FROM public.turmas WHERE id=coalesce(v_bill.turma_id,v_h.turma_origem_id) AND escola_id=p_escola_id AND session_id=v_m.session_id;
 SELECT * INTO v_target FROM public.turmas WHERE id=v_m.turma_id AND escola_id=p_escola_id AND session_id=v_m.session_id;
 IF v_source.id IS NULL OR v_target.id IS NULL THEN RETURN jsonb_build_object('ok',false,'estado','origem_indeterminada'); END IF;
 SELECT array_agg(id ORDER BY id) INTO v_ids FROM (
   SELECT f.id,dense_rank() OVER(ORDER BY CASE WHEN f.session_id=v_m.session_id THEN 0 ELSE 1 END) priority
   FROM public.financeiro_tabelas f WHERE f.escola_id=p_escola_id AND f.ano_letivo=v_m.ano_letivo
    AND (f.session_id=v_m.session_id OR f.session_id IS NULL) AND f.curso_id=v_source.curso_id AND f.classe_id=v_source.classe_id
    AND (v_bill.tabela_id IS NULL OR f.id=v_bill.tabela_id) AND f.valor_mensalidade>=0
 ) ranked WHERE priority=1;
 IF coalesce(cardinality(v_ids),0)<>1 THEN RETURN jsonb_build_object('ok',false,'estado','origem_indeterminada'); END IF;
 SELECT * INTO STRICT v_origin FROM public.financeiro_tabelas WHERE id=v_ids[1] AND escola_id=p_escola_id FOR SHARE;
 IF v_origin.valor_mensalidade IS DISTINCT FROM v_bill.valor THEN RETURN jsonb_build_object('ok',false,'estado','valor_origem_divergente'); END IF;
 SELECT array_agg(id ORDER BY id) INTO v_ids FROM (
   SELECT f.id,dense_rank() OVER(ORDER BY CASE WHEN f.session_id=v_m.session_id THEN 0 ELSE 1 END) priority
   FROM public.financeiro_tabelas f WHERE f.escola_id=p_escola_id AND f.ano_letivo=v_m.ano_letivo
     AND (f.session_id=v_m.session_id OR f.session_id IS NULL) AND f.curso_id=v_target.curso_id AND f.classe_id=v_target.classe_id AND f.valor_mensalidade>=0
 ) ranked WHERE priority=1;
 IF coalesce(cardinality(v_ids),0)<>1 THEN RETURN jsonb_build_object('ok',false,'estado','destino_indeterminado'); END IF;
 SELECT * INTO STRICT v_price FROM public.financeiro_tabelas WHERE id=v_ids[1] AND escola_id=p_escola_id FOR SHARE;
 UPDATE public.mensalidades SET turma_id=v_target.id,tabela_id=v_price.id,valor=v_price.valor_mensalidade,
    valor_previsto=v_price.valor_mensalidade,valor_original=v_price.valor_mensalidade,desconto_aplicado=0
 WHERE id=v_bill.id AND escola_id=p_escola_id RETURNING * INTO STRICT v_after;
 IF v_after.turma_id IS DISTINCT FROM v_m.turma_id OR v_after.valor_pago_total IS DISTINCT FROM 0
   OR v_after.status NOT IN ('pendente','atrasado','isento')
   OR (v_after.status IN ('pendente','atrasado') AND (v_after.valor IS DISTINCT FROM v_price.valor_mensalidade
     OR v_after.valor_previsto IS DISTINCT FROM v_price.valor_mensalidade))
 THEN RAISE EXCEPTION 'FINANCEIRO: pós-condição de reconciliação violada.'; END IF;
 DELETE FROM internal.mensalidade_transfer_holds WHERE mensalidade_id=v_bill.id AND escola_id=p_escola_id;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details,before,after)
 VALUES(p_escola_id,auth.uid(),'MATRICULA_FINANCEIRO_REVISAO_RESOLVIDA','mensalidades',v_bill.id::text,'super_admin',
    jsonb_build_object('motivo_original',v_h.motivo,'matricula_id',v_m.id),
    jsonb_build_object('turma_id',v_bill.turma_id,'valor',v_bill.valor),
    jsonb_build_object('turma_id',v_after.turma_id,'valor',v_after.valor,'status',v_after.status));
 RETURN jsonb_build_object('ok',true,'estado','resolvida','mensalidade_id',v_bill.id);
END;
$retry$;
REVOKE ALL ON FUNCTION public.super_admin_reconciliar_mensalidade_transferida(uuid,uuid) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.super_admin_reconciliar_mensalidade_transferida(uuid,uuid) TO authenticated;

COMMIT;
