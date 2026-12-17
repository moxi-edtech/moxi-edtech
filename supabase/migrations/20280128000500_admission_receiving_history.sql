BEGIN;
-- Read-only projection. Existing manual history and ledger remain the writers' sources.
-- Do not reinterpret an enrolment status as a financial settlement.
CREATE VIEW public.vw_recebimentos_historico_unificado_v1
WITH (security_invoker=true) AS
WITH scope AS (
  SELECT public.current_tenant_escola_id() AS escola_id
  WHERE auth.uid() IS NOT NULL
    AND public.klasse_auth_session_live()
    AND public.user_has_role_in_school(public.current_tenant_escola_id(),
       ARRAY['secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin_escola','admin','staff_admin'])
), admission_rows AS (
  SELECT p.id,p.escola_id,p.aluno_id,p.status,p.valor_pago,p.created_at,p.settled_at,p.reference,p.evidence_url,p.meta,
    m.id AS matricula_id,
    coalesce(nullif(p.meta->>'batch_idempotency_key',''),p.id::text) AS operation_key,
    CASE WHEN pg_input_is_valid(p.meta->>'valor_total','numeric')
          AND p.meta->>'valor_total' ~ '^[0-9]+([.][0-9]+)?$'
         THEN (p.meta->>'valor_total')::numeric END AS expected_total
  FROM public.pagamentos p
  JOIN scope s ON s.escola_id=p.escola_id
  JOIN public.matriculas m ON m.escola_id=p.escola_id AND m.aluno_id=p.aluno_id
    AND m.id=CASE WHEN pg_input_is_valid(p.meta->>'matricula_id','uuid') THEN (p.meta->>'matricula_id')::uuid END
  WHERE p.meta->>'origem'='admissao'
), admission_groups AS (
  SELECT r.escola_id,r.aluno_id,r.matricula_id,r.operation_key,
    (array_agg(r.id ORDER BY r.id))[1] AS pagamento_id,
    count(*)::integer AS quantidade_itens,sum(r.valor_pago)::numeric AS valor_declarado,
    max(r.reference) AS reference,max(r.created_at) AS registado_em,
    CASE WHEN bool_and(r.status='settled' AND r.settled_at IS NOT NULL) THEN max(r.settled_at) END AS decidido_em,
    CASE WHEN bool_and(r.status='settled') AND count(r.expected_total)=count(*)
               AND min(r.expected_total)=max(r.expected_total)
               AND sum(r.valor_pago)=max(r.expected_total) THEN 'approved'
         WHEN bool_and(r.status='rejected') THEN 'rejected'
         WHEN bool_and(r.status='pending') THEN 'other'
         WHEN bool_or(r.status='settled') THEN 'mixed'
         ELSE 'other' END::text AS estado,
    CASE WHEN count(r.evidence_url)=count(*) AND count(DISTINCT r.evidence_url)=1 THEN max(r.evidence_url) END AS proof_locator
  FROM admission_rows r GROUP BY r.escola_id,r.aluno_id,r.matricula_id,r.operation_key
)
SELECT h.pagamento_id,h.escola_id,h.aluno_id,h.aluno_nome,h.tipo_entidade,h.quantidade_itens,h.valor_declarado,
  h.competencias,h.servico_nome,h.reference,h.enviado_em,h.decidido_em,h.registado_em,h.estado,
  NULL::uuid AS candidatura_id,true AS proof_available
FROM public.vw_recebimentos_manuais_historico h JOIN scope s ON s.escola_id=h.escola_id
-- Admission batch instalments already participate in the grouped checkout below.
WHERE NOT EXISTS(SELECT 1 FROM admission_rows r WHERE r.id=h.pagamento_id AND r.escola_id=h.escola_id)
UNION ALL
SELECT g.pagamento_id,g.escola_id,g.aluno_id,
  coalesce(nullif(a.nome_completo,''),nullif(a.nome,''),'Aluno não disponível'),
  'matricula'::text,g.quantidade_itens,g.valor_declarado,
  NULL::text[],'Matrícula'::text,g.reference,
  NULL::timestamptz,g.decidido_em,g.registado_em,g.estado,c.id,
  coalesce(g.proof_locator IS NOT NULL AND g.proof_locator IN
    (c.dados_candidato->'pagamento'->>'comprovativo_path',c.dados_candidato->'pagamento'->>'comprovativo_url'),false)
