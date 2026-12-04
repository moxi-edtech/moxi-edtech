-- DRAFT: not applied by migrations. Validate against effective schema and all provisioning/partner writers before promotion.
BEGIN;
ALTER TABLE public.crm_leads ADD COLUMN taxa_ativacao_original integer,
  ADD CONSTRAINT crm_activation_waiver_valid CHECK (taxa_ativacao_original IS NULL OR (taxa_ativacao_original BETWEEN 1 AND 100000000 AND taxa_ativacao IS NOT NULL AND taxa_ativacao=0));
ALTER TABLE public.onboarding_requests ADD COLUMN crm_intake_only boolean NOT NULL DEFAULT false;
ALTER TABLE public.onboarding_requests ADD CONSTRAINT crm_intake_not_activated CHECK (NOT crm_intake_only OR (crm_lead_id IS NOT NULL AND escola_id IS NULL AND status IN ('pendente','em_configuracao','cancelado') AND condicoes_publicadas IS NULL));

CREATE OR REPLACE FUNCTION klasse_private.crm_proposal_snapshot(l public.crm_leads) RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_object('status',l.commercial_status,'plano_estimado',l.plano_estimado,'alunos_estimados',l.alunos_estimados,'trial_days',l.trial_days,'taxa_ativacao',l.taxa_ativacao,'taxa_ativacao_original',l.taxa_ativacao_original,'mensalidade_kz',l.mensalidade_kz,'proposal_file_path',l.proposal_file_path,'proposal_file_name',l.proposal_file_name)
$$;

CREATE FUNCTION klasse_private.crm_guard_intake_only() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF TG_OP='INSERT' THEN
   IF NEW.crm_intake_only AND (current_user IN ('authenticated','anon') OR NOT klasse_private.crm_admin()) THEN
     RAISE EXCEPTION 'forbidden intake creation' USING ERRCODE='42501';
   END IF;
 ELSE
   IF OLD.crm_intake_only AND NEW.crm_lead_id IS DISTINCT FROM OLD.crm_lead_id THEN
     RAISE EXCEPTION 'intake association is immutable' USING ERRCODE='42501';
   END IF;
   IF NEW.crm_intake_only IS DISTINCT FROM OLD.crm_intake_only THEN
     IF NEW.crm_intake_only OR current_user IN ('authenticated','anon') OR NOT klasse_private.crm_admin()
       OR NOT EXISTS(SELECT 1 FROM public.crm_leads l WHERE l.id=OLD.crm_lead_id AND l.onboarding_request_id=OLD.id AND l.converted_at IS NOT NULL AND l.etapa='ganho' AND l.commercial_status IN ('aceite_comercial','aguardando_contrato_klasse') AND l.archived_at IS NULL) THEN
       RAISE EXCEPTION 'commercial activation required' USING ERRCODE='42501';
     END IF;
   END IF;
 END IF;
 RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION klasse_private.crm_guard_intake_only() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER crm_guard_intake_only BEFORE INSERT OR UPDATE ON public.onboarding_requests FOR EACH ROW EXECUTE FUNCTION klasse_private.crm_guard_intake_only();

