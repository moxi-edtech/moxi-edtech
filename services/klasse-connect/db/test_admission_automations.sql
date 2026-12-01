\set ON_ERROR_STOP on
\ir admission_automations.sql
INSERT INTO public.candidaturas(id,escola_id,status,nome_candidato,dados_candidato)
SELECT ('a0000000-0000-4000-8000-00000000000'||i)::uuid,'10000000-0000-4000-8000-000000000001','submetida','Admission fixture '||i,jsonb_build_object('responsavel_contato','92400000'||i)
FROM generate_series(4,6) i;
SET ROLE authenticated;
SELECT public.klasse_sms_automation_settings('10000000-0000-4000-8000-000000000001','admission.decision',true);
SELECT public.klasse_sms_automation_settings('10000000-0000-4000-8000-000000000001','admission.documents',true);
RESET ROLE;
SET ROLE service_role;
DO $$ BEGIN
 IF NOT public.klasse_sms_record_candidate_consent('10000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000006',NULL,NULL,NULL,true) THEN RAISE EXCEPTION 'candidate refusal without prior consent'; END IF;
END $$;
RESET ROLE;
UPDATE public.candidaturas SET status='aguardando_pagamento' WHERE id='a0000000-0000-4000-8000-000000000004';
UPDATE public.candidaturas SET status='pendente',dados_candidato=dados_candidato||jsonb_build_object('pendencias',jsonb_build_array(jsonb_build_object('id','bi_candidato')),'pendencia_at',now(),'pendencia_expira_at',now()+interval '1 day') WHERE id='a0000000-0000-4000-8000-000000000005';
UPDATE public.candidaturas SET status='rejeitada' WHERE id='a0000000-0000-4000-8000-000000000006';
SET ROLE service_role;
SELECT klasse_connect_private.drain_sms_signals('10000000-0000-4000-8000-000000000001');
SELECT klasse_connect_private.drain_sms_signals('10000000-0000-4000-8000-000000000001');
RESET ROLE;
DO $$
DECLARE s uuid:='10000000-0000-4000-8000-000000000001'; a uuid; b uuid;
BEGIN
 SELECT id INTO a FROM klasse_connect_private.sms_outbox WHERE automation_event='admission.decision' AND origin_candidatura='a0000000-0000-4000-8000-000000000004' AND origin_aluno IS NULL;
 SELECT id INTO b FROM klasse_connect_private.sms_outbox WHERE automation_event='admission.documents' AND origin_candidatura='a0000000-0000-4000-8000-000000000005' AND origin_aluno IS NULL;
 IF a IS NULL OR b IS NULL OR NOT klasse_connect_private.automation_still_valid(s,a) OR NOT klasse_connect_private.automation_still_valid(s,b) THEN RAISE EXCEPTION 'candidate queue invalid'; END IF;
 IF (SELECT count(*) FROM klasse_connect_private.sms_outbox WHERE automation_event IN ('admission.decision','admission.documents'))<>2 THEN RAISE EXCEPTION 'duplicate or refusal bypass'; END IF;
 IF EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox WHERE id IN (a,b) AND (automation_basis IS DISTINCT FROM 'school_policy' OR automation_consent_evidence IS NOT NULL)) THEN RAISE EXCEPTION 'fake candidate consent'; END IF;
 IF klasse_connect_private.automation_still_valid('10000000-0000-4000-8000-000000000002',a) THEN RAISE EXCEPTION 'tenant bypass'; END IF;
 BEGIN
 UPDATE klasse_connect_private.sms_outbox SET origin_aluno='40000000-0000-4000-8000-000000000001' WHERE id=a;
 RAISE EXCEPTION 'dual identity allowed';
 EXCEPTION WHEN check_violation THEN NULL; END;
 UPDATE public.candidaturas SET status='documentos_reenviados',dados_candidato=jsonb_set(dados_candidato,'{pendencias}','[]') WHERE id='a0000000-0000-4000-8000-000000000005';
 IF klasse_connect_private.automation_still_valid(s,b) THEN RAISE EXCEPTION 'resolved documents allowed'; END IF;
 UPDATE public.candidaturas SET status='rejeitada' WHERE id='a0000000-0000-4000-8000-000000000004';
 UPDATE public.candidaturas SET status='aguardando_pagamento' WHERE id='a0000000-0000-4000-8000-000000000004';
 IF klasse_connect_private.automation_still_valid(s,a) THEN RAISE EXCEPTION 'obsolete decision revived'; END IF;
 IF has_function_privilege('authenticated','klasse_connect_private.automation_recipient(uuid,text,uuid)','EXECUTE') THEN RAISE EXCEPTION 'recipient exposure'; END IF;
END $$;

-- A second documentary request for the same application receives a new ID.
UPDATE klasse_connect_private.sms_outbox SET origin_day=origin_day-1 WHERE automation_event='admission.documents';
UPDATE public.candidaturas SET status='pendente',dados_candidato=dados_candidato||jsonb_build_object('pendencias',jsonb_build_array(jsonb_build_object('id','foto')),'pendencia_at',clock_timestamp(),'pendencia_expira_at',now()+interval '1 day') WHERE id='a0000000-0000-4000-8000-000000000005';
SET ROLE service_role;
SELECT klasse_connect_private.drain_sms_signals('10000000-0000-4000-8000-000000000001');
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM klasse_connect_private.sms_outbox WHERE automation_event='admission.documents' AND origin_candidatura='a0000000-0000-4000-8000-000000000005')<>2 THEN RAISE EXCEPTION 'repeated document request not queued'; END IF;
 IF (SELECT count(*) FROM klasse_connect_private.sms_outbox o WHERE o.automation_event='admission.documents' AND klasse_connect_private.automation_still_valid(o.escola_id,o.id))<>1 THEN RAISE EXCEPTION 'stale document occurrence revived'; END IF;
END $$;
