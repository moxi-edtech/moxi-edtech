-- Executar só em base descartável ou homologação, depois do candidato crm_lead_qualification_v1.sql.
-- Reverte tudo no fim.
BEGIN;
DO $qa$
DECLARE r jsonb; l public.crm_leads%ROWTYPE;
BEGIN
 r:=public.klasse_landing_commercial_lead_v1(gen_random_uuid(),'demonstracao','QA','QA Colégio','900000971','qa@example.invalid',1500,0,'{}',NULL,
  '{"utm":{"gclid":"x","gad_campaignid":"77"},"perfil":{"segmento":"privada","provincia":"Luanda","cargo":"Direcção","alunos_faixa":"601 a 1500"}}');
 SELECT * INTO l FROM public.crm_leads WHERE id=(r->>'crm_lead_id')::uuid;
 ASSERT (l.segmento,l.provincia,l.contacto_cargo,l.alunos_faixa,l.origem_canal,l.origem_campanha)
  IS NOT DISTINCT FROM ('privada','Luanda','Direcção','601 a 1500','google_ads','77'),'campos próprios';
 -- Dados inválidos ou formulário antigo não perdem o lead.
 r:=public.klasse_landing_commercial_lead_v1(gen_random_uuid(),'demonstracao','QA','QA Colégio','900000971','qa@example.invalid',0,0,'{}',NULL,'{"perfil":{"segmento":"x"},"utm":{}}');
 SELECT * INTO l FROM public.crm_leads WHERE id=(r->>'crm_lead_id')::uuid;
 ASSERT r->>'ok'='true' AND l.segmento IS NULL AND l.origem_canal='site' AND l.origem_campanha IS NULL,'tolerante';
 ASSERT (SELECT canal='outra_campanha' AND campanha='natal' FROM klasse_private.crm_lead_qualification('{"utm":{"utm_source":"facebook","utm_campaign":"natal"}}')),'outra campanha';
 ASSERT NOT has_function_privilege('anon','public.crm_internal_staff_list(integer,jsonb)','EXECUTE'),'anon sem acesso';
 ASSERT has_function_privilege('authenticated','public.crm_internal_staff_list(integer,jsonb)','EXECUTE'),'equipa com acesso';
 ASSERT NOT has_function_privilege('authenticated','public.klasse_landing_commercial_lead_v1(uuid,text,text,text,text,text,integer,integer,jsonb,text,jsonb)','EXECUTE'),'escritor só service_role';
END $qa$;
ROLLBACK;
SELECT 'CRM_LEAD_QUALIFICATION_OK' AS evidence;