CREATE OR REPLACE FUNCTION klasse_private.crm_commercial_command(p_id uuid, p_expected timestamptz, p_action text, p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE l public.crm_leads%ROWTYPE; rid uuid; v_status text; v_note text;
BEGIN
  IF NOT klasse_private.crm_admin() THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
  SELECT * INTO l FROM public.crm_leads WHERE id=p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'lead not found' USING ERRCODE='P0002'; END IF;
  IF l.archived_at IS NOT NULL THEN RAISE EXCEPTION 'lead archived' USING ERRCODE='40001'; END IF;
  IF p_action IN ('prepare_intake','convert') AND l.onboarding_request_id IS NOT NULL AND (p_action='prepare_intake' OR NOT EXISTS(SELECT 1 FROM public.onboarding_requests WHERE id=l.onboarding_request_id AND crm_intake_only)) THEN
    IF NOT EXISTS(SELECT 1 FROM public.onboarding_requests WHERE id=l.onboarding_request_id AND crm_lead_id=p_id) THEN RAISE EXCEPTION 'inconsistent onboarding link' USING ERRCODE='40001'; END IF;
    RETURN jsonb_build_object('id',l.onboarding_request_id,'already_converted',NOT EXISTS(SELECT 1 FROM public.onboarding_requests WHERE id=l.onboarding_request_id AND crm_intake_only));
  END IF;
  IF l.updated_at IS DISTINCT FROM p_expected THEN RAISE EXCEPTION 'lead changed' USING ERRCODE='40001'; END IF;
  IF p_action='note' THEN
    v_note:=btrim(coalesce(p_data->>'notes',''));
    IF length(v_note) NOT BETWEEN 1 AND 4000 THEN RAISE EXCEPTION 'invalid note' USING ERRCODE='22023'; END IF;
    INSERT INTO public.audit_logs(user_id,acao,entity,entity_id,details)
    VALUES(auth.uid(),'CRM_INTERNAL_INTERACTION','crm_leads',p_id::text,jsonb_build_object('notes',v_note));
    RETURN jsonb_build_object('ok',true);
  END IF;
  -- Operational follow-up remains editable after conversion; commercial terms do not.
  IF p_action='record_payment' THEN
    IF p_data->>'kind'='activacao' AND l.taxa_ativacao_original IS NOT NULL THEN RAISE EXCEPTION 'activation fee waived' USING ERRCODE='22023'; END IF;
    IF jsonb_typeof(p_data) IS DISTINCT FROM 'object'
       OR coalesce(p_data->>'kind','') NOT IN ('mensalidade','activacao','outro')
       OR coalesce(p_data->>'amount_kz','') !~ '^[0-9]{1,9}$'
       OR (p_data->>'amount_kz')::bigint NOT BETWEEN 1 AND 100000000
       OR coalesce(p_data->>'paid_on','') !~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}$'
       OR (p_data->>'paid_on')::date>(clock_timestamp() AT TIME ZONE 'Africa/Luanda')::date
       OR coalesce(length(btrim(p_data->>'reference')),0) NOT BETWEEN 2 AND 160
    THEN RAISE EXCEPTION 'invalid receipt' USING ERRCODE='22023'; END IF;
    INSERT INTO public.crm_payment_confirmations(crm_lead_id,kind,amount_kz,paid_on,reference,confirmed_by)
    VALUES(p_id,p_data->>'kind',(p_data->>'amount_kz')::bigint,(p_data->>'paid_on')::date,btrim(p_data->>'reference'),auth.uid()) RETURNING id INTO rid;
    INSERT INTO public.audit_logs(user_id,acao,entity,entity_id,details)
    VALUES(auth.uid(),'CRM_COMMERCIAL_PAYMENT_CONFIRMED','crm_leads',p_id::text,jsonb_build_object('notes','Pagamento comercial confirmado: '||(p_data->>'amount_kz')||' Kz, '||(p_data->>'paid_on'),'receipt_id',rid));
    RETURN jsonb_build_object('id',rid);
  ELSIF p_action='void_payment' THEN
    IF coalesce(length(btrim(p_data->>'reason')),0) NOT BETWEEN 2 AND 500 THEN RAISE EXCEPTION 'invalid reason' USING ERRCODE='22023'; END IF;
    UPDATE public.crm_payment_confirmations SET voided_at=clock_timestamp(),voided_by=auth.uid(),void_reason=btrim(p_data->>'reason')
      WHERE id=(p_data->>'id')::uuid AND crm_lead_id=p_id AND voided_at IS NULL RETURNING id INTO rid;
    IF NOT FOUND THEN RAISE EXCEPTION 'receipt unavailable' USING ERRCODE='40001'; END IF;
    INSERT INTO public.audit_logs(user_id,acao,entity,entity_id,details)
    VALUES(auth.uid(),'CRM_COMMERCIAL_PAYMENT_VOIDED','crm_leads',p_id::text,jsonb_build_object('notes',btrim(p_data->>'reason'),'receipt_id',rid));
    RETURN jsonb_build_object('id',rid);
  END IF;
  IF p_action='follow_up' THEN
    IF jsonb_typeof(p_data) IS DISTINCT FROM 'object'
       OR jsonb_typeof(p_data->'proxima_acao') IS DISTINCT FROM 'string'
       OR length(btrim(p_data->>'proxima_acao'))>255
       OR coalesce(jsonb_typeof(p_data->'proxima_acao_data'),'missing') NOT IN ('string','null')
       OR coalesce(jsonb_typeof(p_data->'internal_owner_id'),'missing') NOT IN ('string','null')
       OR (btrim(p_data->>'proxima_acao')='' AND p_data->>'proxima_acao_data' IS NOT NULL)
       OR (p_data->>'proxima_acao_data' IS NOT NULL AND p_data->>'proxima_acao_data' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})$')
    THEN RAISE EXCEPTION 'invalid follow-up' USING ERRCODE='22023'; END IF;
    UPDATE public.crm_leads SET proxima_acao=nullif(btrim(p_data->>'proxima_acao'),''),
       proxima_acao_data=(p_data->>'proxima_acao_data')::timestamptz,
       internal_owner_id=(p_data->>'internal_owner_id')::uuid WHERE id=p_id;
    INSERT INTO public.audit_logs(user_id,acao,entity,entity_id,details)
    VALUES(auth.uid(),'CRM_LEAD_FOLLOW_UP_UPDATED','crm_leads',p_id::text,jsonb_build_object('notes',nullif(btrim(p_data->>'proxima_acao'),''),'deadline',p_data->>'proxima_acao_data','owner',p_data->>'internal_owner_id'));
    RETURN jsonb_build_object('id',p_id);
  END IF;
  IF l.converted_at IS NOT NULL OR (l.onboarding_request_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.onboarding_requests WHERE id=l.onboarding_request_id AND crm_lead_id=p_id AND crm_intake_only AND status IN ('pendente','em_configuracao'))) THEN RAISE EXCEPTION 'lead converted or unavailable' USING ERRCODE='40001'; END IF;
  IF p_action='prepare_intake' THEN
    IF l.etapa='perdido' OR EXISTS(SELECT 1 FROM public.onboarding_requests WHERE crm_lead_id=p_id) THEN RAISE EXCEPTION 'invalid intake' USING ERRCODE='40001'; END IF;
    INSERT INTO public.onboarding_requests(status,source,escola_nome,escola_tel,escola_email,director_nome,director_tel,financeiro,utilizadores,crm_lead_id,crm_intake_only)
    VALUES('pendente','super_admin_manual',l.nome_escola,l.telefone,l.email,l.nome_contacto,l.telefone,'{}'::jsonb,'{}'::jsonb,p_id,true) RETURNING id INTO rid;
    UPDATE public.crm_leads SET onboarding_request_id=rid WHERE id=p_id;
    INSERT INTO public.audit_logs(user_id,acao,entity,entity_id,details) VALUES(auth.uid(),'CRM_LEAD_INTAKE_PREPARED','crm_leads',p_id::text,jsonb_build_object('onboarding_request_id',rid));
    RETURN jsonb_build_object('id',rid);
  END IF;
  IF p_action='save' THEN
    v_status:=p_data->>'commercial_status';
    IF p_data ? 'taxa_ativacao_original' AND jsonb_typeof(p_data->'taxa_ativacao_original') IS DISTINCT FROM 'null' AND
       (jsonb_typeof(p_data->'taxa_ativacao_original') IS DISTINCT FROM 'number' OR coalesce(p_data->>'taxa_ativacao_original','') !~ '^[0-9]{1,9}
    IF coalesce(p_data->>'plano_estimado','') NOT IN ('essencial','profissional','premium')
      OR coalesce(v_status,'') NOT IN ('rascunho','proposta_enviada','aceite_comercial','aguardando_contrato_klasse')
      OR coalesce(p_data->>'segmento','') NOT IN ('publica','privada','comparticipada')
      OR coalesce(length(btrim(p_data->>'nome_escola')),0) NOT BETWEEN 1 AND 255
      OR coalesce((p_data->>'alunos_estimados')::integer,-1) NOT BETWEEN 0 AND 1000000
      OR coalesce((p_data->>'trial_days')::integer,-1) NOT BETWEEN 0 AND 30
      OR coalesce((p_data->>'taxa_ativacao')::integer,-1) NOT BETWEEN 0 AND 100000000
      OR (p_data->>'mensalidade_kz' IS NOT NULL AND (p_data->>'mensalidade_kz')::integer NOT BETWEEN 0 AND 100000000)
      OR (v_status<>'rascunho' AND (coalesce((p_data->>'mensalidade_kz')::integer,0)<=0 OR (p_data->>'alunos_estimados')::integer<=0))
      OR coalesce(p_data->>'etapa','') NOT IN ('prospeccao','contacto','apresentacao','negociacao','ganho','perdido')
      OR (p_data->>'etapa'='ganho' AND v_status NOT IN ('aceite_comercial','aguardando_contrato_klasse'))
      OR (p_data->>'etapa'='perdido' AND length(btrim(coalesce(p_data->>'motivo_perda','')))=0)
      OR jsonb_typeof(p_data->'niveis_ensino') IS DISTINCT FROM 'array'
    THEN RAISE EXCEPTION 'invalid commercial data' USING ERRCODE='22023'; END IF;
    UPDATE public.crm_leads SET
      nome_escola=btrim(p_data->>'nome_escola'), nome_contacto=nullif(btrim(p_data->>'nome_contacto'),''),
      telefone=nullif(btrim(p_data->>'telefone'),''), email=nullif(btrim(p_data->>'email'),''),
      segmento=p_data->>'segmento', alunos_estimados=(p_data->>'alunos_estimados')::integer,
      plano_estimado=p_data->>'plano_estimado', trial_days=(p_data->>'trial_days')::integer,
      taxa_ativacao=(p_data->>'taxa_ativacao')::integer, taxa_ativacao_original=CASE WHEN p_data ? 'taxa_ativacao_original' THEN (p_data->>'taxa_ativacao_original')::integer ELSE l.taxa_ativacao_original END, mensalidade_kz=(p_data->>'mensalidade_kz')::integer,
      commercial_status=v_status, commercial_status_updated_at=CASE WHEN l.commercial_status<>v_status THEN now() ELSE l.commercial_status_updated_at END,
      aceite_comercial_at=CASE WHEN v_status IN ('aceite_comercial','aguardando_contrato_klasse') THEN coalesce(l.aceite_comercial_at,now()) ELSE NULL END,
      etapa=p_data->>'etapa', motivo_perda=CASE WHEN p_data->>'etapa'='perdido' THEN btrim(p_data->>'motivo_perda') ELSE NULL END,
      curriculum_preset=nullif(p_data->>'curriculum_preset',''), niveis_ensino=ARRAY(SELECT jsonb_array_elements_text(p_data->'niveis_ensino')),
      contacto_secretaria=nullif(p_data->'contacto_secretaria','null'::jsonb),
      contacto_financeiro=nullif(p_data->'contacto_financeiro','null'::jsonb),
      contacto_pedagogico=nullif(p_data->'contacto_pedagogico','null'::jsonb)
    WHERE id=p_id;
    INSERT INTO public.audit_logs(user_id,acao,entity,entity_id,details) VALUES(auth.uid(),'CRM_LEAD_COMMERCIAL_UPDATED','crm_leads',p_id::text,
      jsonb_build_object('before',jsonb_build_object('plano_estimado',l.plano_estimado,'mensalidade_kz',l.mensalidade_kz,'taxa_ativacao',l.taxa_ativacao,'taxa_ativacao_original',l.taxa_ativacao_original,'trial_days',l.trial_days,'commercial_status',l.commercial_status),
      'after',jsonb_build_object('plano_estimado',p_data->>'plano_estimado','mensalidade_kz',p_data->'mensalidade_kz','taxa_ativacao',p_data->'taxa_ativacao','taxa_ativacao_original',CASE WHEN p_data ? 'taxa_ativacao_original' THEN p_data->>'taxa_ativacao_original' ELSE l.taxa_ativacao_original::text END,'trial_days',p_data->'trial_days','commercial_status',v_status)));
  ELSIF p_action='attach' THEN
    IF coalesce(p_data->>'path','') NOT LIKE 'crm-leads/internal/'||p_id::text||'/%' OR coalesce(length(p_data->>'name'),0) NOT BETWEEN 1 AND 240
      OR NOT EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='onboarding' AND name=p_data->>'path')
    THEN RAISE EXCEPTION 'invalid proposal' USING ERRCODE='22023'; END IF;
    UPDATE public.crm_leads SET proposal_file_path=p_data->>'path',proposal_file_name=p_data->>'name' WHERE id=p_id;
    INSERT INTO public.audit_logs(user_id,acao,entity,entity_id,details) VALUES(auth.uid(),'CRM_LEAD_PROPOSAL_UPLOADED','crm_leads',p_id::text,jsonb_build_object('file_name',p_data->>'name'));
  ELSIF p_action='convert' THEN
    IF l.etapa<>'ganho' OR l.commercial_status NOT IN ('aceite_comercial','aguardando_contrato_klasse')
      OR coalesce(l.plano_estimado,'') NOT IN ('essencial','profissional','premium')
      OR coalesce(l.alunos_estimados,0)<=0 OR coalesce(l.mensalidade_kz,0)<=0
      OR l.trial_days IS NULL OR l.trial_days NOT BETWEEN 0 AND 30 OR l.taxa_ativacao IS NULL OR l.taxa_ativacao<0
    THEN RAISE EXCEPTION 'commercial conditions incomplete' USING ERRCODE='22023'; END IF;
    -- An orphaned inverse link requires manual reconciliation.
    SELECT id INTO rid FROM public.onboarding_requests WHERE crm_lead_id=p_id FOR UPDATE;
    IF rid IS DISTINCT FROM l.onboarding_request_id THEN RAISE EXCEPTION 'inconsistent onboarding link' USING ERRCODE='40001'; END IF;
    IF rid IS NOT NULL THEN
      IF NOT EXISTS(SELECT 1 FROM public.onboarding_requests WHERE id=rid AND crm_intake_only AND status IN ('pendente','em_configuracao') AND escola_id IS NULL) THEN RAISE EXCEPTION 'intake unavailable' USING ERRCODE='40001'; END IF;
      UPDATE public.crm_leads SET converted_at=now() WHERE id=p_id;
      UPDATE public.onboarding_requests SET crm_intake_only=false,financeiro=coalesce(financeiro,'{}'::jsonb)||jsonb_build_object('total_alunos',l.alunos_estimados::text,'plano_interesse',l.plano_estimado,'origem_campanha','crm_interno','crm_lead_id',p_id,'trial_days',l.trial_days,'taxa_ativacao',l.taxa_ativacao,'taxa_ativacao_original',l.taxa_ativacao_original,'mensalidade_kz',l.mensalidade_kz,'commercial_status',l.commercial_status,'proposal_file_name',l.proposal_file_name,'influencer_codigo',l.afiliado_codigo) WHERE id=rid;
    ELSE
      INSERT INTO public.onboarding_requests(status,source,ano_letivo,escola_provincia,escola_nome,escola_tel,escola_email,director_nome,director_tel,financeiro,utilizadores,crm_lead_id,curriculum_preset,niveis_ensino,contacto_secretaria,contacto_financeiro,contacto_pedagogico)
      VALUES('pendente','super_admin_manual',NULL,NULL,l.nome_escola,l.telefone,l.email,l.nome_contacto,l.telefone,
        jsonb_build_object('total_alunos',l.alunos_estimados::text,'plano_interesse',l.plano_estimado,'origem_campanha','crm_interno','crm_lead_id',p_id,'trial_days',l.trial_days,'taxa_ativacao',l.taxa_ativacao,'taxa_ativacao_original',l.taxa_ativacao_original,'mensalidade_kz',l.mensalidade_kz,'commercial_status',l.commercial_status,'proposal_file_name',l.proposal_file_name,'influencer_codigo',l.afiliado_codigo),
        jsonb_build_object('principal',jsonb_build_object('nome',l.nome_contacto,'tel',l.telefone),'secretaria',l.contacto_secretaria,'financeiro',l.contacto_financeiro,'pedagogico',l.contacto_pedagogico,
          'contactos_primeiro_acesso',coalesce((SELECT jsonb_agg(jsonb_build_object('nome',c.contact->>'nome','email',lower(c.contact->>'email'),'telefone',c.contact->>'telefone','funcao',c.role))
            FROM (SELECT DISTINCT ON (lower(contact->>'email')) role,contact FROM (VALUES ('secretaria',l.contacto_secretaria),('financeiro',l.contacto_financeiro),('pedagogico',l.contacto_pedagogico)) v(role,contact)
            WHERE length(btrim(coalesce(contact->>'nome',''))) BETWEEN 1 AND 160 AND length(btrim(coalesce(contact->>'email',''))) BETWEEN 1 AND 160
            AND length(btrim(coalesce(contact->>'telefone',''))) BETWEEN 1 AND 40
            ORDER BY lower(contact->>'email'),role) c),'[]'::jsonb)),
        p_id,l.curriculum_preset,l.niveis_ensino,l.contacto_secretaria,l.contacto_financeiro,l.contacto_pedagogico)
      RETURNING id INTO rid;
    END IF;
    UPDATE public.crm_leads SET onboarding_request_id=rid,converted_at=now() WHERE id=p_id;
    INSERT INTO public.audit_logs(user_id,acao,entity,entity_id,details) VALUES(auth.uid(),'CRM_LEAD_CONVERTED_TO_ONBOARDING','crm_leads',p_id::text,jsonb_build_object('onboarding_request_id',rid));
    RETURN jsonb_build_object('id',rid);
  ELSE RAISE EXCEPTION 'invalid action' USING ERRCODE='22023'; END IF;
  RETURN jsonb_build_object('ok',true);
