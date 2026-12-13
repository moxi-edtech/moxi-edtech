\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('fixture.school','20000000-0000-0000-0000-000000000001',true);
SELECT set_config('fixture.live','yes',true);
SELECT set_config('fixture.operator','yes',true);
SELECT set_config('fixture.actor','',true);
INSERT INTO public.escolas VALUES('20000000-0000-0000-0000-000000000001','{}');
INSERT INTO klasse_identity.domain_transition(school_id,domain,mode,sod_required) VALUES('20000000-0000-0000-0000-000000000001','enrollment','shadow',true);
INSERT INTO public.anos_letivos VALUES('20000000-0000-0000-0000-000000000001',2026,true);
INSERT INTO public.classes VALUES('30000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000003');
INSERT INTO public.turmas(id,escola_id,curso_id,classe_id,ano_letivo,turno,capacidade_maxima) VALUES('30000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000003','30000000-0000-0000-0000-000000000002',2026,'M',40);
SET ROLE service_role;
INSERT INTO public.candidaturas(id,escola_id,status,curso_id,classe_id,turma_preferencial_id,ano_letivo,turno,source,dados_candidato)
VALUES('40000000-0000-0000-0000-000000000004','20000000-0000-0000-0000-000000000001','submetida','30000000-0000-0000-0000-000000000003','30000000-0000-0000-0000-000000000002','30000000-0000-0000-0000-000000000001',2026,'M','online','{}');
RESET ROLE;
SELECT set_config('fixture.actor','10000000-0000-0000-0000-000000000001',true);
SET ROLE authenticated;
DO $$ DECLARE s uuid:='20000000-0000-0000-0000-000000000001'; c uuid:='40000000-0000-0000-0000-000000000004'; t uuid:='30000000-0000-0000-0000-000000000001'; pay jsonb:='{"metodo_pagamento":"CASH","amount":4000}'; r jsonb;
BEGIN
 BEGIN
  PERFORM public.admissao_approve(s,c,'public origin alone');
  RAISE EXCEPTION 'PUBLIC_ORIGIN_ALONE_APPROVED';
 EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM NOT LIKE '%SOD_PROVENANCE_UNVERIFIED' THEN RAISE; END IF; END;
 r:=public.admissao_preparar_matricula_sod(s,c,t,pay);
 IF r->>'prepared'<>'true' THEN RAISE EXCEPTION 'PREPARATION_FAILED'; END IF;
 IF EXISTS(SELECT 1 FROM public.matriculas) OR EXISTS(SELECT 1 FROM public.pagamentos) THEN RAISE EXCEPTION 'PREPARATION_SIDE_EFFECT'; END IF;
 BEGIN
  PERFORM public.admissao_finalizar_matricula(s,c,t,pay,'own-finalize');
  RAISE EXCEPTION 'MAKER_FINALIZED';
 EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM NOT LIKE '%SOD_SELF_APPROVAL' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
SELECT set_config('fixture.actor','10000000-0000-0000-0000-000000000002',true);
SET ROLE authenticated;
DO $$ DECLARE s uuid:='20000000-0000-0000-0000-000000000001'; c uuid:='40000000-0000-0000-0000-000000000004'; t uuid:='30000000-0000-0000-0000-000000000001'; pay jsonb:='{"metodo_pagamento":"CASH","amount":4000}'; r jsonb;
BEGIN
 BEGIN
  PERFORM public.admissao_finalizar_matricula(s,c,t,'{"metodo_pagamento":"TPA","amount":4000,"referencia":"changed"}','changed-finalize');
  RAISE EXCEPTION 'SNAPSHOT_CHANGED_ALLOWED';
 EXCEPTION WHEN serialization_failure THEN IF SQLERRM NOT LIKE '%SOD_PREPARED_SNAPSHOT_CHANGED' THEN RAISE; END IF; END;
 r:=public.admissao_finalizar_matricula(s,c,t,pay,'checker-finalize');
 IF r->>'status'<>'matriculado' OR r->>'matricula_id' IS NULL THEN RAISE EXCEPTION 'CHECKER_FINALIZATION_FAILED: %',r; END IF;
 IF (public.admissao_finalizar_matricula(s,c,t,pay,'checker-finalize')->>'matricula_id') IS DISTINCT FROM r->>'matricula_id' THEN RAISE EXCEPTION 'RETRY_FAILED'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM public.matriculas)<>1 THEN RAISE EXCEPTION 'MATRICULA_DUPLICATED'; END IF;
 IF has_function_privilege('authenticated','internal.admission_finalize_canonical(uuid,uuid,uuid,jsonb,text,text,boolean,text,boolean)','EXECUTE') THEN RAISE EXCEPTION 'PRIVATE_WRITER_EXPOSED'; END IF;
END $$;
ROLLBACK;
SELECT 'PASS public intake + two-phase canonical finalization (synthetic downstream)' AS result;
