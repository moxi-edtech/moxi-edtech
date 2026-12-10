-- REVIEW CANDIDATE ONLY. Apply within the same transaction as school_approval_authority.sql.
-- Preserve the exact installed financial writers; no allocation or fiscal change.
-- admissao_reject keeps the production CAS check, absent from the older homolog baseline.
DO $baseline$
BEGIN
 IF coalesce((SELECT md5(prosrc) FROM pg_proc WHERE oid='public.financeiro_fecho_aprovar(uuid,uuid,text,text,jsonb)'::regprocedure),'') NOT IN ('d4d9f06c01dd38eac99f9e44e1b6fe88') THEN RAISE EXCEPTION 'APPROVAL_WRITER_BASELINE_DRIFT: public.financeiro_fecho_aprovar'; END IF;
 IF coalesce((SELECT md5(prosrc) FROM pg_proc WHERE oid='public.validar_lote_pagamentos(uuid,boolean,text)'::regprocedure),'') NOT IN ('d5445e925120c51bca56e2888e522dc1') THEN RAISE EXCEPTION 'APPROVAL_WRITER_BASELINE_DRIFT: public.validar_lote_pagamentos'; END IF;
 IF coalesce((SELECT md5(prosrc) FROM pg_proc WHERE oid='public.admissao_reabrir(uuid,uuid,text)'::regprocedure),'') NOT IN ('d6c7b6b28a1c622b89555272a1a0922e') THEN RAISE EXCEPTION 'APPROVAL_WRITER_BASELINE_DRIFT: public.admissao_reabrir'; END IF;
 IF coalesce((SELECT md5(prosrc) FROM pg_proc WHERE oid='public.admissao_unsubmit(uuid,uuid,text)'::regprocedure),'') NOT IN ('54bb11889ad480b7e6406bb5a565530e') THEN RAISE EXCEPTION 'APPROVAL_WRITER_BASELINE_DRIFT: public.admissao_unsubmit'; END IF;
 IF coalesce((SELECT md5(prosrc) FROM pg_proc WHERE oid='public.admissao_approve(uuid,uuid,text)'::regprocedure),'') NOT IN ('c4ba851c3ad021f0e089a99fe9acd23e') THEN RAISE EXCEPTION 'APPROVAL_WRITER_BASELINE_DRIFT: public.admissao_approve'; END IF;
 IF coalesce((SELECT md5(prosrc) FROM pg_proc WHERE oid='public.admissao_marcar_pendencias_documentos(uuid,uuid,jsonb,text)'::regprocedure),'') NOT IN ('c9cc34c5d3c0aeb63ba10d4c152e34c1') THEN RAISE EXCEPTION 'APPROVAL_WRITER_BASELINE_DRIFT: public.admissao_marcar_pendencias_documentos'; END IF;
 IF coalesce((SELECT md5(prosrc) FROM pg_proc WHERE oid='public.admissao_revisar_documentos_reenviados(uuid,uuid,text)'::regprocedure),'') NOT IN ('a7f24054cdce8759ff5c62d8c7f48478') THEN RAISE EXCEPTION 'APPROVAL_WRITER_BASELINE_DRIFT: public.admissao_revisar_documentos_reenviados'; END IF;
 IF coalesce((SELECT md5(prosrc) FROM pg_proc WHERE oid='public.admissao_archive(uuid,uuid,text)'::regprocedure),'') NOT IN ('dfbf97cc7a7a0d6ad0b3df05d341318e') THEN RAISE EXCEPTION 'APPROVAL_WRITER_BASELINE_DRIFT: public.admissao_archive'; END IF;
 IF coalesce((SELECT md5(prosrc) FROM pg_proc WHERE oid='public.validar_pagamento(uuid,boolean,text)'::regprocedure),'') NOT IN ('0f380aeb4f696e2ddf4b35840d70a60f') THEN RAISE EXCEPTION 'APPROVAL_WRITER_BASELINE_DRIFT: public.validar_pagamento'; END IF;
 IF coalesce((SELECT md5(prosrc) FROM pg_proc WHERE oid='provas_private.provas_mutar(uuid,uuid,integer,text,jsonb)'::regprocedure),'') NOT IN ('5c62edbc39f3acfece6d7e74d6e15db4') THEN RAISE EXCEPTION 'APPROVAL_WRITER_BASELINE_DRIFT: provas_private.provas_mutar'; END IF;
 IF coalesce((SELECT md5(prosrc) FROM pg_proc WHERE oid='public.admissao_reject(uuid,uuid,text,jsonb)'::regprocedure),'') NOT IN ('8122fa353a11fcfea1c3da2c728c47c2','d18f1a5b1aae1f56926160bfb842df02') THEN RAISE EXCEPTION 'APPROVAL_WRITER_BASELINE_DRIFT: public.admissao_reject'; END IF;
END $baseline$;

CREATE FUNCTION internal.guard_manual_payment_decision_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF current_user IN ('authenticated','anon') THEN
  IF TG_OP='INSERT' THEN
   IF NEW.status::text IN ('settled','rejected','failed') OR NEW.meta ?| ARRAY['validacao','confirmed_via','validated_at','validator_user_id','reject_reason','approval_reason'] THEN RAISE EXCEPTION 'PAYMENT_USE_CANONICAL_WRITER' USING ERRCODE='42501'; END IF;
  ELSIF (NEW.status IS DISTINCT FROM OLD.status AND (NEW.status::text IN ('settled','rejected','failed') OR OLD.status::text IN ('settled','rejected','failed'))) OR
   (NEW.meta->'validacao',NEW.meta->'confirmed_via',NEW.meta->'validated_at',NEW.meta->'validator_user_id',NEW.meta->'reject_reason',NEW.meta->'approval_reason') IS DISTINCT FROM
   (OLD.meta->'validacao',OLD.meta->'confirmed_via',OLD.meta->'validated_at',OLD.meta->'validator_user_id',OLD.meta->'reject_reason',OLD.meta->'approval_reason') THEN
   RAISE EXCEPTION 'PAYMENT_USE_CANONICAL_WRITER' USING ERRCODE='42501';
  END IF;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION internal.guard_manual_payment_decision_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER a_00_manual_payment_decision BEFORE INSERT OR UPDATE ON public.pagamentos FOR EACH ROW EXECUTE FUNCTION internal.guard_manual_payment_decision_v1();
CREATE TRIGGER a_00_manual_intent_decision BEFORE INSERT OR UPDATE ON public.pagamento_intents FOR EACH ROW EXECUTE FUNCTION internal.guard_manual_payment_decision_v1();

-- The legacy candidate trigger trusts a writable GUC. Do not allow direct API
-- clients to change decision states even if they can manufacture that setting.
CREATE FUNCTION internal.guard_direct_candidatura_decision_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF current_user IN ('authenticated','anon') AND
 ((TG_OP='INSERT' AND NEW.status IN ('aprovada','rejeitada','arquivado','aguardando_pagamento','aguardando_compensacao','matriculado','pendente')) OR
  (TG_OP='UPDATE' AND NEW.status IS DISTINCT FROM OLD.status AND (NEW.status IN ('aprovada','rejeitada','arquivado','aguardando_pagamento','aguardando_compensacao','matriculado','pendente') OR OLD.status IN ('aprovada','rejeitada','arquivado','aguardando_pagamento','aguardando_compensacao','matriculado','pendente','documentos_reenviados'))))
 THEN RAISE EXCEPTION 'CANDIDATURA_USE_CANONICAL_WRITER' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION internal.guard_direct_candidatura_decision_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER a_00_direct_candidatura_decision BEFORE INSERT OR UPDATE ON public.candidaturas FOR EACH ROW EXECUTE FUNCTION internal.guard_direct_candidatura_decision_v1();

