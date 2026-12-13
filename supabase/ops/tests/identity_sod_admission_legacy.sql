\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('fixture.school','20000000-0000-0000-0000-000000000001',true);
SELECT set_config('fixture.live','yes',true);
SELECT set_config('fixture.operator','yes',true);
SELECT set_config('fixture.actor','',true);
INSERT INTO public.escolas VALUES('20000000-0000-0000-0000-000000000001','{}');
INSERT INTO public.anos_letivos VALUES('20000000-0000-0000-0000-000000000001',2026,true);
INSERT INTO public.classes VALUES('30000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000003');
INSERT INTO public.turmas(id,escola_id,curso_id,classe_id,ano_letivo,turno,capacidade_maxima) VALUES('30000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000003','30000000-0000-0000-0000-000000000002',2026,'M',40);

SELECT set_config('fixture.actor','10000000-0000-0000-0000-000000000001',true);
SET ROLE authenticated;
INSERT INTO public.candidaturas(id,escola_id,status,curso_id,classe_id,turma_preferencial_id,ano_letivo,turno,source,dados_candidato)
VALUES('40000000-0000-0000-0000-000000000004','20000000-0000-0000-0000-000000000001','rascunho','30000000-0000-0000-0000-000000000003','30000000-0000-0000-0000-000000000002','30000000-0000-0000-0000-000000000001',2026,'M','walkin','{}');
DO $$ DECLARE s uuid:='20000000-0000-0000-0000-000000000001'; c uuid:='40000000-0000-0000-0000-000000000004'; t uuid:='30000000-0000-0000-0000-000000000001'; pay jsonb:='{"metodo_pagamento":"CASH","amount":4000}'; r jsonb;
BEGIN
 BEGIN
  PERFORM public.admissao_preparar_matricula_sod(s,c,t,pay);
  RAISE EXCEPTION 'DISABLED_PREPARATION_ALLOWED';
 EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM NOT LIKE '%SOD_PREPARATION_CONTEXT_INVALID' THEN RAISE; END IF; END;
 r:=public.admissao_finalizar_matricula(s,c,t,pay,'legacy-finalize');
 IF r->>'status'<>'matriculado' OR r->>'matricula_id' IS NULL THEN RAISE EXCEPTION 'LEGACY_FINALIZATION_REGRESSION: %',r; END IF;
END $$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS unactivated admissions: old one-phase finalization preserved, new preparation denied' AS result;