END; $$;
 OR (p_data->>'taxa_ativacao_original')::integer NOT BETWEEN 1 AND 100000000 OR (p_data->>'taxa_ativacao')::integer IS DISTINCT FROM 0 OR (l.taxa_ativacao_original IS NULL AND EXISTS(SELECT 1 FROM public.crm_payment_confirmations WHERE crm_lead_id=p_id AND kind='activacao' AND voided_at IS NULL))) THEN
      RAISE EXCEPTION 'invalid activation waiver or activation already received' USING ERRCODE='22023'; END IF;
    IF coalesce(p_data->>'plano_estimado','') NOT IN ('essencial','profissional','premium')
      OR coalesce(v_status,'') NOT IN ('rascunho','proposta_enviada','aceite_comercial','aguardando_contrato_klasse')
      OR coalesce(p_data->>'segmento','') NOT IN ('publica','privada','comparticipada')
      OR coalesce(length(btrim(p_data->>'nome_escola')),0) NOT BETWEEN 1 AND 255
      OR coalesce((p_data->>'alunos_estimados')::integer,-1) NOT BETWEEN 0 AND 1000000
      OR coalesce((p_data->>'trial_days')::integer,-1) NOT BETWEEN 0 AND 30
      OR coalesce((p_data->>'taxa_ativacao')::integer,-1) NOT BETWEEN 0 AND 100000000
      OR coalesce((p_data->>'mensalidade_kz')::integer,-1) NOT BETWEEN 0 AND 100000000
      OR (v_status<>'rascunho' AND ((p_data->>'mensalidade_kz')::integer<=0 OR (p_data->>'alunos_estimados')::integer<=0))
      OR coalesce(p_data->>'etapa','') NOT IN ('prospeccao','contacto','apresentacao','negociacao','ganho','perdido')
      OR (p_data->>'etapa'='ganho' AND v_status NOT IN ('aceite_comercial','aguardando_contrato_klasse'))
      OR (p_data->>'etapa'='perdido' AND length(btrim(coalesce(p_data->>'motivo_perda','')))=0)
      OR jsonb_typeof(p_data->'niveis_ensino') IS DISTINCT FROM 'array'
    THEN RAISE EXCEPTION 'invalid commercial data' USING ERRCODE='22023'; END IF;
    UPDATE public.crm_leads SET
      nome_escola=btrim(p_data->>'nome_escola'), nome_contacto=nullif(btrim(p_data->>'nome_contacto'),''),
      telefone=nullif(btrim(p_data->>'telefone'),''), email=nullif(btrim(p_data->>'email'),''),
      segmento=p_data->>'segmento', alunos_estimados=(p_data->>'alunos_estimados')::integer,
      plano_estimado=p_data->>'plano_estimado', trial_days=(p_data->>'trial_days')::integer,
      taxa_ativacao=(p_data->>'taxa_ativacao')::integer, mensalidade_kz=(p_data->>'mensalidade_kz')::integer,
      commercial_status=v_status, commercial_status_updated_at=CASE WHEN l.commercial_status<>v_status THEN now() ELSE l.commercial_status_updated_at END,
      aceite_comercial_at=CASE WHEN v_status IN ('aceite_comercial','aguardando_contrato_klasse') THEN coalesce(l.aceite_comercial_at,now()) ELSE NULL END,
      etapa=p_data->>'etapa', motivo_perda=CASE WHEN p_data->>'etapa'='perdido' THEN btrim(p_data->>'motivo_perda') ELSE NULL END,
      curriculum_preset=nullif(p_data->>'curriculum_preset',''), niveis_ensino=ARRAY(SELECT jsonb_array_elements_text(p_data->'niveis_ensino')),
      contacto_secretaria=nullif(p_data->'contacto_secretaria','null'::jsonb),
      contacto_financeiro=nullif(p_data->'contacto_financeiro','null'::jsonb),
      contacto_pedagogico=nullif(p_data->'contacto_pedagogico','null'::jsonb)
    WHERE id=p_id;
    INSERT INTO public.audit_logs(user_id,acao,entity,entity_id,details) VALUES(auth.uid(),'CRM_LEAD_COMMERCIAL_UPDATED','crm_leads',p_id::text,
      jsonb_build_object('before',jsonb_build_object('plano_estimado',l.plano_estimado,'mensalidade_kz',l.mensalidade_kz,'taxa_ativacao',l.taxa_ativacao,'trial_days',l.trial_days,'commercial_status',l.commercial_status),
      'after',jsonb_build_object('plano_estimado',p_data->>'plano_estimado','mensalidade_kz',p_data->'mensalidade_kz','taxa_ativacao',p_data->'taxa_ativacao','trial_days',p_data->'trial_days','commercial_status',v_status)));
  ELSIF p_action='attach' THEN
    IF coalesce(p_data->>'path','') NOT LIKE 'crm-leads/internal/'||p_id::text||'/%' OR coalesce(length(p_data->>'name'),0) NOT BETWEEN 1 AND 240
      OR NOT EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='onboarding' AND name=p_data->>'path')
    THEN RAISE EXCEPTION 'invalid proposal' USING ERRCODE='22023'; END IF;
    UPDATE public.crm_leads SET proposal_file_path=p_data->>'path',proposal_file_name=p_data->>'name' WHERE id=p_id;
    INSERT INTO public.audit_logs(user_id,acao,entity,entity_id,details) VALUES(auth.uid(),'CRM_LEAD_PROPOSAL_UPLOADED','crm_leads',p_id::text,jsonb_build_object('file_name',p_data->>'name'));
  ELSIF p_action='convert' THEN
    IF l.etapa<>'ganho' OR l.commercial_status NOT IN ('aceite_comercial','aguardando_contrato_klasse')
      OR coalesce(l.plano_estimado,'') NOT IN ('essencial','profissional','premium')
      OR coalesce(l.alunos_estimados,0)<=0 OR coalesce(l.mensalidade_kz,0)<=0
      OR l.trial_days IS NULL OR l.trial_days NOT BETWEEN 0 AND 30 OR l.taxa_ativacao IS NULL OR l.taxa_ativacao<0
    THEN RAISE EXCEPTION 'commercial conditions incomplete' USING ERRCODE='22023'; END IF;
    -- An orphaned inverse link requires manual reconciliation.
    SELECT id INTO rid FROM public.onboarding_requests WHERE crm_lead_id=p_id FOR UPDATE;
    IF rid IS NOT NULL THEN RAISE EXCEPTION 'inconsistent onboarding link' USING ERRCODE='40001'; END IF;
    IF rid IS NULL THEN
      INSERT INTO public.onboarding_requests(status,source,ano_letivo,escola_provincia,escola_nome,escola_tel,escola_email,director_nome,director_tel,financeiro,utilizadores,crm_lead_id,curriculum_preset,niveis_ensino,contacto_secretaria,contacto_financeiro,contacto_pedagogico)
      VALUES('pendente','super_admin_manual',NULL,NULL,l.nome_escola,l.telefone,l.email,l.nome_contacto,l.telefone,
        jsonb_build_object('total_alunos',l.alunos_estimados::text,'plano_interesse',l.plano_estimado,'origem_campanha','crm_interno','crm_lead_id',p_id,'trial_days',l.trial_days,'taxa_ativacao',l.taxa_ativacao,'mensalidade_kz',l.mensalidade_kz,'commercial_status',l.commercial_status,'proposal_file_name',l.proposal_file_name,'influencer_codigo',l.afiliado_codigo),
        jsonb_build_object('principal',jsonb_build_object('nome',l.nome_contacto,'tel',l.telefone),'secretaria',l.contacto_secretaria,'financeiro',l.contacto_financeiro,'pedagogico',l.contacto_pedagogico,
          'contactos_primeiro_acesso',coalesce((SELECT jsonb_agg(jsonb_build_object('nome',c.contact->>'nome','email',lower(c.contact->>'email'),'telefone',c.contact->>'telefone','funcao',c.role))
            FROM (SELECT DISTINCT ON (lower(contact->>'email')) role,contact FROM (VALUES ('secretaria',l.contacto_secretaria),('financeiro',l.contacto_financeiro),('pedagogico',l.contacto_pedagogico)) v(role,contact)
            WHERE length(btrim(coalesce(contact->>'nome',''))) BETWEEN 1 AND 160 AND length(btrim(coalesce(contact->>'email',''))) BETWEEN 1 AND 160
            AND length(btrim(coalesce(contact->>'telefone',''))) BETWEEN 1 AND 40
            ORDER BY lower(contact->>'email'),role) c),'[]'::jsonb)),
        p_id,l.curriculum_preset,l.niveis_ensino,l.contacto_secretaria,l.contacto_financeiro,l.contacto_pedagogico)
      RETURNING id INTO rid;
    END IF;
    UPDATE public.crm_leads SET onboarding_request_id=rid,converted_at=now() WHERE id=p_id;
    INSERT INTO public.audit_logs(user_id,acao,entity,entity_id,details) VALUES(auth.uid(),'CRM_LEAD_CONVERTED_TO_ONBOARDING','crm_leads',p_id::text,jsonb_build_object('onboarding_request_id',rid));
    RETURN jsonb_build_object('id',rid);
  ELSE RAISE EXCEPTION 'invalid action' USING ERRCODE='22023'; END IF;
  RETURN jsonb_build_object('ok',true);
END; $$;

COMMIT;
