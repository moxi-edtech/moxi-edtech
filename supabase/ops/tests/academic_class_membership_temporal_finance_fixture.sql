-- Reduced local schema for actual installed same-class finance trigger.
-- Fiscal and receipt rows use exact IDs and representative full-row
-- fingerprints; this fixture is not an AGT/fiscal issuance test.
ALTER TABLE public.matriculas ADD COLUMN percentagem_desconto numeric DEFAULT 0,ADD COLUMN bolsa_integral boolean DEFAULT false,
 ADD COLUMN bolsa_parcial_percentagem numeric DEFAULT 0,ADD COLUMN bolsa_parcial_periodos jsonb DEFAULT '[]';
ALTER TABLE public.audit_logs ADD COLUMN created_at timestamptz DEFAULT now();
CREATE TABLE public.mensalidades(id uuid PRIMARY KEY,created_at timestamptz DEFAULT now(),aluno_id uuid,valor numeric,data_vencimento date,status text CHECK(status IN('pendente','pago_parcial','pago','isento','cancelado')),
 escola_id uuid,turma_id uuid,ano_letivo text,mes_referencia smallint,ano_referencia int,valor_previsto numeric,valor_pago_total numeric,
 data_pagamento_efetiva date,observacoes text,updated_at timestamptz DEFAULT now(),matricula_id uuid,metodo_pagamento text,observacao text,
 updated_by uuid,valor_original numeric,desconto_aplicado numeric,tabela_id uuid,status_fiscal text CHECK(status_fiscal IS NULL OR status_fiscal IN('pending','ok','failed')),fiscal_documento_id uuid,fiscal_error text,bolsa_isencao_integral boolean DEFAULT false);
CREATE TABLE public.pagamentos(id uuid PRIMARY KEY,escola_id uuid,aluno_id uuid,mensalidade_id uuid,valor_pago numeric,status text,pagamento_intent_id uuid,fiscal_documento_id uuid,meta jsonb,settled_at timestamptz,CHECK(status<>'settled' OR settled_at IS NOT NULL));
CREATE TABLE public.financeiro_pagamento_alocacoes(id uuid PRIMARY KEY,escola_id uuid,pagamento_id uuid,mensalidade_id uuid,fiscal_documento_origem_id uuid,valor_bruto_aoa numeric CHECK(valor_bruto_aoa>0),valor_liquido_aoa numeric,valor_imposto_aoa numeric,natureza text CHECK(natureza IN('aplicacao','reversao')),alocacao_origem_id uuid,CHECK((natureza='aplicacao' AND alocacao_origem_id IS NULL) OR (natureza='reversao' AND alocacao_origem_id IS NOT NULL)),CHECK((fiscal_documento_origem_id IS NULL AND valor_liquido_aoa IS NULL AND valor_imposto_aoa IS NULL) OR (fiscal_documento_origem_id IS NOT NULL AND valor_liquido_aoa>=0 AND valor_imposto_aoa>=0 AND round(valor_liquido_aoa+valor_imposto_aoa,2)=round(valor_bruto_aoa,2))));
CREATE TABLE public.financeiro_recibo_alocacoes(id uuid PRIMARY KEY,escola_id uuid,pagamento_id uuid,recibo_documento_id uuid,alocacao_id uuid,fiscal_documento_origem_id uuid,valor_bruto_aoa numeric,valor_liquido_aoa numeric,valor_imposto_aoa numeric);
CREATE TABLE public.documentos_emitidos(id uuid PRIMARY KEY,escola_id uuid,aluno_id uuid,mensalidade_id uuid,dados_snapshot jsonb);
CREATE TABLE public.financeiro_cobrancas(id uuid PRIMARY KEY,escola_id uuid,aluno_id uuid,mensalidade_id uuid,status text,mensagem text);
CREATE TABLE public.payment_references(id uuid PRIMARY KEY,school_id uuid,obligation_id uuid,status text,reference text,amount numeric);
CREATE TABLE public.finance_payment_intents(id uuid PRIMARY KEY,escola_id uuid,aluno_id uuid,mensalidade_id uuid,status text,amount numeric);
CREATE TABLE public.pagamento_intents(id uuid PRIMARY KEY,escola_id uuid,aluno_id uuid,status text,meta jsonb,amount numeric);
CREATE TABLE public.financeiro_tabelas(id uuid PRIMARY KEY,escola_id uuid,ano_letivo int,curso_id uuid,classe_id uuid,session_id uuid,valor_mensalidade numeric);
CREATE TABLE public.financeiro_contratos(id uuid PRIMARY KEY,escola_id uuid,aluno_id uuid,matricula_id uuid,desconto_percentual numeric);
CREATE TABLE public.fiscal_escola_bindings(id uuid PRIMARY KEY,escola_id uuid,empresa_id uuid);
CREATE TABLE public.fiscal_documentos(id uuid PRIMARY KEY,empresa_id uuid,numero bigint,tipo_documento text,status text,total_bruto_aoa numeric,payload jsonb);
CREATE TABLE public.fiscal_documento_itens(id uuid PRIMARY KEY,empresa_id uuid,documento_id uuid,linha_no int,descricao text,total_bruto_aoa numeric);
CREATE TABLE public.fiscal_documentos_eventos(id uuid PRIMARY KEY,empresa_id uuid,documento_id uuid,tipo_evento text,payload jsonb);
CREATE TABLE public.fiscal_agt_submission_documentos(id uuid PRIMARY KEY,empresa_id uuid,documento_id uuid,validation_status text,error_list jsonb);
CREATE TABLE internal.mensalidade_transfer_holds(mensalidade_id uuid PRIMARY KEY,escola_id uuid,aluno_id uuid,matricula_id uuid,turma_origem_id uuid,
 turma_destino_id uuid,motivo text,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now());
