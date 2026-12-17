\set ON_ERROR_STOP on
-- Minimal disposable fixture for the live source contract; no real student data.
CREATE TABLE public.alunos(id uuid PRIMARY KEY,escola_id uuid,telefone_responsavel text);
CREATE TABLE public.matriculas(id uuid PRIMARY KEY,escola_id uuid,aluno_id uuid,status text,ativo boolean,ano_letivo integer);
CREATE TABLE public.mensalidades(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,aluno_id uuid,ano_letivo text,status text,data_vencimento date,valor_previsto numeric,valor numeric,valor_pago_total numeric);
CREATE TABLE public.school_operating_profiles(school_id uuid,status text,finance_model text,effective_from date,effective_until date);
INSERT INTO public.alunos VALUES ('40000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','923 000 001');
INSERT INTO public.matriculas VALUES ('50000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','ativo',true,2026);
INSERT INTO public.mensalidades(escola_id,aluno_id,ano_letivo,status,data_vencimento,valor_previsto,valor_pago_total) VALUES ('10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','2026','pendente',current_date-2,100,0);
INSERT INTO public.school_operating_profiles VALUES ('10000000-0000-4000-8000-000000000001','active','tuition',current_date-2,NULL);
\ir integrations.sql
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','20000000-0000-4000-8000-000000000001',false);
DO $$
BEGIN
 BEGIN
 PERFORM public.klasse_connect_finance('10000000-0000-4000-8000-000000000001','preview','50000000-0000-4000-8000-000000000001');
 RAISE EXCEPTION 'enabled by default';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
UPDATE klasse_connect_private.school_modem SET finance_sms_enabled=true WHERE escola_id='10000000-0000-4000-8000-000000000001';
SET ROLE authenticated;
DO $$
DECLARE a jsonb;b jsonb; version text;
BEGIN
 BEGIN
 PERFORM public.klasse_connect_finance('10000000-0000-4000-8000-000000000002','preview','50000000-0000-4000-8000-000000000001');
 RAISE EXCEPTION 'cross tenant';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
 PERFORM public.klasse_connect_finance('10000000-0000-4000-8000-000000000001','enqueue','50000000-0000-4000-8000-000000000001','0001',false);
 RAISE EXCEPTION 'consent bypass';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 a:=public.klasse_connect_finance('10000000-0000-4000-8000-000000000001','preview','50000000-0000-4000-8000-000000000001');
 IF a->>'recipient' IS DISTINCT FROM '••••0001' THEN RAISE EXCEPTION 'phone projection'; END IF;
 version:=a->>'contact_version';
 a:=public.klasse_connect_finance('10000000-0000-4000-8000-000000000001','enqueue','50000000-0000-4000-8000-000000000001',version,true);
 b:=public.klasse_connect_finance('10000000-0000-4000-8000-000000000001','enqueue','50000000-0000-4000-8000-000000000001',version,true);
 IF a->>'id' IS DISTINCT FROM b->>'id' OR b->>'existing' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'duplicate'; END IF;
END $$;
RESET ROLE;
DO $$
DECLARE j uuid;
BEGIN
 SELECT id INTO j FROM klasse_connect_private.sms_outbox WHERE origin_kind='finance_charge';
 IF NOT klasse_connect_private.finance_still_valid('10000000-0000-4000-8000-000000000001',j) THEN RAISE EXCEPTION 'invalid eligibility'; END IF;
 UPDATE public.mensalidades SET valor_pago_total=100,status='pago';
 IF klasse_connect_private.finance_still_valid('10000000-0000-4000-8000-000000000001',j) THEN RAISE EXCEPTION 'paid debt allowed'; END IF;
 IF has_function_privilege('authenticated','klasse_connect_private.finance_contact(uuid,uuid)','EXECUTE') THEN RAISE EXCEPTION 'raw contact exposed'; END IF;
END $$;
