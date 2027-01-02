\set ON_ERROR_STOP on
DO $$ BEGIN IF current_database()<>'assist_domain_fixture' THEN RAISE EXCEPTION 'Só numa base descartável'; END IF; END $$;
CREATE OR REPLACE FUNCTION pg_temp.entrar(p text) RETURNS void LANGUAGE sql AS $$ SELECT set_config('t.user','10000000-0000-4000-8000-000000000001',true),set_config('t.escola','20000000-0000-4000-8000-000000000001',true),set_config('t.papel',p,true) $$;
-- A escola já recebeu Outubro e quer começar em Janeiro.
BEGIN;
SELECT pg_temp.entrar('admin_financeiro');
UPDATE public.mensalidades SET status='pago',valor_pago_total=12000 WHERE mes_referencia=10 AND matricula_id='80000000-0000-4000-8000-000000000001';
CREATE TEMP TABLE antes AS SELECT * FROM public.mensalidades;
SET LOCAL ROLE authenticated;
DO $$ DECLARE r jsonb; c jsonb; e uuid:='20000000-0000-4000-8000-000000000001'; BEGIN
 r:=public.financeiro_cobranca_escola(e);
 ASSERT r->>'de'='2026-09-01' AND r->>'ate'='2027-08-01' AND NOT (r->>'pode_esperar')::boolean,r::text;
 BEGIN PERFORM public.financeiro_cobranca_escola(e,'infinity',NULL,true); RAISE 'por começar'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.financeiro_cobranca_escola(e,'2027-09-01',NULL,true); RAISE 'fora do ano'; EXCEPTION WHEN datetime_field_overflow OR invalid_parameter_value THEN NULL; END;
 c:=public.financeiro_cobranca_escola(e,'2027-01-01');
 ASSERT (c->>'deixam')::int>0 AND (c->>'deixam_valor')::numeric>0,c::text;
 r:=public.financeiro_cobranca_escola(e,'2027-01-01',NULL,true);
 ASSERT r->>'inicio'='2027-01-01' AND r->'deixam'=c->'deixam' AND r->'mantidas'=c->'mantidas',r::text;
END $$;
RESET ROLE;
DO $$ BEGIN
 ASSERT NOT EXISTS(SELECT * FROM antes WHERE valor_pago_total>0 EXCEPT SELECT * FROM public.mensalidades),'o que foi pago não muda';
 ASSERT (SELECT count(*)>0 AND bool_and(antes_do_inicio AND status='isento' AND make_date(ano_referencia,mes_referencia,1)<'2027-01-01') FROM (SELECT * FROM public.mensalidades EXCEPT SELECT * FROM antes) x);
END $$;
-- Voltar a Setembro cobra outra vez o que tinha parado.
SET LOCAL ROLE authenticated;
DO $$ BEGIN PERFORM public.financeiro_cobranca_escola('20000000-0000-4000-8000-000000000001','2026-09-01',NULL,true); END $$;
RESET ROLE;
DO $$ BEGIN
 ASSERT (SELECT array_agg(id ORDER BY id) FROM public.mensalidades WHERE status='pendente')=(SELECT array_agg(id ORDER BY id) FROM antes WHERE status='pendente'),'tudo volta a cobrar-se';
 ASSERT NOT has_function_privilege('anon','public.financeiro_inicio_cobranca(uuid,date,boolean)','EXECUTE') AND NOT has_function_privilege('service_role','public.financeiro_inicio_cobranca(uuid,date,boolean)','EXECUTE');
END $$;
ROLLBACK;
