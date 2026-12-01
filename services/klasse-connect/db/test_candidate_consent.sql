\set ON_ERROR_STOP on
CREATE TABLE public.candidaturas(id uuid PRIMARY KEY,escola_id uuid NOT NULL,aluno_id uuid,status text NOT NULL,nome_candidato text,dados_candidato jsonb NOT NULL DEFAULT '{}');
\ir candidate_consent.sql
INSERT INTO public.candidaturas(id,escola_id,status,nome_candidato,dados_candidato) VALUES
 ('a0000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','submetida','Fixture','{"responsavel_contato":"923000007","telefone":"923000008","responsavel_nome":"Guardian"}'),
 ('a0000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','submetida','Fixture 2','{"telefone":"923000008"}'),
 ('a0000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','submetida','Fixture 3','{"responsavel_contato":"923000007","encarregado_telefone":"923000008"}');
DO $$
DECLARE s uuid:='10000000-0000-4000-8000-000000000001'; other uuid:='10000000-0000-4000-8000-000000000002'; c uuid:='a0000000-0000-4000-8000-000000000001'; evidence uuid:=gen_random_uuid(); fresh uuid:=gen_random_uuid(); prior timestamptz:=clock_timestamp()-interval '1 day'; n bigint;
BEGIN
 SELECT count(*) INTO n FROM public.alunos;
 IF EXISTS(SELECT 1 FROM klasse_connect_private.candidate_sms_recipient(s,c,statement_timestamp())) THEN RAISE EXCEPTION 'implicit consent'; END IF;
 IF klasse_connect_private.record_candidate_sms_consent(other,c,evidence,'923000007',now()+interval '1 day',false)
 OR klasse_connect_private.record_candidate_sms_consent(s,c,evidence,'923000008',now()+interval '1 day',false)
 OR klasse_connect_private.record_candidate_sms_consent(s,c,evidence,'923000007',now()+interval '366 days',false)
 OR klasse_connect_private.record_candidate_sms_consent(s,c,evidence,'923000007',now()-interval '1 day',false)
 OR klasse_connect_private.record_candidate_sms_consent(s,'a0000000-0000-4000-8000-000000000002',evidence,'923000008',now()+interval '1 day',false)
 OR klasse_connect_private.record_candidate_sms_consent(s,'a0000000-0000-4000-8000-000000000003',evidence,'923000007',now()+interval '1 day',false)
 THEN RAISE EXCEPTION 'invalid candidate consent accepted'; END IF;
 IF NOT klasse_connect_private.record_candidate_sms_consent(s,c,evidence,'+244 923 000 007',now()+interval '1 day',false) THEN RAISE EXCEPTION 'valid consent rejected'; END IF;
 IF EXISTS(SELECT 1 FROM klasse_connect_private.candidate_sms_recipient(s,c,prior)) THEN RAISE EXCEPTION 'retroactive consent'; END IF;
 IF klasse_connect_private.record_sms_consent(s,'40000000-0000-4000-8000-000000000001',evidence,now()+interval '1 day',false) THEN RAISE EXCEPTION 'cross-domain evidence replay'; END IF;
 IF (SELECT count(*) FROM public.alunos)<>n THEN RAISE EXCEPTION 'premature student'; END IF;
 -- In a separate statement below, verify a committed consent timestamp.
END $$;
DO $$
DECLARE s uuid:='10000000-0000-4000-8000-000000000001'; other uuid:='10000000-0000-4000-8000-000000000002'; c uuid:='a0000000-0000-4000-8000-000000000001'; e uuid;
BEGIN
 SELECT evidence_id INTO e FROM klasse_connect_private.candidate_sms_recipient(s,c,statement_timestamp()) WHERE phone='+244923000007';
 IF e IS NULL OR EXISTS(SELECT 1 FROM klasse_connect_private.candidate_sms_recipient(other,c,statement_timestamp())) THEN RAISE EXCEPTION 'recipient resolution or tenant'; END IF;
 UPDATE public.candidaturas SET dados_candidato=jsonb_set(dados_candidato,'{responsavel_contato}','"923000009"') WHERE id=c;
 UPDATE public.candidaturas SET dados_candidato=jsonb_set(dados_candidato,'{responsavel_contato}','"923000007"') WHERE id=c;
 IF EXISTS(SELECT 1 FROM klasse_connect_private.candidate_sms_recipient(s,c,statement_timestamp()))
 OR klasse_connect_private.record_candidate_sms_consent(s,c,e,'923000007',now()+interval '1 day',false) THEN RAISE EXCEPTION 'restored phone or evidence replay'; END IF;
 IF NOT klasse_connect_private.record_candidate_sms_consent(s,c,gen_random_uuid(),'923000007',now()+interval '1 day',false) THEN RAISE EXCEPTION 'new evidence rejected'; END IF;
END $$;
DO $$
DECLARE s uuid:='10000000-0000-4000-8000-000000000001'; c uuid:='a0000000-0000-4000-8000-000000000001';
BEGIN
 IF NOT EXISTS(SELECT 1 FROM klasse_connect_private.candidate_sms_recipient(s,c,statement_timestamp())) THEN RAISE EXCEPTION 'fresh consent missing'; END IF;
 UPDATE public.candidaturas SET aluno_id='40000000-0000-4000-8000-000000000001',status='matriculado' WHERE id=c;
 IF EXISTS(SELECT 1 FROM klasse_connect_private.candidate_sms_recipient(s,c,statement_timestamp()))
 OR klasse_connect_private.record_candidate_sms_consent(s,c,gen_random_uuid(),'923000007',now()+interval '1 day',false) THEN RAISE EXCEPTION 'converted candidate allowed'; END IF;
 IF has_table_privilege('authenticated','klasse_connect_private.sms_candidate_consent','SELECT')
 OR has_function_privilege('anon','public.klasse_sms_record_candidate_consent(uuid,uuid,uuid,text,timestamptz,boolean)','EXECUTE')
 OR has_function_privilege('authenticated','public.klasse_sms_record_candidate_consent(uuid,uuid,uuid,text,timestamptz,boolean)','EXECUTE')
 OR has_function_privilege('service_role','klasse_connect_private.candidate_sms_recipient(uuid,uuid,timestamptz)','EXECUTE') THEN RAISE EXCEPTION 'consent privilege leak'; END IF;
END $$;