FROM admission_groups g
LEFT JOIN public.alunos a ON a.escola_id=g.escola_id AND a.id=g.aluno_id
LEFT JOIN LATERAL (
  SELECT ca.id,ca.dados_candidato FROM public.candidaturas ca
  WHERE ca.escola_id=g.escola_id AND ca.aluno_id=g.aluno_id AND ca.matricula_id=g.matricula_id
  ORDER BY ca.id LIMIT 1
) c ON true
UNION ALL
SELECT l.id,l.escola_id,c.aluno_id,coalesce(nullif(c.nome_candidato,''),'Candidato sem nome'),
  'matricula'::text,1,
  NULL::numeric,NULL::text[],'Matrícula'::text,NULL::text,NULL::timestamptz,
  l.created_at,l.created_at,'rejected'::text,c.id,false
FROM public.candidaturas_status_log l
JOIN scope s ON s.escola_id=l.escola_id
JOIN public.candidaturas c ON c.escola_id=l.escola_id AND c.id=l.candidatura_id
WHERE l.metadata->>'origem'='financeiro_candidaturas_rejeitar'
  AND l.from_status IN ('aguardando_pagamento','aguardando_compensacao')
  AND l.to_status='rejeitada';
REVOKE ALL ON public.vw_recebimentos_historico_unificado_v1 FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.vw_recebimentos_historico_unificado_v1 TO authenticated;
COMMENT ON VIEW public.vw_recebimentos_historico_unificado_v1 IS
  'Histórico escolar por operação de recebimento; nenhuma liquidação é inferida da matrícula. Valores e datas históricas desconhecidos permanecem NULL.';

-- The existing canonical transition locks the candidate. Check the snapshot there,
-- not only in a preceding HTTP request. Exact baseline; retain owner and grants.
DO $patch$
DECLARE b text; d text; a text; r text;
BEGIN
 SELECT prosrc,pg_get_functiondef(oid) INTO b,d FROM pg_proc
 WHERE oid='public.admissao_finalizar_matricula(uuid,uuid,uuid,jsonb,text,text,boolean,text)'::regprocedure;
 IF md5(b)<>'65adcbb5557d4c070be4b8b1aa6dd0f5' THEN RAISE EXCEPTION 'ADMISSION_CHECKOUT_BASELINE_DRIFT'; END IF;
 a:=$a$  v_status := lower(coalesce(v_cand.status, ''));$a$;
 r:=$r$  IF v_payment ? 'checkout_revision' THEN
    IF v_cand.updated_at IS DISTINCT FROM (v_payment->>'checkout_revision')::timestamptz
       OR v_cand.status IS DISTINCT FROM v_payment->>'checkout_status'
       OR coalesce(v_cand.dados_candidato->'pagamento','null'::jsonb) IS DISTINCT FROM v_payment->'checkout_snapshot'
       OR v_cand.turma_preferencial_id IS DISTINCT FROM (v_payment->>'checkout_turma')::uuid
    THEN RAISE EXCEPTION 'ADMISSION_CHECKOUT_STALE_REVIEW' USING ERRCODE='40001'; END IF;
    v_payment:=v_payment-ARRAY['checkout_revision','checkout_status','checkout_snapshot','checkout_turma'];
  END IF;
  v_status := lower(coalesce(v_cand.status, ''));$r$;
 IF strpos(d,a)=0 OR (length(d)-length(replace(d,a,'')))/length(a)<>1 THEN RAISE EXCEPTION 'ADMISSION_CHECKOUT_ANCHOR_DRIFT'; END IF;
 EXECUTE replace(d,a,r);
 SELECT prosrc,pg_get_functiondef(oid) INTO b,d FROM pg_proc WHERE oid='public.admissao_reject(uuid,uuid,text,jsonb)'::regprocedure;
 IF md5(b)<>'d18f1a5b1aae1f56926160bfb842df02' THEN RAISE EXCEPTION 'ADMISSION_REJECTION_BASELINE_DRIFT'; END IF;
 a:=$a$   IF v_cand.status = 'rejeitada' THEN$a$;
 r:=$r$   IF p_metadata->>'origem'='financeiro_candidaturas_rejeitar' THEN
     IF NOT coalesce(public.klasse_auth_session_live(),false)
        OR v_cand.status NOT IN ('aguardando_pagamento','aguardando_compensacao')
        OR p_metadata->>'receiving_revision' IS NULL
        OR v_cand.updated_at IS DISTINCT FROM (p_metadata->>'receiving_revision')::timestamptz
     THEN RAISE EXCEPTION 'ADMISSION_CHECKOUT_STALE_REVIEW' USING ERRCODE='40001'; END IF;
   END IF;
   IF v_cand.status = 'rejeitada' THEN$r$;
 IF strpos(d,a)=0 OR (length(d)-length(replace(d,a,'')))/length(a)<>1 THEN RAISE EXCEPTION 'ADMISSION_REJECTION_ANCHOR_DRIFT'; END IF;
 EXECUTE replace(d,a,r);