CREATE OR REPLACE FUNCTION public.financeiro_fecho_aprovar(p_escola_id uuid, p_fecho_id uuid, p_aprovacao text, p_justificativa text DEFAULT NULL::text, p_aprovacao_meta jsonb DEFAULT '{}'::jsonb)
 RETURNS fecho_caixa
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_row public.fecho_caixa%ROWTYPE; v_variation jsonb; v_event uuid;
BEGIN
 PERFORM internal.school_approval_roles_v1(p_escola_id,ARRAY['financeiro','admin_financeiro','admin','admin_escola','staff_admin','diretor']::text[]);
 IF length(btrim(coalesce(p_justificativa,''))) NOT BETWEEN 5 AND 255 THEN RAISE EXCEPTION 'SCHOOL_APPROVAL_REASON_REQUIRED' USING ERRCODE='22023'; END IF;
 IF NOT public.fecho_diario_has_role(p_escola_id,ARRAY['financeiro','admin_financeiro','admin','admin_escola','staff_admin','diretor']) THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501'; END IF;
 IF p_aprovacao IS NULL OR p_aprovacao NOT IN ('approved','rejected') OR length(coalesce(p_justificativa,''))>255 OR (p_aprovacao='rejected' AND nullif(trim(p_justificativa),'') IS NULL) THEN RAISE EXCEPTION 'invalid_decision' USING ERRCODE='22023'; END IF;
 SELECT * INTO v_row FROM public.fecho_caixa WHERE escola_id=p_escola_id AND id=p_fecho_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'fecho_not_found'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('cash-close:'||p_escola_id::text||':'||v_row.day_key::text,0));
 SELECT * INTO v_row FROM public.fecho_caixa WHERE escola_id=p_escola_id AND id=p_fecho_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'fecho_not_found'; END IF;
 IF coalesce(p_aprovacao_meta->>'expected_revision','1')<>v_row.revision::text THEN RAISE EXCEPTION 'stale_revision' USING ERRCODE='23505'; END IF;
 IF coalesce(v_row.declared_by,v_row.operador_id)=auth.uid() THEN RAISE EXCEPTION 'self_approval_not_allowed' USING ERRCODE='42501'; END IF;
 IF v_row.status=p_aprovacao THEN RETURN v_row; END IF;
 v_variation:=public.financeiro_fecho_variacao(p_escola_id,v_row.day_key);
 IF p_aprovacao='approved' AND (EXISTS(SELECT 1 FROM jsonb_each_text(v_variation) v WHERE v.value::numeric<>0) OR v_row.system_other_count>0 OR (v_row.declared_cash,v_row.declared_tpa,v_row.declared_transfer,v_row.declared_mcx) IS DISTINCT FROM (v_row.system_cash,v_row.system_tpa,v_row.system_transfer,v_row.system_mcx)) AND nullif(trim(p_justificativa),'') IS NULL THEN RAISE EXCEPTION 'variance_requires_justification' USING ERRCODE='22023'; END IF;
 IF v_row.status<>'declared' THEN RAISE EXCEPTION 'fecho_already_processed'; END IF;
 UPDATE public.fecho_caixa SET status=p_aprovacao,approved_by=auth.uid(),approved_at=clock_timestamp(),approval_note=p_justificativa,approval_variation=v_variation,aprovado_por=auth.uid(),aprovado_em=clock_timestamp(),observacao_aprovador=p_justificativa,updated_at=clock_timestamp()
 WHERE id=v_row.id RETURNING * INTO v_row;
 PERFORM internal.record_school_approval_v1(p_escola_id,'fecho_caixa',v_row.id,jsonb_build_object('status','declared','revision',v_row.revision),jsonb_build_object('status',v_row.status,'revision',v_row.revision),p_justificativa,ARRAY['financeiro','admin_financeiro','admin','admin_escola','staff_admin','diretor']::text[],'financeiro',p_aprovacao);
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details) VALUES(p_escola_id,auth.uid(),'FECHO_APROVADO','fecho_caixa',v_row.id::text,'financeiro',jsonb_build_object('status',p_aprovacao,'variation_at_approval',v_variation));
 IF p_aprovacao='approved' THEN
  INSERT INTO public.eventos(escola_id,tipo,actor_id,entidade_tipo,entidade_id,payload) VALUES(p_escola_id,'financeiro.fecho.autorizado',auth.uid(),'fecho_caixa',v_row.id,jsonb_build_object('day_key',v_row.day_key,'revision',v_row.revision)) RETURNING id INTO v_event;
  INSERT INTO public.notificacoes(escola_id,evento_id,destinatario_id,titulo,corpo,prioridade,action_label,action_url,gatilho,tipo,agrupamento_chave)
  SELECT p_escola_id,v_event,e.user_id,'Caixa aprovado',v_row.day_key::text||' · versão '||v_row.revision::text,'info'::public.notificacao_prioridade,'Consultar caixa','/escola/'||p_escola_id::text||'/financeiro/fecho?date='||v_row.day_key::text,'S','I','caixa:'||v_row.id::text||':'||v_row.revision::text
  FROM public.escola_users e WHERE e.escola_id=p_escola_id AND e.tenant_type='k12' AND (e.user_id=v_row.declared_by OR e.papel IN ('financeiro','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin')) AND EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=e.user_id AND p.deleted_at IS NULL)
  ON CONFLICT(evento_id,destinatario_id) DO NOTHING;
 END IF;
 RETURN v_row;
END; $function$;