SET check_function_bodies=false;
CREATE OR REPLACE FUNCTION internal.mensalidade_em_revisao_v1(p_bill mensalidades, p_enrollment matriculas)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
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
$function$;
REVOKE ALL ON FUNCTION internal.mensalidade_em_revisao_v1(mensalidades,matriculas) FROM PUBLIC,anon,authenticated,service_role;



CREATE OR REPLACE FUNCTION internal.sync_matricula_financeiro_turma_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
   AND mn.ano_letivo=NEW.ano_letivo::text AND mn.status IN ('pendente','atrasado','pago_parcial','pago_parcial')
 ) THEN
   -- Same precedence as the previous rectification RPC; reject ambiguous ties.
   SELECT array_agg(f.id) INTO v_price_ids
 FROM public.financeiro_resolver_preco_v1(NEW.escola_id,NEW.ano_letivo,v_target.curso_id,v_target.classe_id) f
 WHERE f.valor_mensalidade>=0;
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
     AND mn.status IN ('pendente','atrasado','pago_parcial','pago_parcial')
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
$function$;
REVOKE ALL ON FUNCTION internal.sync_matricula_financeiro_turma_v1() FROM PUBLIC,anon,authenticated,service_role;



CREATE OR REPLACE FUNCTION public.canonicalize_matricula_status_text(input text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v text := lower(btrim(coalesce(input,'')));
BEGIN
 IF v IN ('ativo','ativa','active','em_andamento','matriculado') THEN RETURN 'ativo'; END IF;
 IF v IN ('concluido','concluida','encerrado','encerrada') THEN RETURN 'concluido'; END IF;
 IF v IN ('pendente','aguardando') THEN RETURN 'pendente'; END IF;
 IF v IN ('rascunho','transferido','anulado','trancado','desistente') THEN RETURN v; END IF;
 IF v='transferida' THEN RETURN 'transferido'; END IF;
 IF v='anulada' THEN RETURN 'anulado'; END IF;
 IF v IN ('reprovado','reprovada','reprovado_por_faltas','aprovado','aprovada','graduado','graduada') THEN
   RAISE EXCEPTION 'ACADEMIC_RESULT_NOT_ENROLLMENT_STATUS: resultado pertence ao historico (%)',v USING ERRCODE='23514';
 END IF;
 RAISE EXCEPTION 'MATRICULA_STATUS_INVALID: valor invalido (%)',coalesce(nullif(v,''),'<vazio>') USING ERRCODE='23514';
END;
$function$;
REVOKE ALL ON FUNCTION public.canonicalize_matricula_status_text(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.canonicalize_matricula_status_text(text) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.canonicalize_matricula_status_text(text) TO anon,authenticated,service_role;
SET check_function_bodies=true;
CREATE TRIGGER trg_sync_matricula_financeiro_turma_v1 AFTER UPDATE OF turma_id ON public.matriculas
 FOR EACH ROW WHEN (OLD.turma_id IS DISTINCT FROM NEW.turma_id) EXECUTE FUNCTION internal.sync_matricula_financeiro_turma_v1();

-- Four fictitious learners, two parallel classes, one canonical price.
DO $seed$
DECLARE s uuid:='00000000-0000-4000-8000-000000000001'; y uuid:='00000000-0000-4000-8000-000000000002';
 src uuid:='00000000-0000-4000-8000-000000000250'; dst uuid:='00000000-0000-4000-8000-000000000251'; cl uuid:='00000000-0000-4000-8000-000000000222'; course uuid:='00000000-0000-4000-8000-000000000100';
 m1 uuid:='00000000-0000-4000-8000-000000000252'; a1 uuid:='00000000-0000-4000-8000-000000000253';
 m2 uuid:='00000000-0000-4000-8000-000000000254'; a2 uuid:='00000000-0000-4000-8000-000000000255';
 m3 uuid:='00000000-0000-4000-8000-000000000256'; a3 uuid:='00000000-0000-4000-8000-000000000257';
 m4 uuid:='00000000-0000-4000-8000-000000000258'; a4 uuid:='00000000-0000-4000-8000-000000000259';
 paid uuid:='00000000-0000-4000-8000-000000000260'; partial uuid:='00000000-0000-4000-8000-000000000261'; clean uuid:='00000000-0000-4000-8000-000000000262';
 external uuid:='00000000-0000-4000-8000-000000000263'; legacy uuid:='00000000-0000-4000-8000-000000000264'; race uuid:='00000000-0000-4000-8000-000000000265';
 price uuid:='00000000-0000-4000-8000-000000000266'; payment uuid:='00000000-0000-4000-8000-000000000267';
 alloc uuid:='00000000-0000-4000-8000-000000000268'; company uuid:='00000000-0000-4000-8000-000000000269';
 fiscal_inv uuid:='00000000-0000-4000-8000-000000000270'; fiscal_receipt uuid:='00000000-0000-4000-8000-000000000271';
 intent uuid:='00000000-0000-4000-8000-000000000272'; paid_payment uuid:=gen_random_uuid(); legacy_payment uuid:=gen_random_uuid(); race_payment uuid:=gen_random_uuid();
 yr int:=extract(year from statement_timestamp()); due date:=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date;
BEGIN
 INSERT INTO public.turmas(id,escola_id,session_id,ano_letivo_id,ano_letivo,status_validacao,status_fecho,classe_id,curso_id)
 VALUES(src,s,y,y,yr,'ativo','ABERTO',cl,course),(dst,s,y,y,yr,'ativo','ABERTO',cl,course);
 INSERT INTO public.matriculas(id,escola_id,aluno_id,turma_id,session_id,ano_letivo)
 VALUES(m1,s,a1,src,y,yr),(m2,s,a2,src,y,yr),(m3,s,a3,src,y,yr),(m4,s,a4,src,y,yr);
 INSERT INTO public.financeiro_tabelas VALUES(price,s,yr,course,cl,y,80);
 INSERT INTO public.fiscal_escola_bindings VALUES(gen_random_uuid(),s,company);
 INSERT INTO public.fiscal_documentos VALUES(fiscal_inv,company,1,'FT','emitido',80,'{"fixture":"invoice"}'),(fiscal_receipt,company,2,'RC','emitido',30,'{"fixture":"receipt"}');
 INSERT INTO public.fiscal_documento_itens VALUES(gen_random_uuid(),company,fiscal_inv,1,'Propina',80);
 INSERT INTO public.fiscal_documentos_eventos VALUES(gen_random_uuid(),company,fiscal_inv,'emitido','{}');
 INSERT INTO public.fiscal_agt_submission_documentos VALUES(gen_random_uuid(),company,fiscal_inv,'validated','[]');
 INSERT INTO public.mensalidades(id,escola_id,aluno_id,matricula_id,turma_id,ano_letivo,status,valor,valor_previsto,valor_pago_total,valor_original,
 desconto_aplicado,tabela_id,data_vencimento,status_fiscal,fiscal_documento_id)
 VALUES(paid,s,a1,m1,src,yr::text,'pago',80,80,80,80,0,price,due,'pending',NULL),
 (partial,s,a1,m1,src,yr::text,'pago_parcial',80,80,30,80,0,price,due,'ok',fiscal_inv),
 (clean,s,a1,m1,src,yr::text,'pendente',80,80,0,80,0,price,due,'pending',NULL),
 (external,s,a2,m2,src,yr::text,'pendente',80,80,0,80,0,price,due,'pending',NULL),
 (legacy,s,a3,m3,src,yr::text,'pago_parcial',80,80,20,80,0,price,due,'pending',NULL),
 (race,s,a4,m4,src,yr::text,'pago_parcial',80,80,10,80,0,price,due,'pending',NULL);
 INSERT INTO public.pagamento_intents VALUES(intent,s,a1,'settled',jsonb_build_object('mensalidade_id',partial),30);
 INSERT INTO public.pagamentos VALUES(payment,s,a1,partial,30,'settled',intent,fiscal_receipt,'{"fixture":"payment"}',now()),(paid_payment,s,a1,paid,80,'settled',NULL,NULL,'{"fixture":"paid"}',now()),(legacy_payment,s,a3,legacy,20,'settled',NULL,NULL,'{"fixture":"legacy"}',now()),(race_payment,s,a4,race,10,'settled',NULL,NULL,'{"fixture":"race"}',now());
 INSERT INTO public.financeiro_pagamento_alocacoes VALUES(alloc,s,payment,partial,fiscal_inv,30,30,0,'aplicacao',NULL),(gen_random_uuid(),s,paid_payment,paid,NULL,80,NULL,NULL,'aplicacao',NULL),(gen_random_uuid(),s,legacy_payment,legacy,NULL,20,NULL,NULL,'aplicacao',NULL),(gen_random_uuid(),s,race_payment,race,NULL,10,NULL,NULL,'aplicacao',NULL);
 INSERT INTO public.financeiro_recibo_alocacoes VALUES(gen_random_uuid(),s,payment,fiscal_receipt,alloc,fiscal_inv,30,30,0);
 INSERT INTO public.documentos_emitidos VALUES(gen_random_uuid(),s,a1,partial,'{"fixture":"receipt"}');
 INSERT INTO public.financeiro_cobrancas VALUES(gen_random_uuid(),s,a1,partial,'sent','fixture');
 INSERT INTO public.payment_references VALUES(gen_random_uuid(),s,external,'active','fixture-only',80);
END $seed$;
