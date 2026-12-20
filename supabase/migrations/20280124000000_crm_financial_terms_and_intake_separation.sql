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
    IF p_data ? 'taxa_ativacao_original' AND jsonb_typeof(p_data->'taxa_ativacao_original') IS DISTINCT FROM 'null' THEN
      IF jsonb_typeof(p_data->'taxa_ativacao_original') IS DISTINCT FROM 'number'
         OR coalesce(p_data->>'taxa_ativacao_original','') !~ '^[0-9]{1,9}$'
      THEN RAISE EXCEPTION 'invalid activation waiver' USING ERRCODE='22023'; END IF;
      IF (p_data->>'taxa_ativacao_original')::integer NOT BETWEEN 1 AND 100000000
        OR (p_data->>'taxa_ativacao')::integer IS DISTINCT FROM 0
        OR (l.taxa_ativacao_original IS NULL AND EXISTS(SELECT 1 FROM public.crm_payment_confirmations WHERE crm_lead_id=p_id AND kind='activacao' AND voided_at IS NULL))
      THEN RAISE EXCEPTION 'invalid activation waiver or activation already received' USING ERRCODE='22023'; END IF;
    END IF;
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

DROP FUNCTION public.crm_school_intake_token(text,text,integer,jsonb);
CREATE FUNCTION public.crm_school_intake_token(p_token text,p_section text DEFAULT NULL,p_revision integer DEFAULT NULL,p_data jsonb DEFAULT NULL,p_verified boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.onboarding_requests%ROWTYPE; v public.crm_school_intake%ROWTYPE; t text:=upper(btrim(coalesce(p_token,''))); lim jsonb; l public.crm_leads%ROWTYPE; defaults jsonb; initial_contacts jsonb;
BEGIN
 IF t !~ '^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$' THEN RAISE EXCEPTION 'invalid request' USING ERRCODE='P0002'; END IF;
 lim:=public.check_public_rate_limit('crm_school_intake',md5(t),60,300,600);
 IF coalesce((lim->>'allowed')::boolean,false) IS NOT TRUE THEN RAISE EXCEPTION 'rate_limit_exceeded' USING ERRCODE='P0001'; END IF;
 SELECT * INTO r FROM public.onboarding_requests WHERE tracking_token=t AND status IN ('pendente','em_configuracao') FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'request unavailable' USING ERRCODE='P0002'; END IF;
 -- A linked request must resolve to the same active CRM lead on reads and writes.
 IF r.crm_lead_id IS NOT NULL THEN
   IF p_verified IS DISTINCT FROM true THEN RAISE EXCEPTION 'secure intake link required' USING ERRCODE='42501'; END IF;
   SELECT * INTO l FROM public.crm_leads WHERE id=r.crm_lead_id AND onboarding_request_id=r.id AND archived_at IS NULL;
   IF NOT FOUND THEN RAISE EXCEPTION 'request unavailable' USING ERRCODE='P0002'; END IF;
 END IF;
 IF p_section IS NULL THEN
   -- Defaults are never a submitted revision. No internal notes, payment references,
   -- credentials or unpublished terms leave the CRM.
   SELECT coalesce(jsonb_agg(jsonb_build_object('nome',coalesce(c.value->>'nome',''),'email',coalesce(lower(c.value->>'email'),''),'telefone',coalesce(c.value->>'telefone',''),'funcao',c.role) ORDER BY c.role),'[]'::jsonb)
     INTO initial_contacts
     FROM (VALUES ('secretaria',coalesce(CASE WHEN r.crm_intake_only THEN l.contacto_secretaria END,r.contacto_secretaria)),
                  ('financeiro',coalesce(CASE WHEN r.crm_intake_only THEN l.contacto_financeiro END,r.contacto_financeiro)),
                  ('pedagogico',coalesce(CASE WHEN r.crm_intake_only THEN l.contacto_pedagogico END,r.contacto_pedagogico))) c(role,value)
     WHERE jsonb_typeof(c.value)='object' AND (coalesce(c.value->>'nome','')<>'' OR coalesce(c.value->>'email','')<>'' OR coalesce(c.value->>'telefone','')<>'');
   defaults:=jsonb_build_object('instituicao',jsonb_build_object(
     'escola_nome',coalesce(CASE WHEN r.crm_intake_only THEN l.nome_escola END,r.escola_nome),
     'escola_nif',r.escola_nif,'escola_provincia',r.escola_provincia,'escola_municipio',r.escola_municipio,'escola_morada',r.escola_morada,
     'escola_email',coalesce(CASE WHEN r.crm_intake_only THEN l.email END,r.escola_email),
     'escola_tel',coalesce(CASE WHEN r.crm_intake_only THEN l.telefone END,r.escola_tel),
     'director_nome',r.director_nome,'director_tel',r.director_tel),
     'contactos',CASE WHEN jsonb_typeof(r.utilizadores::jsonb->'contactos_primeiro_acesso')='array' AND jsonb_array_length(r.utilizadores::jsonb->'contactos_primeiro_acesso')>0 THEN r.utilizadores::jsonb->'contactos_primeiro_acesso' ELSE initial_contacts END,
     'estrutura',jsonb_build_object('ano_letivo',r.ano_letivo,'cursos_curriculares',coalesce(r.cursos_curriculares,'[]'::jsonb)));
   RETURN jsonb_build_object('school_name',r.escola_nome,'defaults',CASE WHEN p_verified THEN defaults ELSE '{}'::jsonb END,'entries',coalesce((SELECT jsonb_agg(jsonb_build_object('section',i.section,'revision',i.revision,'status',i.status,'data',i.data,'reason',i.reason,'updated_at',i.updated_at) ORDER BY i.section) FROM public.crm_school_intake i WHERE i.onboarding_id=r.id),'[]'::jsonb));
 END IF;
 IF p_section NOT IN ('instituicao','contactos','estrutura') OR p_revision IS NULL OR p_revision<0 OR p_data IS NULL OR octet_length(p_data::text)>262144
 OR (p_section='contactos' AND jsonb_typeof(p_data)<>'array') OR (p_section<>'contactos' AND jsonb_typeof(p_data)<>'object')
 THEN RAISE EXCEPTION 'invalid submission' USING ERRCODE='22023'; END IF;
 SELECT * INTO v FROM public.crm_school_intake WHERE onboarding_id=r.id AND section=p_section;
 IF coalesce(v.revision,0)<>p_revision THEN RAISE EXCEPTION 'submission changed' USING ERRCODE='40001'; END IF;
 IF v.revision IS NOT NULL AND v.data=p_data AND v.status<>'corrigir' THEN RETURN jsonb_build_object('revision',v.revision,'status',v.status); END IF;
 INSERT INTO public.crm_school_intake(onboarding_id,section,revision,status,data)
 VALUES(r.id,p_section,p_revision+1,'pendente',p_data)
 ON CONFLICT(onboarding_id,section) DO UPDATE SET revision=excluded.revision,status='pendente',data=excluded.data,reason=NULL,reviewed_by=NULL,updated_at=clock_timestamp();
 RETURN jsonb_build_object('revision',p_revision+1,'status','pendente');
END; $$;

REVOKE ALL ON FUNCTION public.crm_school_intake_token(text,text,integer,jsonb,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_school_intake_token(text,text,integer,jsonb,boolean) TO service_role;

CREATE OR REPLACE FUNCTION klasse_private.crm_review_school_intake(p_id uuid,p_section text,p_revision integer,p_decision text,p_reason text,p_expected timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.onboarding_requests%ROWTYPE; v public.crm_school_intake%ROWTYPE; d jsonb; linked_id uuid; l public.crm_leads%ROWTYPE; role_contact jsonb; role_name text;
BEGIN
 IF NOT klasse_private.crm_admin() THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 -- Lock the lead first, as the commercial command does, then the request.
 SELECT crm_lead_id INTO linked_id FROM public.onboarding_requests WHERE id=p_id;
 IF linked_id IS NOT NULL THEN
   SELECT * INTO l FROM public.crm_leads WHERE id=linked_id AND onboarding_request_id=p_id AND archived_at IS NULL FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'CRM link unavailable' USING ERRCODE='40001'; END IF;
 END IF;
 SELECT * INTO r FROM public.onboarding_requests WHERE id=p_id AND status IN ('pendente','em_configuracao') FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'request unavailable' USING ERRCODE='P0002'; END IF;
 IF r.crm_lead_id IS DISTINCT FROM linked_id THEN RAISE EXCEPTION 'CRM link changed' USING ERRCODE='40001'; END IF;
 IF r.updated_at IS DISTINCT FROM p_expected THEN RAISE EXCEPTION 'request changed' USING ERRCODE='40001'; END IF;
 SELECT * INTO v FROM public.crm_school_intake WHERE onboarding_id=p_id AND section=p_section FOR UPDATE;
 IF NOT FOUND OR v.revision IS DISTINCT FROM p_revision OR v.status<>'pendente' THEN RAISE EXCEPTION 'submission changed' USING ERRCODE='40001'; END IF;
 IF p_decision NOT IN ('aprovado','corrigir') OR p_decision IS NULL OR length(coalesce(p_reason,''))>500 OR (p_decision='corrigir' AND length(btrim(coalesce(p_reason,'')))<2) THEN RAISE EXCEPTION 'invalid decision' USING ERRCODE='22023'; END IF;
 d:=v.data;
 IF p_decision='aprovado' THEN
   IF p_section='instituicao' THEN
     UPDATE public.onboarding_requests SET escola_nome=d->>'escola_nome',escola_nif=d->>'escola_nif',
       escola_provincia=d->>'escola_provincia',escola_municipio=d->>'escola_municipio',escola_morada=d->>'escola_morada',
       escola_email=d->>'escola_email',escola_tel=d->>'escola_tel',director_nome=d->>'director_nome',director_tel=d->>'director_tel',updated_at=clock_timestamp() WHERE id=p_id;
     IF linked_id IS NOT NULL THEN
       -- The CRM's generic contact name and telephone refer to the director.
       -- Do not silently truncate or replace the director's number with an institutional number.
       IF length(d->>'director_tel')>50 THEN RAISE EXCEPTION 'director telephone exceeds CRM field' USING ERRCODE='22023'; END IF;
       UPDATE public.crm_leads SET nome_escola=d->>'escola_nome',nome_contacto=d->>'director_nome',telefone=d->>'director_tel',email=d->>'escola_email' WHERE id=linked_id;
     END IF;
   ELSIF p_section='contactos' THEN
     UPDATE public.onboarding_requests SET utilizadores=coalesce(utilizadores,'{}'::jsonb)||jsonb_build_object('contactos_primeiro_acesso',d),updated_at=clock_timestamp() WHERE id=p_id;
     IF linked_id IS NOT NULL THEN
       -- The full contact list stays canonical in onboarding. CRM's legacy slots are
       -- updated only when a role has exactly one contact; never choose arbitrarily.
       FOREACH role_name IN ARRAY ARRAY['secretaria','financeiro','pedagogico'] LOOP
         SELECT CASE WHEN count(*)=1 THEN (jsonb_agg(jsonb_build_object('nome',x->>'nome','email',x->>'email','telefone',x->>'telefone')))->0 END
           INTO role_contact FROM jsonb_array_elements(d) x WHERE x->>'funcao'=role_name;
         IF role_contact IS NOT NULL THEN
           IF role_name='secretaria' THEN UPDATE public.crm_leads SET contacto_secretaria=role_contact WHERE id=linked_id; UPDATE public.onboarding_requests SET contacto_secretaria=role_contact WHERE id=p_id;
           ELSIF role_name='financeiro' THEN UPDATE public.crm_leads SET contacto_financeiro=role_contact WHERE id=linked_id; UPDATE public.onboarding_requests SET contacto_financeiro=role_contact WHERE id=p_id;
           ELSE UPDATE public.crm_leads SET contacto_pedagogico=role_contact WHERE id=linked_id; UPDATE public.onboarding_requests SET contacto_pedagogico=role_contact WHERE id=p_id;
           END IF;
         END IF;
       END LOOP;
     END IF;
   ELSIF p_section='estrutura' THEN
     UPDATE public.onboarding_requests SET ano_letivo=d->>'ano_letivo',cursos_curriculares=d->'cursos_curriculares',curso_personalizado=NULL,updated_at=clock_timestamp() WHERE id=p_id;
   END IF;
 END IF;
 UPDATE public.crm_school_intake SET status=p_decision,reason=CASE WHEN p_decision='corrigir' THEN btrim(p_reason) END,reviewed_by=auth.uid(),updated_at=clock_timestamp() WHERE onboarding_id=p_id AND section=p_section;
 INSERT INTO public.audit_logs(user_id,acao,entity,entity_id,details) VALUES(auth.uid(),'CRM_SCHOOL_INTAKE_REVIEW','onboarding_requests',p_id::text,jsonb_build_object('section',p_section,'revision',p_revision,'decision',p_decision));
 RETURN jsonb_build_object('ok',true);
END; $$;



-- Effective production function bodies, with narrowly scoped guards.
CREATE OR REPLACE FUNCTION public.provisionar_escola_from_onboarding(p_request_id uuid, p_escola_id uuid, p_actor_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions'
AS $function$
DECLARE
  v_req public.onboarding_requests%ROWTYPE;
  v_ano_letivo_id uuid;
  v_classe record;
  v_classe_id uuid;
  v_turno text;
  v_classe_slug text;
  v_turma_count int;
  v_turma_index int;
  v_turma_letra text;
  v_inserted_classes int := 0;
  v_inserted_turmas int := 0;
  v_total_steps int := 0;
  v_pending_steps int := 0;
  v_escola_exists boolean := false;
  v_result jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.check_super_admin_role(),false) THEN
    RAISE EXCEPTION 'ONBOARDING_FORBIDDEN' USING ERRCODE='42501';
  END IF;
  IF p_actor_id IS NOT NULL AND p_actor_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'ONBOARDING_ACTOR_MISMATCH' USING ERRCODE='42501';
  END IF;
  p_actor_id := auth.uid();
  SELECT *
    INTO v_req
  FROM public.onboarding_requests
  WHERE id = p_request_id FOR UPDATE;

  IF v_req.id IS NULL THEN
    RAISE EXCEPTION 'Pedido de onboarding não encontrado.';
  END IF;

  IF v_req.crm_intake_only THEN RAISE EXCEPTION 'ONBOARDING_COMMERCIAL_ACTIVATION_REQUIRED' USING ERRCODE='23514'; END IF;

  SELECT EXISTS(
    SELECT 1
    FROM public.escolas
    WHERE id = p_escola_id
  ) INTO v_escola_exists;

  IF NOT v_escola_exists THEN
    RAISE EXCEPTION 'Escola destino não encontrada.';
  END IF;

  SELECT count(*),
         count(*) FILTER (WHERE status <> 'concluido')
    INTO v_total_steps, v_pending_steps
  FROM public.onboarding_steps
  WHERE onboarding_id = p_request_id;

  IF v_total_steps = 0 THEN
    RAISE EXCEPTION 'Pedido de onboarding sem etapas configuradas.';
  END IF;

  IF v_pending_steps > 0 THEN
    RAISE EXCEPTION 'Provisionamento bloqueado: ainda existem etapas pendentes.';
  END IF;

  IF v_req.escola_id IS NOT NULL AND v_req.escola_id <> p_escola_id THEN
    RAISE EXCEPTION 'Pedido já vinculado a outra escola.';
  END IF;

  IF v_req.status = 'activo' AND v_req.escola_id = p_escola_id THEN
    SELECT id INTO STRICT v_ano_letivo_id FROM public.anos_letivos WHERE escola_id=p_escola_id AND ano=v_req.ano_letivo::int;
    RETURN jsonb_build_object(
      'ok', true,
      'already_provisioned', true,
      'classes_criadas', 0,
      'turmas_criadas', 0,
      'ano_letivo_id', v_ano_letivo_id
    );
  END IF;

  INSERT INTO public.anos_letivos (escola_id, ano, nome, data_inicio, data_fim, ativo)
  VALUES (
    p_escola_id,
    v_req.ano_letivo::int,
    'Ano Letivo ' || v_req.ano_letivo,
    (v_req.ano_letivo || '-02-01')::date,
    (v_req.ano_letivo || '-12-15')::date,
    true
  )
  ON CONFLICT (escola_id, ano) DO UPDATE SET ativo = true
  RETURNING id INTO v_ano_letivo_id;

  FOR v_classe IN
    SELECT *
    FROM jsonb_to_recordset(v_req.classes) AS x(id text, nome text, nivel text, activa boolean, propina numeric)
  LOOP
    IF v_classe.activa THEN
      INSERT INTO public.classes (escola_id, nome, nivel, activa)
      VALUES (p_escola_id, v_classe.nome, v_classe.nivel, true)
      ON CONFLICT (escola_id, nome) DO UPDATE SET activa = true
      RETURNING id INTO v_classe_id;

      v_inserted_classes := v_inserted_classes + 1;

      INSERT INTO public.financeiro_tabelas (escola_id, ano_letivo, classe_id, valor_mensalidade, dia_vencimento)
      VALUES (
        p_escola_id,
        v_req.ano_letivo::int,
        v_classe_id,
        v_classe.propina,
        coalesce(nullif(v_req.financeiro->>'dia_vencimento', '')::int, 10)
      )
      ON CONFLICT DO NOTHING;
    END IF;
  END LOOP;

  FOR v_turno IN
    SELECT jsonb_object_keys(v_req.turmas)
  LOOP
    FOR v_classe_slug, v_turma_count IN
      SELECT *
      FROM jsonb_each_text(v_req.turmas->v_turno)
    LOOP
      SELECT id
        INTO v_classe_id
      FROM public.classes
      WHERE escola_id = p_escola_id
        AND (
          (v_classe_slug = 'ini' AND nome = 'Iniciação')
          OR nome = v_classe_slug || 'ª Classe'
        )
      LIMIT 1;

      IF v_classe_id IS NOT NULL THEN
        FOR v_turma_index IN 1..v_turma_count::int LOOP
          v_turma_letra := CHR(64 + v_turma_index);

          INSERT INTO public.turmas (
            escola_id, nome, curso_id, classe_id, ano_letivo, turno, status_fecho
          ) VALUES (
            p_escola_id,
            v_classe_slug || 'ª ' || v_turno || '-' || v_turma_letra,
            null,
            v_classe_id,
            v_req.ano_letivo::int,
            v_turno,
            'ABERTO'
          ) ON CONFLICT DO NOTHING;

          v_inserted_turmas := v_inserted_turmas + 1;
        END LOOP;
      END IF;
    END LOOP;
  END LOOP;

  UPDATE public.onboarding_requests
  SET status = 'activo',
      escola_id = p_escola_id,
      updated_at = now()
  WHERE id = p_request_id;

  v_result := jsonb_build_object(
    'ok', true,
    'already_provisioned', false,
    'classes_criadas', v_inserted_classes,
    'turmas_criadas', v_inserted_turmas,
    'ano_letivo_id', v_ano_letivo_id
  );

  -- Create Subscription & Activation Commission if associated with a partner
  DECLARE
    v_afiliado_codigo text;
    v_afiliado_id uuid;
    v_membro_id uuid;
    v_taxa_ativacao integer;
    v_trial_days integer;
    v_plano_interesse text;
    v_plan_tier public.app_plan_tier;
    v_valor_mensal integer;
    v_data_renovacao timestamptz;
  BEGIN
    v_afiliado_codigo := upper(trim(coalesce(v_req.financeiro->>'influencer_codigo', '')));
    v_plano_interesse := coalesce(v_req.financeiro->>'plano_interesse', 'essencial');
    v_plan_tier := v_plano_interesse::public.app_plan_tier;

    SELECT coalesce(price_mensal_kz, 80000) INTO v_valor_mensal
    FROM public.app_plan_limits
    WHERE plan = v_plan_tier
    LIMIT 1;

    IF v_valor_mensal IS NULL THEN
      IF v_plano_interesse = 'profissional' THEN
        v_valor_mensal := 140000;
      ELSIF v_plano_interesse = 'premium' THEN
        v_valor_mensal := 250000;
      ELSE
        v_valor_mensal := 80000;
      END IF;
    END IF;

    v_trial_days := coalesce(nullif(v_req.financeiro->>'trial_days', '')::integer, 15);
    IF v_trial_days < 0 OR v_trial_days > 30 THEN
      v_trial_days := 15;
    END IF;

    v_data_renovacao := now() + (v_trial_days || ' days')::interval;

    -- Insert active/pending subscription with custom trial duration
    IF NOT EXISTS (SELECT 1 FROM public.assinaturas WHERE escola_id = p_escola_id) THEN
      INSERT INTO public.assinaturas (
        escola_id,
        plano,
        ciclo,
        status,
        metodo_pagamento,
        valor_kz,
        data_inicio,
        data_renovacao,
        notas_internas
      )
      VALUES (
        p_escola_id,
        v_plan_tier,
        'mensal',
        'pendente',
        'transferencia',
        v_valor_mensal,
        now(),
        v_data_renovacao,
        'Criada automaticamente via onboarding. Trial de ' || v_trial_days || ' dias.'
      );
    END IF;

    -- Insert 100% activation commission
    IF v_afiliado_codigo <> '' THEN
      SELECT id INTO v_afiliado_id
      FROM public.afiliados
      WHERE codigo = v_afiliado_codigo AND ativo = true
      LIMIT 1;

      IF v_afiliado_id IS NOT NULL THEN
        v_membro_id := nullif(v_req.financeiro->>'converted_by_membro_id', '')::uuid;
        v_taxa_ativacao := coalesce(nullif(v_req.financeiro->>'taxa_ativacao', '')::integer, 50000);

        IF v_taxa_ativacao > 0 THEN
        INSERT INTO public.partner_commissions (
          afiliado_id,
          afiliado_codigo,
          membro_id,
          escola_id,
          onboarding_request_id,
          crm_lead_id,
          tipo,
          base_valor_kz,
          percentual,
          valor_kz,
          status,
          due_at,
          metadata
        )
        VALUES (
          v_afiliado_id,
          v_afiliado_codigo,
          v_membro_id,
          p_escola_id,
          v_req.id,
          v_req.crm_lead_id,
          'ativacao',
          v_taxa_ativacao,
          1.0000,
          v_taxa_ativacao,
          'pending',
          now() + interval '7 days',
          jsonb_build_object(
            'source', 'onboarding_provisioning',
            'generated_by', 'provisionar_escola_from_onboarding',
            'actor_id', p_actor_id
          )
        )
        ON CONFLICT DO NOTHING;
        END IF;
      END IF;
    END IF;
  END;

  IF p_actor_id IS NOT NULL THEN
    INSERT INTO public.audit_logs (
      escola_id,
      actor_id,
      action,
      entity,
      entity_id,
      portal,
      details
    )
    VALUES (
      p_escola_id,
      p_actor_id,
      'ONBOARDING_PROVISIONAR_ESCOLA',
      'onboarding_requests',
      p_request_id::text,
      'super-admin',
      jsonb_build_object(
        'request_id', p_request_id,
        'escola_id', p_escola_id,
        'result', v_result
      )
    );
  END IF;

  RETURN v_result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.convert_influencer_crm_lead_to_onboarding(p_session_id uuid, p_codigo text, p_lead_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_session jsonb;
  v_codigo_upper text := upper(trim(p_codigo));
  v_member_id uuid;
  v_member_name text;
  v_afiliado_id uuid;
  v_lead public.crm_leads%ROWTYPE;
  v_request_id uuid;
  v_tracking_token text;
  v_plan_label text;
BEGIN
  v_session := public.get_influencer_portal_session(p_session_id, p_codigo);
  IF coalesce((v_session->>'ok')::boolean, false) = false THEN
    RETURN jsonb_build_object('ok', false, 'error', 'session_not_found');
  END IF;

  v_member_id := (v_session->'session'->>'member_id')::uuid;
  v_member_name := coalesce(v_session->'session'->>'member_name', 'Parceiro');

  SELECT a.id
    INTO v_afiliado_id
  FROM public.afiliados a
  JOIN public.afiliado_membros m
    ON m.afiliado_id = a.id
   AND m.id = v_member_id
   AND m.ativo = true
  WHERE a.codigo = v_codigo_upper
    AND a.ativo = true
  LIMIT 1;

  IF v_afiliado_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'affiliate_not_found');
  END IF;

  SELECT *
    INTO v_lead
  FROM public.crm_leads
  WHERE id = p_lead_id
    AND afiliado_codigo = v_codigo_upper
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'lead_not_found_or_access_denied');
  END IF;

  IF v_lead.archived_at IS NOT NULL THEN RETURN jsonb_build_object('ok',false,'error','lead_not_found_or_access_denied'); END IF;
  IF v_lead.onboarding_request_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.onboarding_requests r WHERE r.id=v_lead.onboarding_request_id AND r.crm_lead_id=v_lead.id AND r.crm_intake_only) THEN
    RETURN jsonb_build_object('ok',false,'error','intake_requires_admin_activation');
  END IF;
  IF v_lead.etapa = 'perdido' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'lost_lead_cannot_convert');
  END IF;

  IF v_lead.etapa <> 'ganho' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'lead_stage_not_ready');
  END IF;

  IF coalesce(trim(v_lead.plano_estimado), '') = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'missing_plan');
  END IF;

  IF coalesce(v_lead.commercial_status, 'rascunho') NOT IN ('aceite_comercial', 'aguardando_contrato_klasse') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'commercial_status_not_ready');
  END IF;

  IF v_lead.trial_days IS NULL OR v_lead.trial_days < 0 OR v_lead.trial_days > 30 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_trial_days');
  END IF;

  IF v_lead.taxa_ativacao IS NULL OR v_lead.taxa_ativacao < 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_taxa_ativacao');
  END IF;

  IF v_lead.onboarding_request_id IS NOT NULL THEN
    SELECT r.tracking_token
      INTO v_tracking_token
    FROM public.onboarding_requests r
    WHERE r.id = v_lead.onboarding_request_id AND r.crm_lead_id=v_lead.id AND NOT r.crm_intake_only;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'error','lead_not_found_or_access_denied'); END IF;

    RETURN jsonb_build_object(
      'ok', true,
      'already_converted', true,
      'onboarding_request_id', v_lead.onboarding_request_id,
      'tracking_token', v_tracking_token
    );
  END IF;

  v_plan_label := CASE v_lead.plano_estimado
    WHEN 'profissional' THEN 'Profissional'
    WHEN 'premium' THEN 'Premium'
    ELSE 'Essencial'
  END;

  INSERT INTO public.onboarding_requests (
    status,
    escola_nome,
    escola_tel,
    escola_email,
    director_nome,
    director_tel,
    financeiro,
    utilizadores,
    notas_admin,
    crm_lead_id,
    curriculum_preset,
    niveis_ensino,
    contacto_secretaria,
    contacto_financeiro,
    contacto_pedagogico
  )
  VALUES (
    'pendente',
    v_lead.nome_escola,
    v_lead.telefone,
    v_lead.email,
    v_lead.nome_contacto,
    v_lead.telefone,
    jsonb_build_object(
      'total_alunos', nullif(v_lead.alunos_estimados, 0)::text,
      'plano_interesse', v_lead.plano_estimado,
      'plano_interesse_label', v_plan_label,
      'origem_campanha', 'crm_parceiro',
      'influencer_codigo', v_codigo_upper,
      'crm_lead_id', v_lead.id,
      'converted_by_membro_id', v_member_id,
      'converted_by_membro_nome', v_member_name,
      'trial_days', v_lead.trial_days,
      'taxa_ativacao', v_lead.taxa_ativacao,
      'taxa_ativacao_original', v_lead.taxa_ativacao_original,
      'mensalidade_kz', v_lead.mensalidade_kz,
      'commercial_status', v_lead.commercial_status,
      'proposal_file_name', v_lead.proposal_file_name,
      'curriculum_preset', v_lead.curriculum_preset
    ),
    jsonb_build_object(
      'principal', jsonb_build_object(
        'nome', coalesce(v_lead.nome_contacto, v_lead.nome_escola),
        'tel', coalesce(v_lead.telefone, ''),
        'nivel_exp', ''
      ),
      'secretaria', v_lead.contacto_secretaria,
      'financeiro', v_lead.contacto_financeiro,
      'pedagogico', v_lead.contacto_pedagogico
    ),
    'Pedido criado automaticamente a partir de lead CRM do parceiro ' || v_codigo_upper || '.',
    v_lead.id,
    v_lead.curriculum_preset,
    v_lead.niveis_ensino,
    v_lead.contacto_secretaria,
    v_lead.contacto_financeiro,
    v_lead.contacto_pedagogico
  )
  RETURNING id, tracking_token INTO v_request_id, v_tracking_token;

  UPDATE public.crm_leads
  SET
    onboarding_request_id = v_request_id,
    converted_at = now(),
    converted_by_membro_id = v_member_id
  WHERE id = v_lead.id;

  INSERT INTO public.audit_logs (
    escola_id,
    user_id,
    acao,
    entity,
    entity_id,
    details
  )
  VALUES (
    NULL,
    v_member_id,
    'CRM_LEAD_CONVERTED_TO_ONBOARDING',
    'crm_leads',
    v_lead.id::text,
    jsonb_build_object(
      'lead_nome', v_lead.nome_escola,
      'afiliado_codigo', v_codigo_upper,
      'member_name', v_member_name,
      'onboarding_request_id', v_request_id,
      'tracking_token', v_tracking_token,
      'curriculum_preset', v_lead.curriculum_preset,
      'niveis_ensino', v_lead.niveis_ensino,
      'contacto_secretaria', v_lead.contacto_secretaria,
      'contacto_financeiro', v_lead.contacto_financeiro,
      'contacto_pedagogico', v_lead.contacto_pedagogico
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'already_converted', false,
    'onboarding_request_id', v_request_id,
    'tracking_token', v_tracking_token
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.create_and_provision_escola_from_onboarding(p_request_id uuid, p_nome text, p_nif text DEFAULT NULL::text, p_endereco text DEFAULT NULL::text, p_plano text DEFAULT NULL::text, p_admin_email text DEFAULT NULL::text, p_admin_telefone text DEFAULT NULL::text, p_admin_nome text DEFAULT NULL::text, p_actor_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions'
AS $function$
DECLARE
  v_created jsonb;
  v_provision jsonb;
  v_escola_id uuid;
  v_request public.onboarding_requests%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.check_super_admin_role(),false) THEN
    RAISE EXCEPTION 'ONBOARDING_FORBIDDEN' USING ERRCODE='42501';
  END IF;
  IF p_actor_id IS NOT NULL AND p_actor_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'ONBOARDING_ACTOR_MISMATCH' USING ERRCODE='42501';
  END IF;
  p_actor_id := auth.uid();
  SELECT * INTO STRICT v_request FROM public.onboarding_requests WHERE id=p_request_id FOR UPDATE;
  IF v_request.crm_intake_only THEN RAISE EXCEPTION 'ONBOARDING_COMMERCIAL_ACTIVATION_REQUIRED' USING ERRCODE='23514'; END IF;
  IF v_request.escola_id IS NOT NULL THEN
    v_escola_id := v_request.escola_id;
    SELECT jsonb_build_object('ok',true,'escolaId',id,'escolaNome',nome,'reutilizada',true) INTO STRICT v_created
      FROM public.escolas WHERE id=v_escola_id;
    v_provision := public.provisionar_escola_from_onboarding(p_request_id,v_escola_id,p_actor_id);
    RETURN jsonb_build_object('ok',true,'escola',v_created,'escola_id',v_escola_id,'provision',v_provision);
  END IF;
  v_created := to_jsonb(
    public.create_escola_with_admin(
      p_nome,
      p_nif,
      p_endereco,
      p_admin_email,
      p_admin_telefone,
      p_admin_nome
    )
  );

  IF coalesce((v_created->>'ok')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'Falha ao criar escola.';
  END IF;

  v_escola_id := coalesce(
    nullif(v_created->>'escolaId', ''),
    nullif(v_created->>'escola_id', '')
  )::uuid;

  IF v_escola_id IS NULL THEN
    RAISE EXCEPTION 'RPC de criação não devolveu escola_id.';
  END IF;

  IF p_plano IS NOT NULL AND p_plano IN ('essencial', 'profissional', 'premium') THEN
    UPDATE public.escolas
    SET plano_atual = p_plano::public.app_plan_tier
    WHERE id = v_escola_id;
  END IF;

  v_provision := public.provisionar_escola_from_onboarding(
    p_request_id,
    v_escola_id,
    p_actor_id
  );

  RETURN jsonb_build_object(
    'ok', true,
    'escola', v_created,
    'escola_id', v_escola_id,
    'provision', v_provision
  );
END;
$function$;

CREATE OR REPLACE FUNCTION klasse_private.crm_staff_list(p_page integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_uid uuid := auth.uid(); v_area text; v_member jsonb; v_rows jsonb; v_total bigint;
BEGIN
  v_area := klasse_private.crm_staff_area();
  IF v_uid IS NULL OR v_area IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
  IF p_page IS NULL OR p_page NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'invalid page' USING ERRCODE='22023'; END IF;
  SELECT jsonb_build_object('user_id',m.user_id,'nome',m.nome,'area',m.area,'ativo',m.ativo)
    INTO v_member FROM public.crm_internal_members m WHERE m.user_id=v_uid;
  -- Only commercial and implementation need assigned school contacts for now.
  IF v_area IN ('comercial','implementacao') THEN
    SELECT count(*) INTO v_total FROM public.crm_leads l WHERE l.internal_owner_id=v_uid AND l.archived_at IS NULL;
    SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.updated_at DESC NULLS LAST,q.id), '[]'::jsonb) INTO v_rows
    FROM (SELECT l.id,l.nome_escola,l.nome_contacto,l.telefone,l.etapa,l.motivo_perda,l.proxima_acao,
       l.proxima_acao_data,l.internal_owner_id,l.onboarding_request_id,l.converted_at,l.updated_at
      FROM public.crm_leads l WHERE l.internal_owner_id=v_uid AND l.archived_at IS NULL
      ORDER BY l.updated_at DESC NULLS LAST,l.id LIMIT 50 OFFSET p_page*50) q;
  ELSE
    v_total := 0; v_rows := '[]'::jsonb;
  END IF;
  RETURN jsonb_build_object('leads',v_rows,'total',v_total,'members',jsonb_build_array(v_member),
    'access',jsonb_build_object('area',v_area,'manageTeam',false,'editLeads',v_area='comercial','userId',v_uid));
END;
$function$;

CREATE OR REPLACE FUNCTION klasse_private.crm_staff_save(p_command jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_uid uuid := auth.uid(); v_id uuid; v_stage text; v_action text; v_area text;
BEGIN
  IF v_uid IS NULL OR NOT klasse_private.crm_password_allows_access() THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
  SELECT m.area INTO v_area FROM public.crm_internal_members m JOIN public.profiles p ON p.user_id=m.user_id
    JOIN auth.users u ON u.id=m.user_id
    WHERE m.user_id=v_uid AND m.ativo AND p.deleted_at IS NULL
      AND u.email_confirmed_at IS NOT NULL AND (u.banned_until IS NULL OR u.banned_until <= now()) FOR SHARE OF m,p,u;
  IF v_area IS DISTINCT FROM 'comercial' THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
  IF jsonb_typeof(p_command) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'invalid command' USING ERRCODE='22023'; END IF;
  v_action := p_command->>'action';
  IF p_command->>'internal_owner_id' IS DISTINCT FROM v_uid::text THEN
    RAISE EXCEPTION 'forbidden owner' USING ERRCODE='42501';
  END IF;
  IF v_action='create' THEN
    IF length(btrim(coalesce(p_command->>'nome_escola',''))) NOT BETWEEN 1 AND 255
       OR length(coalesce(p_command->>'nome_contacto',''))>255 OR length(coalesce(p_command->>'telefone',''))>50 THEN
      RAISE EXCEPTION 'invalid fields' USING ERRCODE='22023';
    END IF;
    INSERT INTO public.crm_leads(nome_escola,nome_contacto,telefone,internal_owner_id)
      VALUES(btrim(p_command->>'nome_escola'),nullif(btrim(p_command->>'nome_contacto'),''),nullif(btrim(p_command->>'telefone'),''),v_uid)
      RETURNING id INTO v_id;
  ELSIF v_action='edit' THEN
    v_stage := p_command->>'etapa';
    IF v_stage IS NULL OR v_stage NOT IN ('prospeccao','contacto','apresentacao','negociacao','perdido')
       OR length(coalesce(p_command->>'motivo_perda',''))>2000 OR length(coalesce(p_command->>'proxima_acao',''))>255
       OR (v_stage='perdido' AND btrim(coalesce(p_command->>'motivo_perda',''))='') THEN
      RAISE EXCEPTION 'invalid fields' USING ERRCODE='22023';
    END IF;
    UPDATE public.crm_leads l SET etapa=v_stage, motivo_perda=CASE WHEN v_stage='perdido' THEN btrim(p_command->>'motivo_perda') ELSE NULL END,
      proxima_acao=nullif(btrim(p_command->>'proxima_acao'),''),proxima_acao_data=(p_command->>'proxima_acao_data')::timestamptz
      WHERE l.id=(p_command->>'id')::uuid AND l.internal_owner_id=v_uid AND l.archived_at IS NULL AND l.converted_at IS NULL AND (l.onboarding_request_id IS NULL OR EXISTS (SELECT 1 FROM public.onboarding_requests r WHERE r.id=l.onboarding_request_id AND r.crm_lead_id=l.id AND r.crm_intake_only AND r.status IN ('pendente','em_configuracao')))
        AND l.etapa<>'ganho' AND l.updated_at IS NOT DISTINCT FROM (p_command->>'updated_at')::timestamptz
      RETURNING l.id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'not found or changed' USING ERRCODE='40001'; END IF;
  ELSE RAISE EXCEPTION 'forbidden command' USING ERRCODE='42501';
  END IF;
  INSERT INTO public.audit_logs(user_id,acao,entity,entity_id,details)
    VALUES(v_uid,'CRM_INTERNAL_STAFF_'||upper(v_action),'crm_leads',v_id::text,jsonb_build_object('owner',v_uid,'stage',v_stage));
  RETURN v_id;
END;
$function$;

COMMIT;
