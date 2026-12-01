\set ON_ERROR_STOP on
-- Synthetic policy contract, not a substitute for full-schema policy replay.
ALTER TABLE public.matriculas ADD COLUMN session_id uuid;
CREATE TABLE public.servico_pedidos(id uuid PRIMARY KEY,escola_id uuid NOT NULL,aluno_id uuid NOT NULL,matricula_id uuid,servico_codigo text,status text);
CREATE TABLE public.fixture_document_policy(matricula_id uuid PRIMARY KEY,granted boolean NOT NULL,pedido_id uuid);
CREATE FUNCTION public._documento_individual_politica(uuid,uuid,uuid,text,uuid,boolean)
RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('ok',true,'granted',p.granted,'matricula_id',$5,'pedido_id',p.pedido_id)
 FROM public.fixture_document_policy p WHERE p.matricula_id=$5 AND $6 IS TRUE
$$;
\ir secretary_automations.sql
INSERT INTO public.alunos(id,escola_id,telefone_responsavel)
SELECT ('40000000-0000-4000-8000-00000000000'||i)::uuid,'10000000-0000-4000-8000-000000000001','92500000'||i FROM generate_series(7,9) i;
INSERT INTO public.matriculas(id,escola_id,aluno_id,status,ativo,ano_letivo,session_id)
SELECT ('50000000-0000-4000-8000-00000000000'||i)::uuid,'10000000-0000-4000-8000-000000000001',('40000000-0000-4000-8000-00000000000'||i)::uuid,'pendente',false,2026,gen_random_uuid() FROM generate_series(7,9) i;
INSERT INTO public.servico_pedidos VALUES
 ('b0000000-0000-4000-8000-000000000008','10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000008','50000000-0000-4000-8000-000000000008','DOC_CERTIFICADO_HABILITACOES','granted'),
 ('b0000000-0000-4000-8000-000000000009','10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000009','50000000-0000-4000-8000-000000000009','DOC_CERTIFICADO_HABILITACOES','granted');
INSERT INTO public.fixture_document_policy VALUES
 ('50000000-0000-4000-8000-000000000007',true,NULL),
 ('50000000-0000-4000-8000-000000000008',true,'b0000000-0000-4000-8000-000000000008'),
 ('50000000-0000-4000-8000-000000000009',false,'b0000000-0000-4000-8000-000000000009');
SET ROLE authenticated;
SELECT public.klasse_sms_automation_settings('10000000-0000-4000-8000-000000000001','document.available',true);
SELECT public.klasse_sms_automation_settings('10000000-0000-4000-8000-000000000001','service.completed',true);
RESET ROLE;
SET ROLE service_role;
DO $$
DECLARE i integer;
BEGIN
 FOR i IN 7..9 LOOP
 IF NOT public.klasse_sms_record_consent('10000000-0000-4000-8000-000000000001',('40000000-0000-4000-8000-00000000000'||i)::uuid,gen_random_uuid(),now()+interval '1 day',false) THEN RAISE EXCEPTION 'consent fixture'; END IF;
 END LOOP;
END $$;
RESET ROLE;
INSERT INTO public.documentos_emitidos(id,escola_id,aluno_id,tipo,dados_snapshot)
VALUES ('80000000-0000-4000-8000-000000000007','10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000007','certificado','{"matricula_id":"50000000-0000-4000-8000-000000000007"}');
-- Disable document preference for the service case to avoid daily contact quota collision.
SET ROLE authenticated;
SELECT public.klasse_sms_automation_settings('10000000-0000-4000-8000-000000000001','document.available',false);
RESET ROLE;
INSERT INTO public.documentos_emitidos(id,escola_id,aluno_id,tipo,dados_snapshot) VALUES
 ('80000000-0000-4000-8000-000000000008','10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000008','certificado','{"matricula_id":"50000000-0000-4000-8000-000000000008","servico_pedido_id":"b0000000-0000-4000-8000-000000000008"}'),
 ('80000000-0000-4000-8000-000000000009','10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000009','certificado','{"matricula_id":"50000000-0000-4000-8000-000000000009","servico_pedido_id":"b0000000-0000-4000-8000-000000000009"}');
SET ROLE authenticated;
SELECT public.klasse_sms_automation_settings('10000000-0000-4000-8000-000000000001','document.available',true);
RESET ROLE;
SET ROLE service_role;
SELECT klasse_connect_private.drain_sms_signals('10000000-0000-4000-8000-000000000001');
SELECT klasse_connect_private.drain_sms_signals('10000000-0000-4000-8000-000000000001');
RESET ROLE;
DO $$
DECLARE s uuid:='10000000-0000-4000-8000-000000000001'; a uuid; b uuid;
BEGIN
 SELECT id INTO a FROM klasse_connect_private.sms_outbox WHERE automation_event='document.available';
 SELECT id INTO b FROM klasse_connect_private.sms_outbox WHERE automation_event='service.completed';
 IF a IS NULL OR b IS NULL OR NOT klasse_connect_private.automation_still_valid(s,a) OR NOT klasse_connect_private.automation_still_valid(s,b) THEN RAISE EXCEPTION 'secretary sources invalid'; END IF;
 IF (SELECT count(*) FROM klasse_connect_private.sms_outbox WHERE automation_event IN ('document.available','service.completed'))<>2 THEN RAISE EXCEPTION 'duplicate or denied document'; END IF;
 IF klasse_connect_private.automation_still_valid('10000000-0000-4000-8000-000000000002',a) THEN RAISE EXCEPTION 'cross tenant document'; END IF;
 UPDATE public.fixture_document_policy SET granted=false WHERE matricula_id='50000000-0000-4000-8000-000000000007';
 UPDATE public.servico_pedidos SET status='canceled' WHERE id='b0000000-0000-4000-8000-000000000008';
 IF klasse_connect_private.automation_still_valid(s,a) OR klasse_connect_private.automation_still_valid(s,b) THEN RAISE EXCEPTION 'stale secretary source allowed'; END IF;
 IF has_function_privilege('authenticated','klasse_connect_private.secretary_sms_document(uuid,text,uuid,text)','EXECUTE') THEN RAISE EXCEPTION 'private policy bypass'; END IF;
END $$;
