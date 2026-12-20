BEGIN;
-- Keep commercial decisions in the administrator's live authorization boundary.
CREATE FUNCTION klasse_private.crm_commercial_command(p_id uuid, p_expected timestamptz, p_action text, p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE l public.crm_leads%ROWTYPE; rid uuid; v_status text; v_note text;
BEGIN
  IF NOT klasse_private.crm_admin() THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
  SELECT * INTO l FROM public.crm_leads WHERE id=p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'lead not found' USING ERRCODE='P0002'; END IF;
  IF p_action='convert' AND l.onboarding_request_id IS NOT NULL THEN
    IF NOT EXISTS(SELECT 1 FROM public.onboarding_requests WHERE id=l.onboarding_request_id AND crm_lead_id=p_id) THEN RAISE EXCEPTION 'inconsistent onboarding link' USING ERRCODE='40001'; END IF;
    RETURN jsonb_build_object('id',l.onboarding_request_id,'already_converted',true);
  END IF;
  IF l.updated_at IS DISTINCT FROM p_expected THEN RAISE EXCEPTION 'lead changed' USING ERRCODE='40001'; END IF;
  IF p_action='note' THEN
    v_note:=btrim(coalesce(p_data->>'notes',''));
    IF length(v_note) NOT BETWEEN 1 AND 4000 THEN RAISE EXCEPTION 'invalid note' USING ERRCODE='22023'; END IF;
    INSERT INTO public.audit_logs(user_id,acao,entity,entity_id,details)
    VALUES(auth.uid(),'CRM_INTERNAL_INTERACTION','crm_leads',p_id::text,jsonb_build_object('notes',v_note));
    RETURN jsonb_build_object('ok',true);
  END IF;
  IF l.onboarding_request_id IS NOT NULL THEN RAISE EXCEPTION 'lead converted' USING ERRCODE='40001'; END IF;
  IF p_action='save' THEN
    v_status:=p_data->>'commercial_status';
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
REVOKE ALL ON FUNCTION klasse_private.crm_commercial_command(uuid,timestamptz,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION klasse_private.crm_commercial_command(uuid,timestamptz,text,jsonb) TO authenticated;
CREATE FUNCTION public.crm_commercial_command(p_id uuid,p_expected timestamptz,p_action text,p_data jsonb)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT klasse_private.crm_commercial_command(p_id,p_expected,p_action,p_data); $$;
REVOKE ALL ON FUNCTION public.crm_commercial_command(uuid,timestamptz,text,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.crm_commercial_command(uuid,timestamptz,text,jsonb) TO authenticated;

CREATE FUNCTION klasse_private.crm_commercial_history(p_id uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
  IF NOT klasse_private.crm_admin() THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.crm_leads WHERE id=p_id) THEN RAISE EXCEPTION 'lead not found' USING ERRCODE='P0002'; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC NULLS LAST,q.id DESC),'[]'::jsonb) INTO result FROM (
    SELECT a.id,a.created_at,a.acao,coalesce(p.nome,a.details->>'member_name','Sistema') AS actor,
      a.details->>'notes' AS notes,a.details->>'file_name' AS file_name,
      coalesce(a.details->>'nova_etapa',a.details->>'stage') AS stage,a.details->'after'->>'commercial_status' AS commercial_status
    FROM public.audit_logs a LEFT JOIN public.profiles p ON p.user_id=a.user_id
    WHERE a.entity='crm_leads' AND a.entity_id=p_id::text AND a.acao LIKE 'CRM_%'
    ORDER BY a.created_at DESC NULLS LAST,a.id DESC LIMIT 100
  ) q;
  RETURN result;
END; $$;
REVOKE ALL ON FUNCTION klasse_private.crm_commercial_history(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION klasse_private.crm_commercial_history(uuid) TO authenticated;
CREATE FUNCTION public.crm_commercial_history(p_id uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT klasse_private.crm_commercial_history(p_id); $$;
REVOKE ALL ON FUNCTION public.crm_commercial_history(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.crm_commercial_history(uuid) TO authenticated;

-- Only the controlled conversion may attach a CRM identity to a public intake.
CREATE POLICY crm_onboarding_link_anon_scope ON public.onboarding_requests AS RESTRICTIVE FOR INSERT TO anon WITH CHECK (crm_lead_id IS NULL);
CREATE POLICY crm_onboarding_link_user_scope ON public.onboarding_requests AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (crm_lead_id IS NULL OR (SELECT klasse_private.crm_admin()));
-- Prevent callers of the generic audit INSERT endpoint from impersonating CRM history.
CREATE POLICY crm_audit_insert_scope ON public.audit_logs AS RESTRICTIVE FOR INSERT TO anon,authenticated
WITH CHECK (coalesce(entity,'') <> 'crm_leads');
CREATE POLICY crm_internal_proposal_insert ON storage.objects FOR INSERT TO authenticated WITH CHECK (
  bucket_id='onboarding' AND (SELECT klasse_private.crm_admin()) AND name ~ '^crm-leads/internal/[0-9a-f-]{36}/[0-9a-f-]{36}[.](pdf|png|jpg|webp)$'
);
COMMIT;
