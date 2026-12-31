-- Execute only as a rollback transaction in isolated homologation.
DO $qa$
DECLARE a jsonb; b jsonb; c jsonb; sid uuid:=gen_random_uuid(); did uuid:=gen_random_uuid(); mid uuid; cid uuid; n int;
BEGIN
 ASSERT NOT has_function_privilege('anon','public.klasse_landing_commercial_lead_v1(uuid,text,text,text,text,text,integer,integer,jsonb,text,jsonb)','EXECUTE');
 ASSERT NOT has_function_privilege('authenticated','public.klasse_landing_commercial_lead_v1(uuid,text,text,text,text,text,integer,integer,jsonb,text,jsonb)','EXECUTE');
 ASSERT has_function_privilege('service_role','public.klasse_landing_commercial_lead_v1(uuid,text,text,text,text,text,integer,integer,jsonb,text,jsonb)','EXECUTE');
 a:=public.klasse_landing_commercial_lead_v1(sid,'demonstracao','QA fictício','QA Demo fictícia','244900000971','qa-demo@example.invalid',450,0,'{}',NULL,'{"utm":{"utm_source":"google"}}');
 ASSERT a->>'ok'='true' AND a->>'created'='true',a::text;
 mid:=(a->>'id')::uuid;cid:=(a->>'crm_lead_id')::uuid;
 b:=public.klasse_landing_commercial_lead_v1(sid,'demonstracao','QA fictício','QA Demo fictícia','244900000971','qa-demo@example.invalid',450,0,'{}',NULL,'{}');
 ASSERT b->>'created'='false' AND b->>'id'=a->>'id' AND b->>'crm_lead_id'=a->>'crm_lead_id','retry idempotente';
 c:=public.klasse_landing_commercial_lead_v1(sid,'diagnostico','QA outro','QA outro','244900000972','qa-other@example.invalid',100,12,'{}',NULL,'{}');
 ASSERT c->>'error'='submission_conflict','mismatched content rejected';
 SELECT count(*) INTO n FROM public.marketing_leads m JOIN public.crm_leads c ON c.id=m.crm_lead_id WHERE m.id=mid AND c.id=cid AND c.etapa='prospeccao' AND m.origem='demonstracao' AND m.metadata_json->'utm'->>'utm_source'='google';
 ASSERT n=1,'CRM-linked demo';
 a:=public.klasse_landing_commercial_lead_v1(did,'diagnostico','QA fictício','QA Diagnóstico fictício','244900000973','qa-diagnosis@example.invalid',250,15,'{"matriculas":3,"financeiro":3,"pautas":3,"comunicacao":3,"controlo":3}',NULL,'{}');
 ASSERT a->>'ok'='true','diagnóstico persistido';
 ASSERT EXISTS(SELECT 1 FROM public.marketing_leads m JOIN public.crm_leads c ON c.id=m.crm_lead_id WHERE m.id=(a->>'id')::uuid AND m.origem='diagnostico_gestao' AND m.score=15),'CRM-linked diagnosis';
 ASSERT (SELECT count(*)=2 FROM public.marketing_leads WHERE submission_id IN(sid,did)),'one marketing row per submission';
END $qa$;
SELECT 'LANDING_COMMERCIAL_LEADS_QA_OK' AS evidence;
