-- Incremento candidato: campos próprios de qualificação e origem no CRM.
-- Pré-requisito: landing_commercial_leads_v1.sql. Aplicar ANTES do deploy do apps/web que lê estes campos.
-- Idempotente. Não altera assinaturas nem permissões existentes.
BEGIN;
SET LOCAL lock_timeout='5s';
ALTER TABLE public.crm_leads
 ADD COLUMN IF NOT EXISTS provincia text,
 ADD COLUMN IF NOT EXISTS contacto_cargo text,
 ADD COLUMN IF NOT EXISTS alunos_faixa text,
 ADD COLUMN IF NOT EXISTS origem_canal text,
 ADD COLUMN IF NOT EXISTS origem_campanha text;
ALTER TABLE public.crm_leads DROP CONSTRAINT IF EXISTS crm_leads_origem_canal_check;
ALTER TABLE public.crm_leads ADD CONSTRAINT crm_leads_origem_canal_check CHECK (origem_canal IN ('google_ads','outra_campanha','site'));
COMMENT ON COLUMN public.crm_leads.origem_canal IS 'google_ads, outra_campanha ou site (sem campanha). NULL: registo manual ou anterior.';

-- Lê o pedido do site. Valor desconhecido fica NULL: a qualificação nunca impede gravar o lead.
CREATE OR REPLACE FUNCTION klasse_private.crm_lead_qualification(p_metadata jsonb)
RETURNS TABLE(segmento text,provincia text,cargo text,alunos_faixa text,canal text,campanha text)
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT CASE WHEN p.v->>'segmento' IN ('privada','publica','comparticipada') THEN p.v->>'segmento' END,
  left(nullif(btrim(p.v->>'provincia'),''),60),left(nullif(btrim(p.v->>'cargo'),''),60),left(nullif(btrim(p.v->>'alunos_faixa'),''),40),
  CASE WHEN coalesce(nullif(u.v->>'gclid',''),nullif(u.v->>'gbraid',''),nullif(u.v->>'wbraid',''),nullif(u.v->>'gad_campaignid','')) IS NOT NULL THEN 'google_ads'
   WHEN coalesce(nullif(u.v->>'utm_source',''),nullif(u.v->>'utm_campaign','')) IS NOT NULL THEN 'outra_campanha' ELSE 'site' END,
  left(coalesce(nullif(btrim(u.v->>'utm_campaign'),''),nullif(btrim(u.v->>'gad_campaignid'),''),nullif(btrim(u.v->>'utm_id'),'')),256)
 FROM (SELECT coalesce(p_metadata->'perfil','{}'::jsonb) v) p,(SELECT coalesce(p_metadata->'utm','{}'::jsonb) v) u
