BEGIN;
-- Use existing school/class/teacher fixture data and only synthetic amounts.
INSERT INTO public.profiles(user_id,role,escola_id) VALUES('10000000-0000-4000-8000-000000000010','admin_financeiro','00000000-0000-4000-8000-000000000001');
INSERT INTO public.escola_users VALUES('00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000010','k12','admin_financeiro');
INSERT INTO auth.sessions VALUES('10000000-0000-4000-8000-000000000098','10000000-0000-4000-8000-000000000010');
INSERT INTO public.matriculas(id,escola_id,turma_id) VALUES('90000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000001');
INSERT INTO public.financeiro_lancamentos(escola_id,ano_referencia,matricula_id,status,valor,valor_pago,categoria) VALUES
 ('00000000-0000-4000-8000-000000000001',2026,'90000000-0000-4000-8000-000000000001','atrasado',100,30,'mensalidade'),
 ('00000000-0000-4000-8000-000000000002',2026,'90000000-0000-4000-8000-000000000001','atrasado',999,0,'mensalidade');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000009',true),set_config('test.sid','10000000-0000-4000-8000-000000000099',true),set_config('test.school','00000000-0000-4000-8000-000000000001',true);
DO $$ BEGIN
 BEGIN PERFORM public.get_propinas_por_turma(2026);RAISE EXCEPTION 'pedagogical financial RPC allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000010',true),set_config('test.sid','10000000-0000-4000-8000-000000000098',true);
DO $$ DECLARE x record;
BEGIN
 SELECT * INTO STRICT x FROM public.get_propinas_por_turma(2026);
 IF x.total_previsto<>100 OR x.total_pago<>30 OR x.total_em_atraso<>70 OR x.qtd_mensalidades<>1 THEN RAISE EXCEPTION 'finance aggregate changed %',x; END IF;
END $$;
SELECT set_config('test.school','00000000-0000-4000-8000-000000000002',true);
DO $$ BEGIN
 BEGIN PERFORM public.get_propinas_por_turma(2026);RAISE EXCEPTION 'foreign aggregate allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('test.school','00000000-0000-4000-8000-000000000001',true),set_config('test.sid','10000000-0000-4000-8000-000000000097',true);
DO $$ BEGIN
 BEGIN PERFORM public.get_propinas_por_turma(2026);RAISE EXCEPTION 'revoked session allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF has_function_privilege('anon','public.get_propinas_por_turma(integer)','EXECUTE') THEN RAISE EXCEPTION 'anonymous grant'; END IF;
END $$;
ROLLBACK;
SELECT 'PASS tuition report: DP denied, exact tenant aggregate preserved, cross tenant and stale session denied, anon revoked';