CREATE OR REPLACE FUNCTION public.validar_pagamento(p_pagamento_id uuid, p_aprovado boolean, p_mensagem_secretaria text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions'
AS $function$
DECLARE
  v_actor_id uuid := public.safe_auth_uid();
  v_escola_id uuid := public.current_tenant_escola_id();
  v_pagamento public.pagamentos%ROWTYPE;
  v_intent public.pagamento_intents%ROWTYPE;
  v_apply jsonb;
BEGIN
 PERFORM internal.school_approval_roles_v1(v_escola_id,ARRAY['secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin_escola','admin','staff_admin','diretor']::text[]);
 IF p_aprovado IS NULL THEN RAISE EXCEPTION 'SCHOOL_APPROVAL_INVALID' USING ERRCODE='22023'; END IF;
 IF length(btrim(coalesce(p_mensagem_secretaria,''))) NOT BETWEEN 5 AND 500 THEN RAISE EXCEPTION 'SCHOOL_APPROVAL_REASON_REQUIRED' USING ERRCODE='22023'; END IF;
  IF v_actor_id IS NULL OR v_escola_id IS NULL THEN
    RAISE EXCEPTION 'AUTH: not_authenticated_or_tenant_not_resolved';
  END IF;

  IF NOT public.user_has_role_in_school(
    v_escola_id,
    ARRAY['secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin_escola','admin','staff_admin','diretor']
  ) THEN
    RAISE EXCEPTION 'AUTH: forbidden';
  END IF;

  SELECT *
    INTO v_pagamento
  FROM public.pagamentos
  WHERE id=p_pagamento_id
  FOR UPDATE;

  IF FOUND THEN
    IF v_pagamento.escola_id IS DISTINCT FROM v_escola_id THEN
      RAISE EXCEPTION 'AUTH: cross_tenant_forbidden';
    END IF;

    IF v_pagamento.mensalidade_id IS NULL THEN
      RAISE EXCEPTION 'DATA: pagamento sem mensalidade associada';
    END IF;

    IF NOT p_aprovado THEN
      IF COALESCE(NULLIF(btrim(p_mensagem_secretaria),''),'')='' THEN
        RAISE EXCEPTION 'DATA: mensagem de rejeição obrigatória';
      END IF;

      IF v_pagamento.status='rejected' THEN
        RETURN jsonb_build_object(
          'ok',true,'idempotent',true,'status','rejected','pagamento_id',v_pagamento.id
        );
      END IF;

      IF v_pagamento.status <> 'pending' THEN
        RAISE EXCEPTION 'STATE: apenas pagamento pendente pode ser rejeitado';
      END IF;

      UPDATE public.pagamentos
      SET status='rejected',
          updated_at=now(),
          meta=COALESCE(meta,'{}'::jsonb) ||
            jsonb_build_object(
              'validacao',
              jsonb_build_object(
                'aprovado',false,
                'validator_user_id',v_actor_id,
                'validated_at',now(),
                'mensagem_secretaria',p_mensagem_secretaria
              )
            )
      WHERE id=v_pagamento.id;

 PERFORM internal.record_school_approval_v1(v_escola_id,'pagamentos',v_pagamento.id,jsonb_build_object('status',v_pagamento.status),jsonb_build_object('status','rejected'),p_mensagem_secretaria,ARRAY['secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin_escola','admin','staff_admin','diretor']::text[],'financeiro','reject');
      RETURN jsonb_build_object(
        'ok',true,'idempotent',false,'status','rejected','pagamento_id',v_pagamento.id
      );
    END IF;

    IF v_pagamento.status='settled' THEN
      v_apply := public.financeiro_aplicar_pagamento_existente(v_pagamento.id,v_actor_id);
      RETURN jsonb_build_object(
        'ok',true,
        'idempotent',true,
        'status',CASE WHEN COALESCE(v_apply->>'mensalidade_status','')='pago'
          THEN 'approved' ELSE 'approved_parcial' END,
        'pagamento_id',v_pagamento.id,
        'allocation',v_apply
      );
    END IF;

    IF v_pagamento.status <> 'pending' THEN
      RAISE EXCEPTION 'STATE: pagamento não pode ser aprovado no estado actual';
    END IF;

    UPDATE public.pagamentos
    SET status='settled',
        settled_at=now(),
        settled_by=v_actor_id,
        updated_at=now(),
        meta=COALESCE(meta,'{}'::jsonb) ||
          jsonb_build_object(
            'validacao',
            jsonb_build_object(
              'aprovado',true,
              'validator_user_id',v_actor_id,
              'validated_at',now(),
              'approval_reason',btrim(p_mensagem_secretaria)
            )
          )
    WHERE id=v_pagamento.id;

 PERFORM internal.record_school_approval_v1(v_escola_id,'pagamentos',v_pagamento.id,jsonb_build_object('status',v_pagamento.status),jsonb_build_object('status','settled'),p_mensagem_secretaria,ARRAY['secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin_escola','admin','staff_admin','diretor']::text[],'financeiro','approve');
    v_apply := public.financeiro_aplicar_pagamento_existente(v_pagamento.id,v_actor_id);

    RETURN jsonb_build_object(
      'ok',true,
      'idempotent',false,
      'status',CASE WHEN COALESCE(v_apply->>'mensalidade_status','')='pago'
        THEN 'approved' ELSE 'approved_parcial' END,
      'pagamento_id',v_pagamento.id,
      'allocation',v_apply
    );
  END IF;

  SELECT *
    INTO v_intent
  FROM public.pagamento_intents
  WHERE id=p_pagamento_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DATA: Pagamento não encontrado.';
  END IF;

  IF v_intent.escola_id IS DISTINCT FROM v_escola_id THEN
    RAISE EXCEPTION 'AUTH: cross_tenant_forbidden';
  END IF;

  IF NOT p_aprovado THEN
    IF COALESCE(NULLIF(btrim(p_mensagem_secretaria),''),'')='' THEN
      RAISE EXCEPTION 'DATA: mensagem de rejeição obrigatória';
    END IF;

    IF v_intent.status='failed' THEN
      RETURN jsonb_build_object(
        'ok',true,'idempotent',true,'status','rejected','pagamento_id',p_pagamento_id
      );
    END IF;
    IF v_intent.status <> 'pending' THEN
      RAISE EXCEPTION 'STATE: apenas comprovativo de serviço pendente pode ser rejeitado';
    END IF;

    UPDATE public.pagamento_intents
    SET status='failed',
        meta=COALESCE(meta,'{}'::jsonb) ||
          jsonb_build_object(
            'reject_reason',p_mensagem_secretaria,
            'validated_at',now(),
            'validator_user_id',v_actor_id
          )
    WHERE id=p_pagamento_id;

    UPDATE public.servico_pedidos
    SET status='canceled'
    WHERE id=v_intent.servico_pedido_id;

 PERFORM internal.record_school_approval_v1(v_escola_id,'pagamento_intents',v_intent.id,jsonb_build_object('status',v_intent.status),jsonb_build_object('status','failed'),p_mensagem_secretaria,ARRAY['secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin_escola','admin','staff_admin','diretor']::text[],'financeiro','reject');
    RETURN jsonb_build_object(
      'ok',true,'status','rejected','pagamento_id',p_pagamento_id
    );
  END IF;

  IF v_intent.status='settled' THEN
    RETURN jsonb_build_object(
      'ok',true,'idempotent',true,'status','approved','pagamento_id',p_pagamento_id
    );
  END IF;

  IF v_intent.status <> 'pending' THEN
    RAISE EXCEPTION 'STATE: apenas comprovativo de serviço pendente pode ser aprovado';
  END IF;

  UPDATE public.pagamento_intents
  SET status='settled',
      settled_at=now(),
      meta=COALESCE(meta,'{}'::jsonb) ||
        jsonb_build_object(
          'confirmed_via','portal_validacao_recebimentos',
          'approval_reason',btrim(p_mensagem_secretaria),
          'validated_at',now(),
          'validator_user_id',v_actor_id
        )
  WHERE id=p_pagamento_id;

  UPDATE public.servico_pedidos
  SET status='granted'
  WHERE id=v_intent.servico_pedido_id;

 PERFORM internal.record_school_approval_v1(v_escola_id,'pagamento_intents',v_intent.id,jsonb_build_object('status',v_intent.status),jsonb_build_object('status','settled'),p_mensagem_secretaria,ARRAY['secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin_escola','admin','staff_admin','diretor']::text[],'financeiro','approve');
  RETURN jsonb_build_object(
    'ok',true,'idempotent',false,'status','approved','pagamento_id',p_pagamento_id
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.validar_lote_pagamentos(p_pagamento_id uuid, p_aprovado boolean, p_mensagem_secretaria text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
 IF public.klasse_auth_session_live() IS DISTINCT FROM true THEN RAISE EXCEPTION 'SCHOOL_APPROVAL_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_aprovado IS NULL THEN RAISE EXCEPTION 'SCHOOL_APPROVAL_INVALID' USING ERRCODE='22023'; END IF;
 IF length(btrim(coalesce(p_mensagem_secretaria,''))) NOT BETWEEN 5 AND 500 THEN RAISE EXCEPTION 'SCHOOL_APPROVAL_REASON_REQUIRED' USING ERRCODE='22023'; END IF;
  IF public.safe_auth_uid() IS NULL OR v_school IS NULL OR NOT public.user_has_role_in_school(v_school,ARRAY['secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin_escola','admin','staff_admin','diretor']) THEN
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
$function$;

CREATE OR REPLACE FUNCTION provas_private.provas_mutar(p_escola uuid, p_id uuid, p_versao integer, p_acao text, p_dados jsonb)
 RETURNS provas_pedagogicas
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE r public.provas_pedagogicas; v_actor uuid:=auth.uid();
 v_before jsonb; v_decision boolean:=false; v_reason text; v_admin boolean; v_prof boolean; v_body jsonb; v_context record; v_date date; v_time time without time zone;
BEGIN
 v_admin:=provas_private.provas_papel(p_escola,ARRAY['admin','admin_escola','diretor','admin_secretaria','admin_secretario','staff_admin','admin_financeiro']);
 v_prof:=provas_private.provas_papel(p_escola,ARRAY['professor']);
 IF v_actor IS NULL OR NOT(v_admin OR v_prof) THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501'; END IF;
 IF p_acao IS NULL OR p_acao NOT IN ('criar','guardar','submeter','aprovar','devolver','arquivar','duplicar') THEN RAISE EXCEPTION 'invalid_action' USING ERRCODE='22023'; END IF;
 IF p_acao IN ('aprovar','devolver') OR (p_acao='arquivar' AND v_admin) THEN
  PERFORM internal.school_approval_roles_v1(p_escola,ARRAY['admin','admin_escola','diretor','admin_secretaria','admin_secretario','staff_admin','admin_financeiro']::text[]);
  v_reason:=btrim(coalesce(p_dados->>'decision_reason',''));
  IF length(v_reason) NOT BETWEEN 5 AND 1000 THEN RAISE EXCEPTION 'SCHOOL_APPROVAL_REASON_REQUIRED' USING ERRCODE='22023'; END IF;
  v_decision:=true;
 END IF;
 IF p_acao<>'criar' THEN
   SELECT * INTO r FROM public.provas_pedagogicas WHERE id=p_id AND escola_id=p_escola FOR UPDATE;
   IF NOT FOUND OR NOT(v_admin OR (v_prof AND (r.autor_tipo='sistema' OR r.autor_id IS NOT DISTINCT FROM v_actor)
      AND provas_private.provas_professor_atribuido(r.escola_id,r.ano_letivo_id,r.curso_matriz_id,r.trimestre))) THEN
     RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501';
   END IF;
   -- Shared system exams can be edited/submitted, never archived or cloned by a teacher.
   IF NOT v_admin AND r.autor_tipo='sistema' AND p_acao NOT IN ('guardar','submeter') THEN
     RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501';
   END IF;
   IF v_decision THEN v_before:=jsonb_build_object('estado',r.estado,'versao',r.versao); END IF;
   IF p_versao IS DISTINCT FROM r.versao THEN RAISE EXCEPTION 'version_conflict' USING ERRCODE='40001'; END IF;
 ELSE
   IF p_id IS NOT NULL OR p_versao IS NOT NULL THEN RAISE EXCEPTION 'invalid_id' USING ERRCODE='22023'; END IF;
 END IF;
 IF p_acao IN ('criar','guardar') THEN
   IF p_acao='guardar' AND r.estado<>'rascunho' THEN RAISE EXCEPTION 'invalid_state' USING ERRCODE='22023'; END IF;
   IF jsonb_typeof(p_dados) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'invalid_data' USING ERRCODE='22023'; END IF;
   SELECT * INTO v_context FROM provas_private.provas_opcoes(p_escola,(p_dados->>'ano_letivo_id')::uuid,(p_dados->>'curso_matriz_id')::uuid) o
   WHERE o.curso_matriz_id=(p_dados->>'curso_matriz_id')::uuid AND o.trimestre=(p_dados->>'trimestre')::integer;
   IF NOT FOUND THEN RAISE EXCEPTION 'invalid_academic_context' USING ERRCODE='42501'; END IF;
   -- A teacher must not move a shared import into another class, discipline, year or trimester.
   IF p_acao='guardar' AND NOT v_admin AND r.autor_tipo='sistema' AND
      (v_context.ano_letivo_id IS DISTINCT FROM r.ano_letivo_id OR
       v_context.curso_matriz_id IS DISTINCT FROM r.curso_matriz_id OR
       v_context.trimestre IS DISTINCT FROM r.trimestre) THEN
     RAISE EXCEPTION 'invalid_academic_context' USING ERRCODE='42501';
   END IF;
   IF p_dados ? 'apresentacao' AND (jsonb_typeof(p_dados->'apresentacao') IS DISTINCT FROM 'string' OR p_dados->>'apresentacao' NOT IN ('automatica','compacta','espacosa')) THEN RAISE EXCEPTION 'invalid_apresentacao' USING ERRCODE='22023'; END IF;
   -- Omitted fields retain the saved schedule; explicit null clears it.
   IF p_dados ? 'data_realizacao' THEN
     IF jsonb_typeof(p_dados->'data_realizacao') NOT IN ('null','string') OR (p_dados->>'data_realizacao' IS NOT NULL AND p_dados->>'data_realizacao' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') THEN RAISE EXCEPTION 'invalid_exam_date' USING ERRCODE='22023'; END IF;
     BEGIN v_date:=(p_dados->>'data_realizacao')::date;
     EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN RAISE EXCEPTION 'invalid_exam_date' USING ERRCODE='22023'; END;
     IF v_date NOT BETWEEN DATE '1900-01-01' AND DATE '2200-12-31' THEN RAISE EXCEPTION 'invalid_exam_date' USING ERRCODE='22023'; END IF;
   ELSE v_date:=r.data_realizacao; END IF;
   IF p_dados ? 'hora_inicio' THEN
     IF jsonb_typeof(p_dados->'hora_inicio') NOT IN ('null','string') OR (p_dados->>'hora_inicio' IS NOT NULL AND p_dados->>'hora_inicio' !~ '^([01][0-9]|2[0-3]):[0-5][0-9](:00)?$') THEN RAISE EXCEPTION 'invalid_exam_time' USING ERRCODE='22023'; END IF;
     v_time:=(p_dados->>'hora_inicio')::time;
   ELSE v_time:=r.hora_inicio; END IF;
   IF v_date IS NULL AND v_time IS NOT NULL THEN RAISE EXCEPTION 'invalid_exam_time' USING ERRCODE='22023'; END IF;
   v_body:=p_dados->'conteudo';
   PERFORM provas_private.provas_validar_blocos(v_body);
   IF p_acao='criar' THEN
     INSERT INTO public.provas_pedagogicas(escola_id,autor_id,ano_letivo_id,curso_matriz_id,tipo_prova,apresentacao,titulo,classe,disciplina,ano_lectivo,trimestre,duracao,serie,conteudo,data_realizacao,hora_inicio)
     VALUES(p_escola,v_actor,v_context.ano_letivo_id,v_context.curso_matriz_id,coalesce(p_dados->>'tipo_prova','trimestral'),coalesce(p_dados->>'apresentacao','automatica'),p_dados->>'titulo',v_context.classe,v_context.disciplina,v_context.ano_lectivo,v_context.trimestre,(p_dados->>'duracao')::smallint,p_dados->>'serie',v_body,v_date,v_time) RETURNING * INTO r;
   ELSE
     UPDATE public.provas_pedagogicas SET ano_letivo_id=v_context.ano_letivo_id,curso_matriz_id=v_context.curso_matriz_id,tipo_prova=coalesce(p_dados->>'tipo_prova','trimestral'),apresentacao=coalesce(p_dados->>'apresentacao',r.apresentacao),titulo=p_dados->>'titulo',classe=v_context.classe,disciplina=v_context.disciplina,ano_lectivo=v_context.ano_lectivo,trimestre=v_context.trimestre,duracao=(p_dados->>'duracao')::smallint,serie=p_dados->>'serie',conteudo=v_body,data_realizacao=v_date,hora_inicio=v_time,versao=versao+1,atualizado_em=clock_timestamp() WHERE id=r.id RETURNING * INTO r;
   END IF;
 ELSIF p_acao='duplicar' THEN
   SELECT * INTO v_context FROM provas_private.provas_opcoes(p_escola,r.ano_letivo_id,r.curso_matriz_id) o WHERE o.trimestre=r.trimestre;
   IF NOT FOUND THEN RAISE EXCEPTION 'invalid_academic_context' USING ERRCODE='42501'; END IF;
   INSERT INTO public.provas_pedagogicas(escola_id,autor_id,ano_letivo_id,curso_matriz_id,tipo_prova,apresentacao,titulo,classe,disciplina,ano_lectivo,trimestre,duracao,serie,conteudo)
   VALUES(p_escola,v_actor,v_context.ano_letivo_id,v_context.curso_matriz_id,r.tipo_prova,r.apresentacao,r.titulo,v_context.classe,v_context.disciplina,v_context.ano_lectivo,v_context.trimestre,r.duracao,r.serie,r.conteudo) RETURNING * INTO r;
 ELSE
   IF p_acao IN ('submeter','aprovar') AND NOT EXISTS(SELECT 1 FROM provas_private.provas_opcoes(p_escola,r.ano_letivo_id,r.curso_matriz_id) o WHERE o.trimestre=r.trimestre) THEN RAISE EXCEPTION 'invalid_academic_context' USING ERRCODE='42501'; END IF;
   IF p_acao IN ('submeter','aprovar') AND (
     NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r.conteudo) x WHERE x->>'tipo' NOT IN ('grupo','texto')) OR EXISTS (
       WITH blocks AS (SELECT b,n FROM jsonb_array_elements(r.conteudo) WITH ORDINALITY AS q(b,n))
       SELECT 1 FROM blocks g WHERE g.b->>'tipo'='grupo' AND NOT EXISTS (
         SELECT 1 FROM blocks q WHERE q.n>g.n AND q.n<coalesce((SELECT min(h.n) FROM blocks h WHERE h.n>g.n AND h.b->>'tipo'='grupo'),9223372036854775807::bigint) AND q.b->>'tipo' NOT IN ('grupo','texto')
       )
     )
   ) THEN RAISE EXCEPTION 'empty_exam_group' USING ERRCODE='22023'; END IF;
   IF p_acao='submeter' AND r.estado='rascunho' AND EXISTS(SELECT 1 FROM jsonb_array_elements(r.conteudo) x WHERE x->>'tipo' NOT IN ('grupo','texto')) THEN r.estado:='em_revisao';
   ELSIF p_acao='aprovar' AND v_admin AND r.estado IN ('rascunho','em_revisao') THEN r.estado:='aprovada'; r.aprovado_por:=v_actor; r.aprovado_em:=clock_timestamp();
   ELSIF p_acao='devolver' AND v_admin AND r.estado='em_revisao' THEN r.estado:='rascunho';
   ELSIF p_acao='arquivar' AND (v_admin OR r.estado='rascunho') AND r.estado IN ('rascunho','aprovada') THEN r.estado:='arquivada';
   ELSE RAISE EXCEPTION 'invalid_transition' USING ERRCODE='42501'; END IF;
   UPDATE public.provas_pedagogicas SET estado=r.estado,aprovado_por=r.aprovado_por,aprovado_em=r.aprovado_em,versao=versao+1,atualizado_em=clock_timestamp() WHERE id=r.id RETURNING * INTO r;
 END IF;
 IF v_decision THEN
 PERFORM internal.record_school_approval_v1(p_escola,'provas_pedagogicas',r.id,v_before,jsonb_build_object('estado',r.estado,'versao',r.versao),v_reason,ARRAY['admin','admin_escola','diretor','admin_secretaria','admin_secretario','staff_admin','admin_financeiro']::text[],'academico',p_acao);
 END IF;
 -- Reuse the existing audit stream; do not put confidential questions or images in logs.
 INSERT INTO public.audit_logs(escola_id,user_id,actor_id,acao,tabela,registro_id,action,entity,entity_id,details)
 VALUES(r.escola_id,(SELECT p.user_id FROM public.profiles p WHERE p.user_id=v_actor LIMIT 1),v_actor,
  'PROVA_'||upper(p_acao),'provas_pedagogicas',r.id::text,
  'PROVA_'||upper(p_acao),'provas_pedagogicas',r.id::text,
  jsonb_build_object('versao',r.versao,'estado',r.estado,'autor_tipo',r.autor_tipo,'curso_matriz_id',r.curso_matriz_id,'trimestre',r.trimestre,'data_realizacao',r.data_realizacao,'hora_inicio',r.hora_inicio));
 RETURN r;
END;
$function$;

CREATE OR REPLACE FUNCTION public.admissao_approve(p_escola_id uuid, p_candidatura_id uuid, p_observacao text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_tenant uuid := public.current_tenant_escola_id();
  v_cand record;
  v_turma record;
  v_classe record;
  v_target_status text := 'aguardando_pagamento';
  v_reserva_expiracao_horas integer := 48;
  v_reserva_expira_at timestamptz;
BEGIN
 PERFORM internal.school_approval_roles_v1(p_escola_id,ARRAY['secretaria','diretor','admin','admin_escola','staff_admin']::text[]);
 IF length(btrim(coalesce(p_observacao,''))) NOT BETWEEN 5 AND 500 THEN RAISE EXCEPTION 'SCHOOL_APPROVAL_REASON_REQUIRED' USING ERRCODE='22023'; END IF;
  IF p_escola_id IS NULL OR p_escola_id <> v_tenant THEN
    RAISE EXCEPTION 'Acesso negado: escola inválida';
  END IF;

  IF NOT public.user_has_role_in_school(p_escola_id, array['secretaria','diretor','admin','admin_escola','staff_admin']) THEN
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

  IF v_cand.status = 'matriculado' THEN
    RETURN p_candidatura_id;
  END IF;

  IF v_cand.status NOT IN ('submetida', 'documentos_reenviados', 'em_analise', 'pendente', 'aguardando_pagamento', 'aprovada') THEN
    RAISE EXCEPTION 'Transição inválida: status atual = %', v_cand.status;
  END IF;

  IF v_cand.curso_id IS NULL OR v_cand.ano_letivo IS NULL THEN
    RAISE EXCEPTION 'Candidatura incompleta para aprovação';
  END IF;

  IF v_cand.classe_id IS NOT NULL THEN
    SELECT cl.escola_id, cl.curso_id
    INTO v_classe
    FROM public.classes cl
    WHERE cl.id = v_cand.classe_id;

    IF v_classe.escola_id <> v_tenant THEN
      RAISE EXCEPTION 'Classe inválida para esta escola';
    END IF;

    IF v_classe.curso_id IS NOT NULL AND v_classe.curso_id <> v_cand.curso_id THEN
      RAISE EXCEPTION 'Incoerência: Classe não pertence ao curso selecionado';
    END IF;
  END IF;

  IF v_cand.turma_preferencial_id IS NOT NULL THEN
    SELECT t.escola_id, t.curso_id, t.classe_id, t.ano_letivo
    INTO v_turma
    FROM public.turmas t
    WHERE t.id = v_cand.turma_preferencial_id;

    IF v_turma.escola_id <> v_tenant THEN
      RAISE EXCEPTION 'Turma preferencial inválida para esta escola';
    END IF;

    IF v_turma.curso_id <> v_cand.curso_id THEN
      RAISE EXCEPTION 'Incoerência: Turma preferencial pertence a outro curso';
    END IF;

    IF v_cand.classe_id IS NOT NULL AND v_turma.classe_id <> v_cand.classe_id THEN
      RAISE EXCEPTION 'Incoerência: Turma preferencial pertence a outra classe';
    END IF;

    IF v_turma.ano_letivo <> v_cand.ano_letivo THEN
      RAISE EXCEPTION 'Incoerência: Turma preferencial pertence a outro ano letivo';
    END IF;
  END IF;

  SELECT
    CASE
      WHEN coalesce(e.config_portal_admissao->>'reserva_expiracao_horas', '') ~ '^[0-9]+$'
        THEN greatest(1, least(168, (e.config_portal_admissao->>'reserva_expiracao_horas')::integer))
      ELSE 48
    END
  INTO v_reserva_expiracao_horas
  FROM public.escolas e
  WHERE e.id = v_tenant;

  v_reserva_expiracao_horas := coalesce(v_reserva_expiracao_horas, 48);
  v_reserva_expira_at := now() + make_interval(hours => v_reserva_expiracao_horas);

  INSERT INTO public.candidaturas_status_log (
    escola_id,
    candidatura_id,
    from_status,
    to_status,
    motivo
  ) VALUES (
    p_escola_id,
    p_candidatura_id,
    v_cand.status,
    v_target_status,
    p_observacao
  );

  PERFORM set_config('app.rpc_internal', 'on', true);

  UPDATE public.candidaturas
  SET
    status = v_target_status,
    expires_at = v_reserva_expira_at,
    dados_candidato = coalesce(dados_candidato, '{}'::jsonb) ||
      jsonb_build_object(
        'aprovacao_obs', p_observacao,
        'aprovada_at', now(),
        'reserva_expira_at', v_reserva_expira_at,
        'reserva_expiracao_horas', v_reserva_expiracao_horas
      ),
    updated_at = now()
  WHERE id = p_candidatura_id
    AND escola_id = v_tenant;

  PERFORM internal.record_school_approval_v1(p_escola_id,'candidaturas',p_candidatura_id,jsonb_build_object('status',v_cand.status),jsonb_build_object('status',v_target_status),p_observacao,ARRAY['secretaria','diretor','admin','admin_escola','staff_admin']::text[],'secretaria','approve');
  RETURN p_candidatura_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.admissao_archive(p_escola_id uuid, p_candidatura_id uuid, p_motivo text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
 DECLARE
   v_tenant uuid := public.current_tenant_escola_id();
   v_cand record;
   v_from text;
   v_to text := 'arquivado';
 BEGIN
 PERFORM internal.school_approval_roles_v1(p_escola_id,ARRAY['secretaria','diretor','admin','admin_escola','staff_admin']::text[]);
 IF length(btrim(coalesce(p_motivo,''))) NOT BETWEEN 5 AND 500 THEN RAISE EXCEPTION 'SCHOOL_APPROVAL_REASON_REQUIRED' USING ERRCODE='22023'; END IF;
   IF p_escola_id IS NULL OR p_escola_id <> v_tenant THEN
     RAISE EXCEPTION 'Acesso negado: escola inválida';
   END IF;

   IF NOT public.user_has_role_in_school(p_escola_id, array['secretaria','diretor','admin','admin_escola','staff_admin']) THEN
     RAISE EXCEPTION 'Acesso negado: permissões insuficientes';
   END IF;

   SELECT status
   INTO v_cand
   FROM public.candidaturas
   WHERE id = p_candidatura_id
     AND escola_id = v_tenant
   FOR UPDATE;

   IF v_cand.status IS NULL THEN
     RAISE EXCEPTION 'Candidatura não encontrada ou acesso negado';
   END IF;

   v_from := v_cand.status;

   IF v_from = v_to THEN
     RETURN p_candidatura_id;
   END IF;

   -- ADICIONADO 'rascunho', 'pendente', 'documentos_reenviados' E 'lista_espera' NA LISTA
   IF v_from NOT IN ('rascunho', 'submetida', 'em_analise', 'aprovada', 'aguardando_pagamento', 'aguardando_compensacao', 'pendente', 'documentos_reenviados', 'lista_espera') THEN
     RAISE EXCEPTION 'Transição inválida: % -> %', v_from, v_to;
   END IF;

   INSERT INTO public.candidaturas_status_log (
     escola_id,
     candidatura_id,
     from_status,
     to_status,
     motivo
   ) VALUES (
     p_escola_id,
     p_candidatura_id,
     v_from,
     v_to,
     p_motivo
   );

   PERFORM set_config('app.rpc_internal', 'on', true);

   UPDATE public.candidaturas
   SET
     status = v_to,
     dados_candidato = coalesce(dados_candidato, '{}'::jsonb) ||
       jsonb_build_object(
         'arquivado_motivo', p_motivo,
         'arquivado_at', now()
       ),
     updated_at = now()
   WHERE id = p_candidatura_id
     AND escola_id = v_tenant;

   PERFORM internal.record_school_approval_v1(p_escola_id,'candidaturas',p_candidatura_id,jsonb_build_object('status',v_cand.status),jsonb_build_object('status',v_to),p_motivo,ARRAY['secretaria','diretor','admin','admin_escola','staff_admin']::text[],'secretaria','archive');
  RETURN p_candidatura_id;
 END;
 $function$;

CREATE OR REPLACE FUNCTION public.admissao_reabrir(p_escola_id uuid, p_candidatura_id uuid, p_motivo text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
 DECLARE
   v_tenant uuid := public.current_tenant_escola_id();
   v_cand record;
 BEGIN
 PERFORM internal.school_approval_roles_v1(p_escola_id,ARRAY['secretaria','diretor','admin','admin_escola','staff_admin']::text[]);
 IF length(btrim(coalesce(p_motivo,''))) NOT BETWEEN 5 AND 500 THEN RAISE EXCEPTION 'SCHOOL_APPROVAL_REASON_REQUIRED' USING ERRCODE='22023'; END IF;
   IF p_motivo IS NULL OR length(trim(p_motivo)) < 3 THEN
     RAISE EXCEPTION 'Motivo de reabertura é obrigatório (mín. 3 caracteres).';
   END IF;

   IF p_escola_id IS NULL OR p_escola_id <> v_tenant THEN
     RAISE EXCEPTION 'Acesso negado: escola inválida';
   END IF;

   IF NOT public.user_has_role_in_school(p_escola_id, array['secretaria','diretor','admin','admin_escola','staff_admin']) THEN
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

   -- Só faz sentido reabrir o que está fechado (rejeitada ou arquivada)
   IF v_cand.status NOT IN ('rejeitada', 'arquivada') THEN
     RAISE EXCEPTION 'Apenas candidaturas rejeitadas ou arquivadas podem ser reabertas. Status atual: %', v_cand.status;
   END IF;

   INSERT INTO public.candidaturas_status_log (
     escola_id,
     candidatura_id,
     from_status,
     to_status,
     motivo
   ) VALUES (
     p_escola_id,
     p_candidatura_id,
     v_cand.status,
     'em_analise',
     trim(p_motivo)
   );

   PERFORM set_config('app.rpc_internal', 'on', true);

   UPDATE public.candidaturas
   SET
     status = 'em_analise',
     updated_at = now()
   WHERE id = p_candidatura_id
     AND escola_id = v_tenant;

   PERFORM internal.record_school_approval_v1(p_escola_id,'candidaturas',p_candidatura_id,jsonb_build_object('status',v_cand.status),jsonb_build_object('status','em_analise'),p_motivo,ARRAY['secretaria','diretor','admin','admin_escola','staff_admin']::text[],'secretaria','reopen');
  RETURN p_candidatura_id;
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
 PERFORM internal.school_approval_roles_v1(p_escola_id,ARRAY['secretaria','diretor','admin','admin_escola','staff_admin','financeiro']::text[]);
 IF length(btrim(coalesce(p_motivo,''))) NOT BETWEEN 5 AND 500 THEN RAISE EXCEPTION 'SCHOOL_APPROVAL_REASON_REQUIRED' USING ERRCODE='22023'; END IF;
   IF p_motivo IS NULL OR length(trim(p_motivo)) < 3 THEN
     RAISE EXCEPTION 'Motivo de rejeição é obrigatório.';
   END IF;

   IF p_escola_id IS NULL OR p_escola_id <> v_tenant THEN
     RAISE EXCEPTION 'Acesso negado: escola inválida';
   END IF;

   IF NOT public.user_has_role_in_school(p_escola_id, array['secretaria','diretor','admin','admin_escola','staff_admin','financeiro']) THEN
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

   IF p_metadata->>'origem'='financeiro_candidaturas_rejeitar' THEN
     IF NOT coalesce(public.klasse_auth_session_live(),false)
        OR v_cand.status NOT IN ('aguardando_pagamento','aguardando_compensacao')
        OR p_metadata->>'receiving_revision' IS NULL
        OR v_cand.updated_at IS DISTINCT FROM (p_metadata->>'receiving_revision')::timestamptz
     THEN RAISE EXCEPTION 'ADMISSION_CHECKOUT_STALE_REVIEW' USING ERRCODE='40001'; END IF;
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

   PERFORM internal.record_school_approval_v1(p_escola_id,'candidaturas',p_candidatura_id,jsonb_build_object('status',v_cand.status),jsonb_build_object('status','rejeitada'),p_motivo,ARRAY['secretaria','diretor','admin','admin_escola','staff_admin','financeiro']::text[],'secretaria','reject');
  RETURN p_candidatura_id;
 END;
 $function$;

CREATE OR REPLACE FUNCTION public.admissao_unsubmit(p_escola_id uuid, p_candidatura_id uuid, p_motivo text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_tenant uuid := public.current_tenant_escola_id();
  v_cand record;
BEGIN
 PERFORM internal.school_approval_roles_v1(p_escola_id,ARRAY['secretaria','diretor','admin','admin_escola','staff_admin']::text[]);
 IF length(btrim(coalesce(p_motivo,''))) NOT BETWEEN 5 AND 500 THEN RAISE EXCEPTION 'SCHOOL_APPROVAL_REASON_REQUIRED' USING ERRCODE='22023'; END IF;
  IF p_escola_id IS NULL OR p_escola_id <> v_tenant THEN
    RAISE EXCEPTION 'Acesso negado: escola inválida';
  END IF;

  IF NOT public.user_has_role_in_school(p_escola_id, array['secretaria','diretor','admin','admin_escola','staff_admin']) THEN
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

  IF v_cand.status = 'rascunho' THEN
    RETURN p_candidatura_id;
  END IF;

  IF v_cand.status NOT IN ('submetida', 'em_analise', 'aprovada', 'aguardando_pagamento', 'aguardando_compensacao') THEN
    RAISE EXCEPTION 'Transição inválida: % -> rascunho', v_cand.status;
  END IF;

  INSERT INTO public.candidaturas_status_log (
    escola_id,
    candidatura_id,
    from_status,
    to_status,
    motivo
  ) VALUES (
    p_escola_id,
    p_candidatura_id,
    v_cand.status,
    'rascunho',
    p_motivo
  );

  PERFORM set_config('app.rpc_internal', 'on', true);

  UPDATE public.candidaturas
  SET
    status = 'rascunho',
    dados_candidato = coalesce(dados_candidato, '{}'::jsonb) ||
      jsonb_build_object(
        'last_unsubmit_motivo', p_motivo,
        'last_unsubmit_at', now()
      ),
    updated_at = now()
  WHERE id = p_candidatura_id
    AND escola_id = v_tenant;

  PERFORM internal.record_school_approval_v1(p_escola_id,'candidaturas',p_candidatura_id,jsonb_build_object('status',v_cand.status),jsonb_build_object('status','rascunho'),p_motivo,ARRAY['secretaria','diretor','admin','admin_escola','staff_admin']::text[],'secretaria','unsubmit');
  RETURN p_candidatura_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.admissao_marcar_pendencias_documentos(p_escola_id uuid, p_candidatura_id uuid, p_pendencias jsonb, p_motivo text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_tenant uuid := public.current_tenant_escola_id();
  v_cand public.candidaturas%ROWTYPE;
  v_pendencias jsonb := '[]'::jsonb;
  v_dados jsonb := '{}'::jsonb;
  v_motivo text := nullif(btrim(coalesce(p_motivo, '')), '');
  v_catalogo jsonb := '[]'::jsonb;
  v_sla_horas integer := 72;
  v_pendencia_expira_at timestamptz;
BEGIN
 PERFORM internal.school_approval_roles_v1(p_escola_id,ARRAY['secretaria','diretor','admin','admin_escola','staff_admin']::text[]);
 IF length(btrim(coalesce(p_motivo,''))) NOT BETWEEN 5 AND 500 THEN RAISE EXCEPTION 'SCHOOL_APPROVAL_REASON_REQUIRED' USING ERRCODE='22023'; END IF;
  IF p_escola_id IS NULL OR p_candidatura_id IS NULL THEN
    RAISE EXCEPTION 'Escola e candidatura são obrigatórias.';
  END IF;

  IF p_escola_id <> v_tenant THEN
    RAISE EXCEPTION 'Acesso negado: escola inválida.';
  END IF;

  IF NOT public.user_has_role_in_school(p_escola_id, array['secretaria','diretor','admin','admin_escola','staff_admin']) THEN
    RAISE EXCEPTION 'Acesso negado: permissões insuficientes.';
  END IF;

  IF jsonb_typeof(coalesce(p_pendencias, '[]'::jsonb)) <> 'array'
    OR jsonb_array_length(coalesce(p_pendencias, '[]'::jsonb)) = 0
    OR jsonb_array_length(coalesce(p_pendencias, '[]'::jsonb)) > 20
  THEN
    RAISE EXCEPTION 'Informe pelo menos uma pendência documental válida.';
  END IF;

  SELECT
    CASE
      WHEN jsonb_typeof(e.config_portal_admissao->'documentos_admissao_catalogo') = 'array'
        AND jsonb_array_length(e.config_portal_admissao->'documentos_admissao_catalogo') > 0
        THEN e.config_portal_admissao->'documentos_admissao_catalogo'
      ELSE '[]'::jsonb
    END,
    CASE
      WHEN coalesce(e.config_portal_admissao->>'pendencia_sla_horas', '') ~ '^[0-9]+$'
        THEN greatest(1, least(720, (e.config_portal_admissao->>'pendencia_sla_horas')::integer))
      ELSE 72
    END
  INTO v_catalogo, v_sla_horas
  FROM public.escolas e
  WHERE e.id = p_escola_id;

  v_pendencia_expira_at := now() + make_interval(hours => coalesce(v_sla_horas, 72));

  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', item.id,
        'label', item.label,
        'motivo', item.motivo,
        'custom', item.custom
      )
      ORDER BY item.label
    ),
    '[]'::jsonb
  )
  INTO v_pendencias
  FROM (
    SELECT DISTINCT ON (lower(btrim(value->>'id')))
      lower(btrim(value->>'id')) AS id,
      left(nullif(btrim(value->>'label'), ''), 120) AS label,
      left(nullif(btrim(value->>'motivo'), ''), 500) AS motivo,
      coalesce((value->>'custom')::boolean, false) AS custom
    FROM jsonb_array_elements(p_pendencias) AS raw(value)
    WHERE jsonb_typeof(raw.value) = 'object'
      AND lower(btrim(raw.value->>'id')) ~ '^[a-z0-9_-]{1,120}$'
      AND nullif(btrim(raw.value->>'label'), '') IS NOT NULL
      AND nullif(btrim(raw.value->>'motivo'), '') IS NOT NULL
      AND (
        coalesce((raw.value->>'custom')::boolean, false)
        OR EXISTS (
          SELECT 1
          FROM jsonb_array_elements(v_catalogo) AS catalog(value)
          WHERE lower(btrim(catalog.value->>'id')) = lower(btrim(raw.value->>'id'))
        )
      )
    ORDER BY lower(btrim(value->>'id')), left(nullif(btrim(value->>'label'), ''), 120)
  ) AS item;

  IF jsonb_array_length(v_pendencias) = 0 THEN
    RAISE EXCEPTION 'Use documentos do catálogo ou marque o item como extra.';
  END IF;

  SELECT *
  INTO v_cand
  FROM public.candidaturas c
  WHERE c.id = p_candidatura_id
    AND c.escola_id = p_escola_id
  FOR UPDATE;

  IF v_cand.id IS NULL THEN
    RAISE EXCEPTION 'Candidatura não encontrada.';
  END IF;

  IF lower(coalesce(v_cand.status, '')) IN ('matriculado', 'rejeitada', 'arquivado') THEN
    RAISE EXCEPTION 'Candidatura finalizada não pode receber pendência documental.';
  END IF;

  IF jsonb_typeof(coalesce(v_cand.dados_candidato, '{}'::jsonb)) = 'object' THEN
    v_dados := coalesce(v_cand.dados_candidato, '{}'::jsonb);
  END IF;

  v_dados := jsonb_set(v_dados, '{pendencias}', v_pendencias, true);
  v_dados := jsonb_set(v_dados, '{pendencia_motivo}', to_jsonb(v_motivo), true);
  v_dados := jsonb_set(v_dados, '{pendencia_at}', to_jsonb(now()), true);
  v_dados := jsonb_set(v_dados, '{pendencia_expira_at}', to_jsonb(v_pendencia_expira_at), true);
  v_dados := jsonb_set(v_dados, '{pendencia_sla_horas}', to_jsonb(coalesce(v_sla_horas, 72)), true);

  PERFORM set_config('app.rpc_internal', 'on', true);

  UPDATE public.candidaturas
  SET
    status = 'pendente',
    expires_at = NULL,
    dados_candidato = v_dados,
    updated_at = now()
  WHERE id = p_candidatura_id
    AND escola_id = p_escola_id;

  INSERT INTO public.candidaturas_status_log (
    escola_id,
    candidatura_id,
    actor_user_id,
    from_status,
    to_status,
    motivo,
    metadata
  ) VALUES (
    p_escola_id,
    p_candidatura_id,
    auth.uid(),
    v_cand.status,
    'pendente',
    coalesce(v_motivo, 'Pendência documental solicitada pela secretaria'),
    jsonb_build_object(
      'source', 'SECRETARIA',
      'tipo', 'DOCUMENTOS_PENDENTES',
      'pendencias', v_pendencias,
      'pendencia_sla_horas', coalesce(v_sla_horas, 72),
      'pendencia_expira_at', v_pendencia_expira_at
    )
  );

 PERFORM internal.record_school_approval_v1(p_escola_id,'candidaturas',p_candidatura_id,jsonb_build_object('status',v_cand.status),jsonb_build_object('status','pendente'),p_motivo,ARRAY['secretaria','diretor','admin','admin_escola','staff_admin']::text[],'secretaria','document_pending');
  RETURN jsonb_build_object(
    'ok', true,
    'status', 'pendente',
    'pendencias', v_pendencias,
    'pendencia_expira_at', v_pendencia_expira_at
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.admissao_revisar_documentos_reenviados(p_escola_id uuid, p_candidatura_id uuid, p_motivo text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_tenant uuid := public.current_tenant_escola_id();
  v_cand public.candidaturas%ROWTYPE;
  v_dados jsonb := '{}'::jsonb;
  v_motivo text := nullif(btrim(coalesce(p_motivo, '')), '');
BEGIN
 PERFORM internal.school_approval_roles_v1(p_escola_id,ARRAY['secretaria','diretor','admin','admin_escola','staff_admin']::text[]);
 IF length(btrim(coalesce(p_motivo,''))) NOT BETWEEN 5 AND 500 THEN RAISE EXCEPTION 'SCHOOL_APPROVAL_REASON_REQUIRED' USING ERRCODE='22023'; END IF;
  IF p_escola_id IS NULL OR p_candidatura_id IS NULL THEN
    RAISE EXCEPTION 'Escola e candidatura são obrigatórias.';
  END IF;

  IF p_escola_id <> v_tenant THEN
    RAISE EXCEPTION 'Acesso negado: escola inválida.';
  END IF;

  IF NOT public.user_has_role_in_school(p_escola_id, array['secretaria','diretor','admin','admin_escola','staff_admin']) THEN
    RAISE EXCEPTION 'Acesso negado: permissões insuficientes.';
  END IF;

  SELECT *
  INTO v_cand
  FROM public.candidaturas c
  WHERE c.id = p_candidatura_id
    AND c.escola_id = p_escola_id
  FOR UPDATE;

  IF v_cand.id IS NULL THEN
    RAISE EXCEPTION 'Candidatura não encontrada.';
  END IF;

  IF lower(coalesce(v_cand.status, '')) <> 'documentos_reenviados' THEN
    RAISE EXCEPTION 'Apenas candidaturas com documentos re-enviados podem ser aceites nesta ação.';
  END IF;

  IF jsonb_typeof(coalesce(v_cand.dados_candidato, '{}'::jsonb)) = 'object' THEN
    v_dados := coalesce(v_cand.dados_candidato, '{}'::jsonb);
  END IF;

  v_dados := jsonb_set(v_dados, '{pendencias}', '[]'::jsonb, true);
  v_dados := v_dados - 'pendencia_expira_at' - 'pendencia_motivo';
  v_dados := jsonb_set(v_dados, '{documentos_revisados_at}', to_jsonb(now()), true);

  PERFORM set_config('app.rpc_internal', 'on', true);

  UPDATE public.candidaturas
  SET
    status = 'submetida',
    dados_candidato = v_dados,
    updated_at = now()
  WHERE id = p_candidatura_id
    AND escola_id = p_escola_id;

  INSERT INTO public.candidaturas_status_log (
    escola_id,
    candidatura_id,
    actor_user_id,
    from_status,
    to_status,
    motivo,
    metadata
  ) VALUES (
    p_escola_id,
    p_candidatura_id,
    auth.uid(),
    v_cand.status,
    'submetida',
    coalesce(v_motivo, 'Documentos re-enviados aceites pela secretaria'),
    jsonb_build_object(
      'source', 'SECRETARIA',
      'tipo', 'DOCUMENTOS_REENVIADOS_ACEITES'
    )
  );

 PERFORM internal.record_school_approval_v1(p_escola_id,'candidaturas',p_candidatura_id,jsonb_build_object('status',v_cand.status),jsonb_build_object('status','submetida'),p_motivo,ARRAY['secretaria','diretor','admin','admin_escola','staff_admin']::text[],'secretaria','document_accept');
  RETURN jsonb_build_object('ok', true, 'status', 'submetida');
END;
$function$;