$$;
REVOKE ALL ON FUNCTION klasse_private.crm_lead_qualification(jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.klasse_landing_commercial_lead_v1(
 p_submission_id uuid,p_intent text,p_nome text,p_escola text,p_phone text,p_email text,
 p_alunos integer,p_score integer,p_answers jsonb,p_afiliado text,p_metadata jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m public.marketing_leads%ROWTYPE; v_id uuid; v_crm uuid; v_origem text; v_afiliado text; v_action text; q record;
BEGIN
 IF p_submission_id IS NULL OR coalesce(p_intent,'') NOT IN ('demonstracao','diagnostico')
 OR length(btrim(coalesce(p_nome,''))) NOT BETWEEN 2 AND 120
 OR length(btrim(coalesce(p_escola,''))) NOT BETWEEN 2 AND 160
 OR coalesce(p_phone,'') !~ '^\+?[0-9]{9,15}$'
 OR length(coalesce(p_email,'')) NOT BETWEEN 3 AND 254 OR p_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
 OR coalesce(p_alunos,0) NOT BETWEEN 0 AND 100000
 OR coalesce(p_score,-1) NOT BETWEEN 0 AND 20
 OR (p_intent='demonstracao' AND p_score<>0)
 OR (p_intent='diagnostico' AND (jsonb_typeof(p_answers) IS DISTINCT FROM 'object' OR octet_length(coalesce(p_answers,'{}'::jsonb)::text)>2000))
 OR jsonb_typeof(coalesce(p_metadata,'{}'::jsonb)) <> 'object'
 OR octet_length(coalesce(p_metadata,'{}'::jsonb)::text)>8000 THEN
  RETURN jsonb_build_object('ok',false,'error','invalid_payload');
 END IF;
 v_origem:=CASE WHEN p_intent='demonstracao' THEN 'demonstracao' ELSE 'diagnostico_gestao' END;
 v_action:=CASE WHEN p_intent='demonstracao' THEN 'Contactar para agendar demonstração' ELSE 'Contactar para conversar sobre o diagnóstico' END;
 IF p_afiliado IS NOT NULL THEN
  SELECT a.codigo INTO v_afiliado FROM public.afiliados a WHERE a.codigo=upper(trim(p_afiliado)) AND a.ativo LIMIT 1;
 END IF;
 -- Serialize retried requests; unique index is a second independent guard.
 PERFORM pg_advisory_xact_lock(hashtextextended(p_submission_id::text,0));
 SELECT * INTO m FROM public.marketing_leads WHERE submission_id=p_submission_id;
 IF FOUND THEN
  IF m.origem IS DISTINCT FROM v_origem OR m.nome IS DISTINCT FROM btrim(p_nome)
   OR m.escola IS DISTINCT FROM btrim(p_escola) OR m.whatsapp IS DISTINCT FROM p_phone
   OR m.email IS DISTINCT FROM lower(btrim(p_email)) OR m.crm_lead_id IS NULL THEN
    RETURN jsonb_build_object('ok',false,'error','submission_conflict');
  END IF;
  RETURN jsonb_build_object('ok',true,'id',m.id,'crm_lead_id',m.crm_lead_id,'created',false);
 END IF;
 SELECT * INTO q FROM klasse_private.crm_lead_qualification(p_metadata);
 -- No fabricated owner or commercial acceptance. Existing CRM pipeline owns follow-up.
 INSERT INTO public.crm_leads(afiliado_codigo,nome_escola,nome_contacto,telefone,email,alunos_estimados,etapa,proxima_acao,segmento,plano_estimado,provincia,contacto_cargo,alunos_faixa,origem_canal,origem_campanha)
 VALUES(v_afiliado,btrim(p_escola),btrim(p_nome),p_phone,lower(btrim(p_email)),coalesce(p_alunos,0),'prospeccao',v_action,q.segmento,NULL,q.provincia,q.cargo,q.alunos_faixa,q.canal,q.campanha)
 RETURNING id INTO v_crm;
 INSERT INTO public.marketing_leads(submission_id,nome,escola,whatsapp,email,score,respostas_json,afiliado_codigo,origem,metadata_json,crm_lead_id,converted_at)
 VALUES(p_submission_id,btrim(p_nome),btrim(p_escola),p_phone,lower(btrim(p_email)),p_score,
   CASE WHEN p_intent='diagnostico' THEN p_answers ELSE NULL END,v_afiliado,v_origem,
   coalesce(p_metadata,'{}'::jsonb)||jsonb_build_object('crm_link_source','landing_commercial','crm_linked_at',now()),v_crm,now())
 RETURNING id INTO v_id;
 RETURN jsonb_build_object('ok',true,'id',v_id,'crm_lead_id',v_crm,'created',true);
END $$;

-- Pedidos já recebidos. Não toca em arquivados nem substitui o que a equipa preencheu.
UPDATE public.crm_leads c SET segmento=coalesce(c.segmento,q.segmento),provincia=q.provincia,contacto_cargo=q.cargo,
 alunos_faixa=q.alunos_faixa,origem_canal=q.canal,origem_campanha=q.campanha
FROM (SELECT DISTINCT ON (crm_lead_id) crm_lead_id,metadata_json FROM public.marketing_leads WHERE crm_lead_id IS NOT NULL ORDER BY crm_lead_id,created_at) m
CROSS JOIN LATERAL klasse_private.crm_lead_qualification(m.metadata_json) q
WHERE m.crm_lead_id=c.id AND c.origem_canal IS NULL AND c.archived_at IS NULL
 AND m.metadata_json->>'crm_link_source'='landing_commercial';

-- Lista da equipa: mesmo âmbito (só leads próprios), agora com os campos novos e filtros.
CREATE OR REPLACE FUNCTION klasse_private.crm_staff_list(p_page integer,p_filters jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_uid uuid:=auth.uid(); v_area text; v_member jsonb; v_rows jsonb; v_total bigint; f jsonb:=coalesce(p_filters,'{}'::jsonb);
BEGIN
  v_area := klasse_private.crm_staff_area();
  IF v_uid IS NULL OR v_area IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
  IF p_page IS NULL OR p_page NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'invalid page' USING ERRCODE='22023'; END IF;
  IF jsonb_typeof(f)<>'object' THEN RAISE EXCEPTION 'invalid filters' USING ERRCODE='22023'; END IF;
  SELECT jsonb_build_object('user_id',m.user_id,'nome',m.nome,'area',m.area,'ativo',m.ativo)
    INTO v_member FROM public.crm_internal_members m WHERE m.user_id=v_uid;
  -- Only commercial and implementation need assigned school contacts for now.
  IF v_area IN ('comercial','implementacao') THEN
    WITH own AS MATERIALIZED (
      SELECT l.id,l.nome_escola,l.nome_contacto,l.telefone,l.etapa,l.motivo_perda,l.proxima_acao,
       l.proxima_acao_data,l.internal_owner_id,l.onboarding_request_id,l.converted_at,l.updated_at,
       l.segmento,l.provincia,l.contacto_cargo,l.alunos_faixa,l.origem_canal,l.origem_campanha
      FROM public.crm_leads l WHERE l.internal_owner_id=v_uid AND l.archived_at IS NULL
       AND (f->>'segmento' IS NULL OR l.segmento=f->>'segmento')
       AND (f->>'provincia' IS NULL OR l.provincia=f->>'provincia')
       AND (f->>'origem' IS NULL OR l.origem_canal=f->>'origem')
       AND (f->>'campanha' IS NULL OR l.origem_campanha=f->>'campanha')
    ), pg AS (SELECT * FROM own ORDER BY updated_at DESC NULLS LAST,id LIMIT 50 OFFSET p_page*50)
    SELECT (SELECT count(*) FROM own),coalesce((SELECT jsonb_agg(to_jsonb(pg) ORDER BY pg.updated_at DESC NULLS LAST,pg.id) FROM pg),'[]'::jsonb)
     INTO v_total,v_rows;
  ELSE
    v_total := 0; v_rows := '[]'::jsonb;
  END IF;
  RETURN jsonb_build_object('leads',v_rows,'total',v_total,'members',jsonb_build_array(v_member),
    'access',jsonb_build_object('area',v_area,'manageTeam',false,'editLeads',v_area='comercial','userId',v_uid));
END $$;
-- A versão antiga continua disponível para o apps/web em produção e delega na nova.
CREATE OR REPLACE FUNCTION klasse_private.crm_staff_list(p_page integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$ BEGIN RETURN klasse_private.crm_staff_list(p_page,'{}'::jsonb); END $$;
CREATE OR REPLACE FUNCTION public.crm_internal_staff_list(p_page integer,p_filters jsonb) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$ SELECT klasse_private.crm_staff_list(p_page,p_filters); $$;
REVOKE ALL ON FUNCTION klasse_private.crm_staff_list(integer,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION klasse_private.crm_staff_list(integer,jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.crm_internal_staff_list(integer,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.crm_internal_staff_list(integer,jsonb) TO authenticated,service_role;
COMMIT;