END $patch$;

-- Reuse the official enrollment, family, payment and settlement writers.
-- One transaction; an exception anywhere rolls back all financial and academic effects.
CREATE OR REPLACE FUNCTION public.admissao_checkout_financeiro_v1(
 p_escola_id uuid,p_candidatura_id uuid,p_turma_id uuid,p_pagamento jsonb,p_idempotency_key text,
 p_observacao text,p_override_capacidade boolean,p_override_motivo text,
 p_servicos_ids uuid[],p_mensalidades_competencias text[],p_revision timestamptz,p_confirm_receiving boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $checkout$
DECLARE
 c public.candidaturas%ROWTYPE; m public.matriculas%ROWTYPE; pay public.pagamentos%ROWTYPE;
 r jsonb; batch jsonb; family jsonb; snapshot jsonb; meta jsonb; items jsonb;
 services jsonb; months jsonb:='[]'::jsonb; actual_months text[];
 service_count integer; service_total numeric; month_total numeric:=0;
 fee numeric; total numeric; paid numeric; declared numeric;
 raw text; expected_raw text; stored_method text; stored_proof text;
 method public.pagamento_metodo; ref text; proof text; partial boolean; amount numeric;
 k text; fk text; group_id uuid; n integer; ledger_total numeric; settled_total numeric;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false)
    OR p_escola_id IS NULL OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
    OR NOT coalesce(public.user_has_role_in_school(p_escola_id,ARRAY['secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin_escola','admin','staff_admin']),false)
 THEN RAISE EXCEPTION 'ADMISSION_CHECKOUT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_candidatura_id IS NULL OR p_turma_id IS NULL OR p_revision IS NULL OR p_confirm_receiving IS NULL
    OR p_override_capacidade IS NULL OR nullif(btrim(p_idempotency_key),'') IS NULL OR length(p_idempotency_key)>200
    OR jsonb_typeof(p_pagamento) IS DISTINCT FROM 'object'
    OR p_servicos_ids IS NULL OR p_mensalidades_competencias IS NULL
    OR cardinality(p_servicos_ids)>20 OR cardinality(p_mensalidades_competencias)>12
    OR (SELECT count(DISTINCT x) FROM unnest(p_servicos_ids) x)<>cardinality(p_servicos_ids)
    OR (SELECT count(DISTINCT x) FROM unnest(p_mensalidades_competencias) x)<>cardinality(p_mensalidades_competencias)
    OR EXISTS(SELECT 1 FROM unnest(p_mensalidades_competencias) x WHERE x !~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
 THEN RAISE EXCEPTION 'ADMISSION_CHECKOUT_INVALID'; END IF;
 ref:=nullif(btrim(p_pagamento->>'referencia'),'');
 proof:=coalesce(nullif(btrim(p_pagamento->>'comprovativo_path'),''),nullif(btrim(p_pagamento->>'comprovativo_url'),''));
 partial:=coalesce((p_pagamento->>'parcial')::boolean,false);
 amount:=nullif(p_pagamento->>'amount','')::numeric;
 IF partial AND (p_confirm_receiving OR cardinality(p_servicos_ids)>0 OR cardinality(p_mensalidades_competencias)>0 OR amount IS NULL OR amount<=0)
 THEN RAISE EXCEPTION 'EXTRAS_REQUIRE_FULL_PAYMENT'; END IF;
 CASE p_pagamento->>'metodo_pagamento'
  WHEN 'CASH' THEN method:='cash'; WHEN 'TPA' THEN method:='tpa'; WHEN 'TRANSFERENCIA' THEN method:='transfer';
  ELSE RAISE EXCEPTION 'ADMISSION_CHECKOUT_INVALID_METHOD';
 END CASE;
 IF method='tpa' AND ref IS NULL THEN RAISE EXCEPTION 'PAYMENT_REFERENCE_REQUIRED'; END IF;
 IF method='transfer' AND proof IS NULL THEN RAISE EXCEPTION 'PAYMENT_EVIDENCE_REQUIRED'; END IF;
 k:=p_idempotency_key; fk:=k||':pagamento';
 PERFORM pg_advisory_xact_lock(hashtextextended('admission-checkout-key:'||p_escola_id::text||':'||k,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('admission-checkout-candidate:'||p_escola_id::text||':'||p_candidatura_id::text,0));
 SELECT * INTO c FROM public.candidaturas WHERE escola_id=p_escola_id AND id=p_candidatura_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'ADMISSION_CHECKOUT_NOT_FOUND' USING ERRCODE='42501'; END IF;
 IF c.status IN ('matriculado','convertida','convertido') THEN RAISE EXCEPTION 'ADMISSION_CHECKOUT_ALREADY_FINALIZED' USING ERRCODE='40001'; END IF;
 IF c.updated_at IS DISTINCT FROM p_revision THEN RAISE EXCEPTION 'ADMISSION_CHECKOUT_STALE_REVIEW' USING ERRCODE='40001'; END IF;
 snapshot:=c.dados_candidato->'pagamento';
 IF p_confirm_receiving THEN
  IF c.status NOT IN ('aguardando_pagamento','aguardando_compensacao') OR c.turma_preferencial_id IS DISTINCT FROM p_turma_id
     OR (method<>'cash' AND c.status<>'aguardando_compensacao') OR p_override_capacidade
     OR cardinality(p_servicos_ids)<>0 OR cardinality(p_mensalidades_competencias)<>0
     OR jsonb_typeof(snapshot) IS DISTINCT FROM 'object'
     OR lower(coalesce(snapshot->>'parcial','false')) IN ('true','1','yes','sim')
  THEN RAISE EXCEPTION 'ADMISSION_CHECKOUT_REVIEW_INVALID'; END IF;
  stored_method:=translate(lower(btrim(coalesce(snapshot->>'metodo',snapshot->>'metodo_pagamento',''))),'éêãáâàóôíú','eeaaaaooiu');
  IF NOT coalesce((method='cash' AND stored_method IN ('cash','dinheiro','numerario')) OR
      (method='tpa' AND stored_method IN ('tpa','mcx','multicaixa')) OR
      (method='transfer' AND stored_method IN ('transfer','transferencia')),false)
  THEN RAISE EXCEPTION 'ADMISSION_CHECKOUT_REVIEW_METHOD_MISMATCH'; END IF;
  raw:=btrim(coalesce(snapshot->>'valor_declarado',snapshot->>'valor',snapshot->>'amount',''));
  expected_raw:=nullif(btrim(snapshot->>'valor_esperado'),'');
  IF raw ~ '^[0-9]+([.][0-9]{1,2})?$' THEN declared:=raw::numeric;
  ELSIF raw ~ '^([0-9]+|[0-9]{1,3}([.][0-9]{3})+)(,[0-9]{1,2})?$' THEN declared:=replace(replace(raw,'.',''),',','.')::numeric;
  ELSE RAISE EXCEPTION 'ADMISSION_CHECKOUT_REVIEW_AMOUNT_INVALID'; END IF;
  IF amount IS NULL OR declared<=0 OR amount<>declared OR amount<>round(amount,2) THEN RAISE EXCEPTION 'ADMISSION_CHECKOUT_AMOUNT_MISMATCH'; END IF;
  IF expected_raw IS NOT NULL THEN
   IF expected_raw ~ '^[0-9]+([.][0-9]{1,2})?$' THEN
    IF expected_raw::numeric<>declared THEN RAISE EXCEPTION 'ADMISSION_CHECKOUT_AMOUNT_MISMATCH'; END IF;
   ELSIF expected_raw ~ '^([0-9]+|[0-9]{1,3}([.][0-9]{3})+)(,[0-9]{1,2})?$' THEN
    IF replace(replace(expected_raw,'.',''),',','.')::numeric<>declared THEN RAISE EXCEPTION 'ADMISSION_CHECKOUT_AMOUNT_MISMATCH'; END IF;
   ELSE RAISE EXCEPTION 'ADMISSION_CHECKOUT_REVIEW_AMOUNT_INVALID'; END IF;
  END IF;
  IF ref IS DISTINCT FROM nullif(btrim(snapshot->>'referencia'),'') THEN RAISE EXCEPTION 'ADMISSION_CHECKOUT_REFERENCE_MISMATCH'; END IF;
  stored_proof:=coalesce(nullif(btrim(snapshot->>'comprovativo_path'),''),nullif(btrim(snapshot->>'comprovativo_url'),''));
  IF stored_proof LIKE 'https://%' THEN stored_proof:=substring(stored_proof from '^https://[^/]+/storage/v1/object/(?:sign|public|authenticated)/candidaturas/([^?#]+)'); END IF;
  IF proof IS DISTINCT FROM stored_proof OR (proof IS NOT NULL AND
      (length(proof)>512 OR strpos(proof,'..')>0 OR proof ~ '[[:cntrl:]?#%]' OR strpos(proof,chr(92))>0 OR right(proof,1)='/'
       OR strpos(proof,p_escola_id::text||'/'||p_candidatura_id::text||'/')<>1
       OR NOT EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id='candidaturas' AND o.name=proof)))
  THEN RAISE EXCEPTION 'ADMISSION_CHECKOUT_PROOF_INVALID'; END IF;
 END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',s.id,'nome',s.nome,'codigo',s.codigo,'preco',s.valor_base,'quantidade',1,'tipo','servico') ORDER BY s.id),'[]'::jsonb),
        count(*),coalesce(sum(s.valor_base),0)
 INTO services,service_count,service_total FROM public.servicos_escola s
 WHERE s.escola_id=p_escola_id AND s.id=ANY(p_servicos_ids) AND s.ativo AND s.valor_base>0;
 IF service_count<>cardinality(p_servicos_ids) THEN RAISE EXCEPTION 'SERVICE_NOT_AVAILABLE'; END IF;
 r:=public.admissao_finalizar_matricula(p_escola_id,p_candidatura_id,p_turma_id,
   (p_pagamento-ARRAY['checkout_revision','checkout_status','checkout_snapshot','checkout_turma'])
     ||jsonb_build_object('checkout_revision',c.updated_at,'checkout_status',c.status,'checkout_snapshot',snapshot,'checkout_turma',c.turma_preferencial_id),
   k,p_observacao,p_override_capacidade,p_override_motivo);
 IF r->>'ok' IS DISTINCT FROM 'true' OR r->>'already_processed'='true'
    OR r->>'candidatura_id' IS DISTINCT FROM p_candidatura_id::text OR r->>'turma_id' IS DISTINCT FROM p_turma_id::text
 THEN RAISE EXCEPTION 'ADMISSION_CHECKOUT_RECONCILIATION_REQUIRED'; END IF;
 SELECT * INTO m FROM public.matriculas WHERE escola_id=p_escola_id AND id=(r->>'matricula_id')::uuid AND aluno_id=(r->>'aluno_id')::uuid AND turma_id=p_turma_id;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.candidaturas z WHERE z.escola_id=p_escola_id AND z.id=p_candidatura_id AND z.matricula_id=m.id AND z.aluno_id=m.aluno_id AND z.status='matriculado')
 THEN RAISE EXCEPTION 'ADMISSION_CHECKOUT_LINK_INVALID'; END IF;
 fee:=(r->>'valor_matricula')::numeric;
 IF fee IS NULL OR fee<=0 THEN RAISE EXCEPTION 'ADMISSION_CHECKOUT_INVALID_PRICE'; END IF;
 group_id:=nullif(c.dados_candidato->>'agregado_familiar_id','')::uuid;
 IF group_id IS NOT NULL THEN
  family:=public.klasse_alterar_agregado_v1(p_escola_id,m.aluno_id,group_id,true,false,NULL,NULL,m.session_id);
  IF family->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'ADMISSION_CHECKOUT_FAMILY_FAILED'; END IF;
 END IF;
 IF cardinality(p_mensalidades_competencias)>0 THEN
  WITH open_months AS (
   SELECT x.id,x.ano_referencia,x.mes_referencia,x.ano_referencia::text||'-'||lpad(x.mes_referencia::text,2,'0') AS competencia,
    greatest(coalesce(x.valor_previsto,x.valor,0)-coalesce(x.valor_pago_total,0),0) AS saldo
   FROM public.mensalidades x
   WHERE x.escola_id=p_escola_id AND x.aluno_id=m.aluno_id AND x.matricula_id=m.id
     AND coalesce(x.valor_previsto,x.valor,0)>coalesce(x.valor_pago_total,0)
     AND lower(coalesce(x.status,'')) NOT IN ('pago','isento','cancelado')
   ORDER BY x.ano_referencia,x.mes_referencia,x.id LIMIT cardinality(p_mensalidades_competencias)
  )
  SELECT array_agg(competencia ORDER BY ano_referencia,mes_referencia,id),
    coalesce(jsonb_agg(jsonb_build_object('id',id,'nome','Propina '||lpad(mes_referencia::text,2,'0')||'/'||ano_referencia::text,'codigo','MENSALIDADE_'||competencia,'preco',saldo,'quantidade',1,'tipo','mensalidade','competencia',competencia) ORDER BY ano_referencia,mes_referencia,id),'[]'::jsonb),coalesce(sum(saldo),0)
  INTO actual_months,months,month_total FROM open_months;
  IF actual_months IS DISTINCT FROM p_mensalidades_competencias THEN RAISE EXCEPTION 'MENSALIDADES_SELECTION_ORDER_INVALID'; END IF;
 END IF;
 total:=fee+service_total+month_total; paid:=CASE WHEN partial THEN amount ELSE total END;
 IF (NOT partial AND amount IS NOT NULL AND amount<>total) OR (partial AND (paid>=fee OR paid<>round(paid,2)))
 THEN RAISE EXCEPTION 'ADMISSION_CHECKOUT_AMOUNT_MISMATCH'; END IF;
 items:=months||services||jsonb_build_array(jsonb_build_object('id',m.id,'nome','Matrícula','codigo','SERV_MATRICULA','preco',fee,'quantidade',1,'tipo','servico'));
 meta:=jsonb_build_object('origem','admissao','tipo_comprovativo','matricula','admission_checkout_v1',p_candidatura_id,'matricula_id',m.id,
   'itens_pagamento',items,'valor_total',total,'valor_matricula',fee,'valor_servicos',service_total,'valor_mensalidades',month_total,
   'mensalidades_competencias',to_jsonb(p_mensalidades_competencias),'valor_registado',paid,'parcial',partial);
 IF NOT partial AND jsonb_array_length(items)>1 THEN
  batch:=public.financeiro_registrar_pagamentos_secretaria_batch(p_escola_id,m.aluno_id,
     (SELECT jsonb_agg(jsonb_build_object('id',e->'id','tipo',e->'tipo','nome',e->'nome','preco',e->'preco') ORDER BY ord) FROM jsonb_array_elements(items) WITH ORDINALITY AS x(e,ord)),
     method,fk,ref,proof,NULL,meta);
  IF batch->>'ok' IS DISTINCT FROM 'true' OR batch#>>'{data,id}' IS NULL THEN RAISE EXCEPTION 'ADMISSION_CHECKOUT_LEDGER_FAILED: %',coalesce(batch->>'code','unknown'); END IF;
  SELECT * INTO pay FROM public.pagamentos WHERE escola_id=p_escola_id AND aluno_id=m.aluno_id AND id=(batch#>>'{data,id}')::uuid;
 ELSE
  SELECT * INTO pay FROM public.financeiro_registrar_pagamento_secretaria(p_escola_id,m.aluno_id,NULL,paid,method,ref,proof,NULL,meta||jsonb_build_object('idempotency_key',fk));
 END IF;
 IF pay.id IS NULL OR pay.escola_id IS DISTINCT FROM p_escola_id OR pay.aluno_id IS DISTINCT FROM m.aluno_id
    OR pay.meta->>'admission_checkout_v1' IS DISTINCT FROM p_candidatura_id::text OR pay.mensalidade_id IS NOT NULL
 THEN RAISE EXCEPTION 'ADMISSION_CHECKOUT_LEDGER_FAILED'; END IF;
 -- No automatic confirmation from an ordinary non-cash checkout.
 IF p_confirm_receiving AND pay.status='pending' THEN
   SELECT * INTO pay FROM public.financeiro_settle_pagamento(p_escola_id,pay.id,
     jsonb_build_object('origem','fila_recebimentos_matricula','candidatura_id',p_candidatura_id,'revision',p_revision));
 END IF;
 SELECT count(*),coalesce(sum(x.valor_pago),0),coalesce(sum(x.valor_pago) FILTER(WHERE x.status='settled'),0)
 INTO n,ledger_total,settled_total FROM public.pagamentos x
 WHERE x.escola_id=p_escola_id AND x.aluno_id=m.aluno_id AND x.meta->>'admission_checkout_v1'=p_candidatura_id::text
    AND (x.idempotency_key=fk OR x.meta->>'batch_idempotency_key'=fk);
 IF n<>(CASE WHEN partial THEN 1 ELSE jsonb_array_length(items) END) OR ledger_total<>paid
    OR (p_confirm_receiving AND (settled_total<>paid OR pay.status<>'settled'))
    OR (method='cash' AND settled_total<>paid) OR pay.status NOT IN ('pending','settled')
 THEN RAISE EXCEPTION 'ADMISSION_CHECKOUT_LEDGER_TOTAL_MISMATCH'; END IF;
 RETURN r||jsonb_build_object('pagamento_id',pay.id,'payment_status',pay.status,'valor_total',total,'valor_mensalidades',month_total,
   'mensalidades_competencias',to_jsonb(p_mensalidades_competencias),'itens_pagamento',items,'familia',family);
END;
$checkout$;
REVOKE ALL ON FUNCTION public.admissao_checkout_financeiro_v1(uuid,uuid,uuid,jsonb,text,text,boolean,text,uuid[],text[],timestamptz,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admissao_checkout_financeiro_v1(uuid,uuid,uuid,jsonb,text,text,boolean,text,uuid[],text[],timestamptz,boolean) TO authenticated;

COMMIT;
