-- Incremento candidato. Não reaplicar migrações históricas.
BEGIN;
ALTER TABLE public.marketing_leads ADD COLUMN IF NOT EXISTS submission_id uuid;
CREATE UNIQUE INDEX IF NOT EXISTS ux_marketing_leads_submission_id ON public.marketing_leads(submission_id) WHERE submission_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.klasse_landing_commercial_lead_v1(
 p_submission_id uuid,p_intent text,p_nome text,p_escola text,p_phone text,p_email text,
 p_alunos integer,p_score integer,p_answers jsonb,p_afiliado text,p_metadata jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m public.marketing_leads%ROWTYPE; v_id uuid; v_crm uuid; v_origem text; v_afiliado text; v_action text;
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
 -- No fabricated owner or commercial acceptance. Existing CRM pipeline owns follow-up.
 INSERT INTO public.crm_leads(afiliado_codigo,nome_escola,nome_contacto,telefone,email,alunos_estimados,etapa,proxima_acao,segmento,plano_estimado)
 VALUES(v_afiliado,btrim(p_escola),btrim(p_nome),p_phone,lower(btrim(p_email)),coalesce(p_alunos,0),'prospeccao',v_action,NULL,NULL)
 RETURNING id INTO v_crm;
 INSERT INTO public.marketing_leads(submission_id,nome,escola,whatsapp,email,score,respostas_json,afiliado_codigo,origem,metadata_json,crm_lead_id,converted_at)
 VALUES(p_submission_id,btrim(p_nome),btrim(p_escola),p_phone,lower(btrim(p_email)),p_score,
   CASE WHEN p_intent='diagnostico' THEN p_answers ELSE NULL END,v_afiliado,v_origem,
   coalesce(p_metadata,'{}'::jsonb)||jsonb_build_object('crm_link_source','landing_commercial','crm_linked_at',now()),v_crm,now())
 RETURNING id INTO v_id;
 RETURN jsonb_build_object('ok',true,'id',v_id,'crm_lead_id',v_crm,'created',true);
END $$;
REVOKE ALL ON FUNCTION public.klasse_landing_commercial_lead_v1(uuid,text,text,text,text,text,integer,integer,jsonb,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.klasse_landing_commercial_lead_v1(uuid,text,text,text,text,text,integer,integer,jsonb,text,jsonb) TO service_role;
COMMIT;
