-- Candidate after school_finance_capabilities_v1. No catalog/payment record for a free renewal.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL search_path='';
CREATE TABLE internal.school_finance_free_renewal_previous_v1 (
  signature text PRIMARY KEY, definition text NOT NULL, installed_md5 text NOT NULL
);
ALTER TABLE internal.school_finance_free_renewal_previous_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON internal.school_finance_free_renewal_previous_v1 FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION pg_temp.replace_once(d text, old text, new text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  IF strpos(d,old)=0 OR strpos(substr(d,strpos(d,old)+length(old)),old)>0 THEN
    RAISE EXCEPTION 'FREE_RENEWAL_CONTRACT_DRIFT';
  END IF;
  RETURN replace(d,old,new);
END $$;
DO $install$
DECLARE
  sig constant text := 'public.finalizar_rematricula_balcao(uuid,uuid,uuid,uuid,uuid,uuid)';
  aluno_sig constant text := 'public.aluno_iniciar_rematricula(uuid,uuid[])';
  portal_sig constant text := 'klasse_connect_private.portal_renewal_eligible(uuid,uuid)';
  shared_sig constant text := 'klasse_connect_private.renewal_sms_eligible(uuid,uuid,uuid,boolean)';
  original text; d text; portal text; shared text;
BEGIN
  original := pg_get_functiondef(sig::regprocedure);
  IF md5(original)<>'df897c95f7bf59097d75248b38779f51' THEN RAISE EXCEPTION 'FREE_RENEWAL_FINALIZER_DRIFT'; END IF;
  d := pg_temp.replace_once(original,$a$  v_is_late_enrollment boolean := false;$a$,$b$  v_is_late_enrollment boolean := false;
  v_free boolean := p_pedido_id IS NULL;$b$);
  d := pg_temp.replace_once(d,$a$  SELECT al.ano INTO v_ano_destino$a$,$b$  IF v_free THEN
    IF v_jwt_role IS DISTINCT FROM 'authenticated' OR v_actor_id IS NULL
       OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
       OR NOT coalesce(public.klasse_auth_session_live(),false) THEN
      RAISE EXCEPTION 'AUTH_FORBIDDEN' USING ERRCODE='42501';
    END IF;
    -- Hold the profile's shared lock for the whole operation. Missing profile raises.
    IF internal.school_finance_allows_v1(p_escola_id,'emolument') THEN
      RAISE EXCEPTION 'REMATRICULA_PAYMENT_REQUIRED' USING ERRCODE='23514';
    END IF;
  END IF;
  SELECT al.ano INTO v_ano_destino$b$);
  d := pg_temp.replace_once(d,$a$  -- A closed registration calendar$a$,$b$  IF v_free THEN
    -- Never silently switch an earlier financial operation to free renewal.
    IF EXISTS (SELECT 1 FROM public.servico_pedidos sp
      WHERE sp.escola_id=p_escola_id AND sp.aluno_id=p_aluno_id
        AND sp.servico_codigo='SERV_REMATRICULA' AND sp.status IN ('pending_payment','granted')
        AND (sp.contexto->>'ano_letivo_id'=p_ano_letivo_id::text
          OR sp.contexto->>'ano_letivo'=v_ano_destino::text
          OR sp.contexto IS NULL OR sp.contexto='{}'::jsonb)) THEN
      RAISE EXCEPTION 'REMATRICULA_EXISTING_ORDER_REVIEW' USING ERRCODE='23514';
    END IF;
    IF EXISTS (SELECT 1 FROM public.turmas t WHERE t.id=p_destino_turma_id
        AND t.escola_id=p_escola_id AND lower(coalesce(t.status_validacao,'')) IN ('arquivado','inativo','cancelado')) THEN
      RAISE EXCEPTION 'REMATRICULA_DESTINATION_INACTIVE' USING ERRCODE='23514';
    END IF;
  END IF;

  -- A closed registration calendar$b$);
  d := pg_temp.replace_once(d,$a$  -- Verify completed original enrollment$a$,$b$  IF v_free AND v_destino.id IS NOT NULL AND v_destino.ativo IS TRUE
      AND lower(coalesce(v_destino.status,'')) IN ('ativo','ativa','active') THEN
    IF v_destino.turma_id IS DISTINCT FROM p_destino_turma_id
       OR v_destino.origem_transicao_matricula_id IS DISTINCT FROM p_matricula_origem_id
       OR nullif(btrim(v_destino.numero_matricula::text),'') IS NULL THEN
      RAISE EXCEPTION 'REMATRICULA_DESTINATION_ALREADY_ACTIVE' USING ERRCODE='23514';
    END IF;
    RETURN jsonb_build_object('ok',true,'idempotent',true,'matricula_id',v_destino.id,
      'numero_matricula',v_destino.numero_matricula,'turma_id',v_destino.turma_id,
      'ano_letivo_id',p_ano_letivo_id);
  END IF;
  IF v_free AND v_destino.id IS NOT NULL
     AND v_destino.origem_transicao_matricula_id IS NOT NULL
     AND v_destino.origem_transicao_matricula_id IS DISTINCT FROM p_matricula_origem_id THEN
    RAISE EXCEPTION 'REMATRICULA_SOURCE_INVALID' USING ERRCODE='23514';
  END IF;

  -- Verify completed original enrollment$b$);
  d := pg_temp.replace_once(d,$a$  PERFORM public._assert_rematricula_payment_proof(
    p_escola_id, p_aluno_id, p_matricula_origem_id,
    p_ano_letivo_id, p_destino_turma_id, p_pedido_id,
    v_ano_destino, v_destino.id
  );$a$,$b$  IF NOT v_free THEN
    PERFORM public._assert_rematricula_payment_proof(
      p_escola_id, p_aluno_id, p_matricula_origem_id,
      p_ano_letivo_id, p_destino_turma_id, p_pedido_id,
      v_ano_destino, v_destino.id
    );
  END IF;$b$);
  d := pg_temp.replace_once(d,$a$  UPDATE public.servico_pedidos
     SET status = 'granted', matricula_id = v_destino.id,$a$,$b$  IF v_free THEN
    INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
    VALUES(p_escola_id,v_actor_id,'BALCAO_REMATRICULA_GRATUITA_CONCLUIDA',
      'matriculas',v_destino.id::text,'secretaria',
      jsonb_build_object('origem_matricula_id',p_matricula_origem_id,
        'ano_destino_id',p_ano_letivo_id,'turma_destino_id',p_destino_turma_id,
        'resultado_raa',v_decisao_origem,'matricula_criada',v_criada));
  ELSE
  UPDATE public.servico_pedidos
     SET status = 'granted', matricula_id = v_destino.id,$b$);
  d := pg_temp.replace_once(d,$a$  IF NOT FOUND THEN RAISE EXCEPTION 'Pedido de rematrícula não encontrado'; END IF;$a$,$b$  IF NOT FOUND THEN RAISE EXCEPTION 'Pedido de rematrícula não encontrado'; END IF;
  END IF;$b$);
  EXECUTE d;
  INSERT INTO internal.school_finance_free_renewal_previous_v1 VALUES(sig,original,md5(pg_get_functiondef(sig::regprocedure)));

  original := pg_get_functiondef(aluno_sig::regprocedure);
  IF md5(original)<>'8306c3741197eb9141f3968111acf1a4' THEN RAISE EXCEPTION 'FREE_RENEWAL_STUDENT_DRIFT'; END IF;
  d := pg_temp.replace_once(original,$a$IF NOT internal.school_finance_allows_v1(v_escola_id,'emolument') THEN
    SELECT c.id INTO v_candidatura_id$a$,$b$IF NOT internal.school_finance_allows_v1(v_escola_id,'emolument') THEN
    IF coalesce(cardinality(p_servicos_ids),0)>0 THEN
      RAISE EXCEPTION 'FINANCE_MODEL_NOT_SUPPORTED' USING ERRCODE='23514';
    END IF;
    IF EXISTS (SELECT 1 FROM public.servico_pedidos sp
      WHERE sp.escola_id=v_escola_id AND sp.aluno_id=v_mat.aluno_id
        AND sp.servico_codigo='SERV_REMATRICULA' AND sp.status IN ('pending_payment','granted')
        AND (sp.contexto->>'ano_letivo'=v_ano_destino::text
          OR sp.contexto->>'origem_matricula_id'=v_mat.id::text
          OR sp.contexto IS NULL OR sp.contexto='{}'::jsonb)) THEN
      RAISE EXCEPTION 'REMATRICULA_EXISTING_ORDER_REVIEW' USING ERRCODE='23514';
    END IF;
    IF EXISTS (SELECT 1 FROM public.matriculas m WHERE m.escola_id=v_escola_id AND m.aluno_id=v_mat.aluno_id
      AND m.ano_letivo=v_ano_destino AND m.origem_transicao_matricula_id=v_mat.id AND m.ativo IS TRUE
      AND lower(m.status::text) IN ('ativo','ativa','active')) THEN
      RAISE EXCEPTION 'REMATRICULA_ALREADY_COMPLETED' USING ERRCODE='23514';
    END IF;
    SELECT c.id INTO v_candidatura_id$b$);
  EXECUTE d;
  INSERT INTO internal.school_finance_free_renewal_previous_v1 VALUES(aluno_sig,original,md5(pg_get_functiondef(aluno_sig::regprocedure)));

  -- Preserve the existing SMS invitation contract. Only the authenticated portal
  -- asks this same decision with its public-school finance capabilities.
  shared := pg_get_functiondef(shared_sig::regprocedure);
  portal := pg_get_functiondef(portal_sig::regprocedure);
  IF md5(shared)<>'0ed40be3eae6832ac544d003681c1427' OR md5(portal)<>'9cf6f888d4c6fd04f18e3fb4c0c74d2f' THEN
    RAISE EXCEPTION 'FREE_RENEWAL_ELIGIBILITY_DRIFT';
  END IF;
  d := pg_temp.replace_once(shared,$a$p_require_ratified_override boolean)$a$,$b$p_require_ratified_override boolean, p_portal boolean)$b$);
  d := pg_temp.replace_once(d,$a$ IF EXISTS(SELECT 1 FROM public.mensalidades d WHERE$a$,$b$ IF (NOT p_portal OR internal.school_finance_allows_v1(p_school,'financial_suspension')) AND EXISTS(SELECT 1 FROM public.mensalidades d WHERE$b$);
  d := pg_temp.replace_once(d,$a$ SELECT p.id,p.valor_base INTO svc FROM public.servicos_escola p$a$,$b$ IF p_portal AND NOT internal.school_finance_allows_v1(p_school,'emolument') THEN
   IF EXISTS(SELECT 1 FROM public.matriculas m WHERE m.escola_id=p_school AND m.aluno_id=p_student
     AND m.ano_letivo=yr AND m.origem_transicao_matricula_id=origin.id AND m.ativo IS TRUE
     AND lower(m.status::text) IN ('ativo','ativa','active')) THEN RETURN NULL; END IF;
   RETURN origin.id;
 END IF;
 SELECT p.id,p.valor_base INTO svc FROM public.servicos_escola p$b$);
  EXECUTE d;
  EXECUTE 'REVOKE ALL ON FUNCTION klasse_connect_private.renewal_sms_eligible(uuid,uuid,uuid,boolean,boolean) FROM PUBLIC,anon,authenticated,service_role';
  -- Old signature continues delegating with the original semantics.
  EXECUTE $wrapper$CREATE OR REPLACE FUNCTION klasse_connect_private.renewal_sms_eligible(p_school uuid,p_student uuid,p_window uuid,p_require_ratified_override boolean)
    RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $fn$
      SELECT klasse_connect_private.renewal_sms_eligible(p_school,p_student,p_window,p_require_ratified_override,false)
    $fn$$wrapper$;
  INSERT INTO internal.school_finance_free_renewal_previous_v1 VALUES(shared_sig,shared,md5(pg_get_functiondef(shared_sig::regprocedure)));
  d := pg_temp.replace_once(portal,$a$klasse_connect_private.renewal_sms_eligible(p_school,p_student,w)$a$,$b$klasse_connect_private.renewal_sms_eligible(p_school,p_student,w,false,true)$b$);
  EXECUTE d;
  INSERT INTO internal.school_finance_free_renewal_previous_v1 VALUES(portal_sig,portal,md5(pg_get_functiondef(portal_sig::regprocedure)));
END $install$;
COMMIT;
