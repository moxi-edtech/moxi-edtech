\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('fixture.school','20000000-0000-0000-0000-000000000001',true);
SELECT set_config('fixture.live','yes',true);
SELECT set_config('fixture.operator','yes',true);
SELECT set_config('fixture.actor','10000000-0000-0000-0000-000000000001',true);
INSERT INTO public.escolas VALUES('20000000-0000-0000-0000-000000000001','{}');
INSERT INTO klasse_identity.domain_transition(school_id,domain,mode,sod_required) VALUES('20000000-0000-0000-0000-000000000001','enrollment','shadow',true);
INSERT INTO public.anos_letivos VALUES('20000000-0000-0000-0000-000000000001',2026,true);
INSERT INTO public.classes VALUES('30000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000003');
INSERT INTO public.turmas(id,escola_id,curso_id,classe_id,ano_letivo,turno,capacidade_maxima) VALUES('30000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000003','30000000-0000-0000-0000-000000000002',2026,'M',40);
SET ROLE authenticated;
INSERT INTO public.candidaturas(id,escola_id,status,curso_id,classe_id,turma_preferencial_id,ano_letivo,turno,source,dados_candidato)
VALUES
 ('40000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','rascunho','30000000-0000-0000-0000-000000000003','30000000-0000-0000-0000-000000000002','30000000-0000-0000-0000-000000000001',2026,'M','walkin','{}'),
 ('40000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000001','rascunho','30000000-0000-0000-0000-000000000003','30000000-0000-0000-0000-000000000002','30000000-0000-0000-0000-000000000001',2026,'M','online','{}');
SELECT public.admissao_submit('20000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001','walkin');
DO $$ DECLARE school uuid:='20000000-0000-0000-0000-000000000001'; cand uuid:='40000000-0000-0000-0000-000000000001'; BEGIN
 BEGIN
  PERFORM public.admissao_approve(school,cand,'self approval');
  RAISE EXCEPTION 'SELF_APPROVAL_ALLOWED';
 EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM NOT LIKE '%SOD_SELF_APPROVAL' THEN RAISE; END IF; END;
 BEGIN
  UPDATE public.candidaturas SET status='matriculado' WHERE id=cand;
  RAISE EXCEPTION 'DIRECT_APPROVAL_ALLOWED';
 EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM NOT LIKE '%SOD_SELF_APPROVAL' THEN RAISE; END IF; END;
 BEGIN
  UPDATE public.candidaturas SET approval_maker_ids=ARRAY['10000000-0000-0000-0000-000000000002'::uuid] WHERE id=cand;
  RAISE EXCEPTION 'AUTHOR_TAMPER_ALLOWED';
 EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM NOT LIKE '%SOD_PROVENANCE_IMMUTABLE' THEN RAISE; END IF; END;
 BEGIN
  DELETE FROM public.candidaturas WHERE id=cand;
  RAISE EXCEPTION 'DELETE_ALLOWED';
 EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE '%SOD_ADMISSION_DELETE_DENIED' THEN RAISE; END IF; END;
 BEGIN
  PERFORM public.admissao_finalizar_matricula(school,cand,'30000000-0000-0000-0000-000000000001',jsonb_build_object('metodo_pagamento','CASH','amount',4000),'sod-self','own admission');
  RAISE EXCEPTION 'FINALIZER_SELF_APPROVAL_ALLOWED';
 EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM NOT LIKE '%SOD_SELF_APPROVAL' THEN RAISE; END IF; END;
 IF EXISTS(SELECT 1 FROM public.matriculas) OR EXISTS(SELECT 1 FROM public.pagamentos) OR EXISTS(SELECT 1 FROM public.idempotency_keys)
 THEN RAISE EXCEPTION 'FAILED_FINALIZER_SIDE_EFFECT'; END IF;
END $$;
RESET ROLE;
SELECT set_config('fixture.actor','10000000-0000-0000-0000-000000000002',true);
SET ROLE authenticated;
SELECT set_config('fixture.operator','no',true);
DO $$ BEGIN
 BEGIN
  UPDATE public.candidaturas SET status='aprovada' WHERE id='40000000-0000-0000-0000-000000000001';
  RAISE EXCEPTION 'UNAUTHORIZED_CHECKER_ALLOWED';
 EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM NOT LIKE '%SOD_ADMISSION_DECISION_DENIED' THEN RAISE; END IF; END;
END $$;
SELECT set_config('fixture.operator','yes',true);
SELECT set_config('fixture.live','no',true);
DO $$ BEGIN
 BEGIN
  UPDATE public.candidaturas SET status='aprovada' WHERE id='40000000-0000-0000-0000-000000000001';
  RAISE EXCEPTION 'STALE_CHECKER_ALLOWED';
 EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM NOT LIKE '%SOD_PROVENANCE_UNVERIFIED' THEN RAISE; END IF; END;
END $$;
SELECT set_config('fixture.live','yes',true);
-- A second person cannot rewrite material facts and approve in the same transition.
DO $$ BEGIN
 BEGIN
  UPDATE public.candidaturas SET status='aprovada',dados_candidato='{"new_fact":true}' WHERE id='40000000-0000-0000-0000-000000000001';
  RAISE EXCEPTION 'EDIT_AND_APPROVE_ALLOWED';
 EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE '%SOD_ADMISSION_PREPARE_BEFORE_DECISION' THEN RAISE; END IF; END;
END $$;
SELECT public.admissao_approve('20000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001','independent approval');
-- Draft authored by A and edited/submitted by B: neither may approve it.
UPDATE public.candidaturas SET dados_candidato='{"prepared":true}' WHERE id='40000000-0000-0000-0000-000000000002';
SELECT public.admissao_submit('20000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000002','walkin');
DO $$ BEGIN
 BEGIN
  PERFORM public.admissao_approve('20000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000002','self revised');
  RAISE EXCEPTION 'EDITOR_APPROVAL_ALLOWED';
 EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM NOT LIKE '%SOD_SELF_APPROVAL' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
SELECT set_config('fixture.actor','10000000-0000-0000-0000-000000000001',true);
SET ROLE authenticated;
DO $$ BEGIN
 BEGIN
  PERFORM public.admissao_approve('20000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000002','original maker');
  RAISE EXCEPTION 'ORIGINAL_MAKER_APPROVAL_ALLOWED';
 EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM NOT LIKE '%SOD_SELF_APPROVAL' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
SELECT set_config('fixture.actor','',true);
-- Unauthenticated public insert is not a verified actor. Editing it later
-- must not invent a maker and permit a purported independent approval.
INSERT INTO public.candidaturas(id,escola_id,status,curso_id,ano_letivo,source,dados_candidato)
VALUES('40000000-0000-0000-0000-000000000003','20000000-0000-0000-0000-000000000001','submetida','30000000-0000-0000-0000-000000000003',2026,'online','{}');
SELECT set_config('fixture.actor','10000000-0000-0000-0000-000000000003',true);
SET ROLE authenticated;
UPDATE public.candidaturas SET dados_candidato='{"reviewed":true}' WHERE id='40000000-0000-0000-0000-000000000003';
DO $$ BEGIN
 BEGIN
  PERFORM public.admissao_approve('20000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000003','unknown');
  RAISE EXCEPTION 'UNKNOWN_ORIGIN_APPROVAL_ALLOWED';
 EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM NOT LIKE '%SOD_PROVENANCE_UNVERIFIED' THEN RAISE; END IF; END;
END $$;
SELECT public.admissao_approve('20000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000002','third identity approval');
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM public.candidaturas WHERE status='aguardando_pagamento')<>2 THEN RAISE EXCEPTION 'INDEPENDENT_APPROVAL_FAILED'; END IF;
 IF (SELECT cardinality(approval_maker_ids) FROM public.candidaturas WHERE id='40000000-0000-0000-0000-000000000002')<>2 THEN RAISE EXCEPTION 'MAKER_SET_WRONG'; END IF;
 IF (SELECT approval_maker_ids FROM public.candidaturas WHERE id='40000000-0000-0000-0000-000000000003') IS NOT NULL THEN RAISE EXCEPTION 'UNKNOWN_ORIGIN_LAUNDERED'; END IF;
END $$;
ROLLBACK;
SELECT 'PASS admission separation: canonical approval, finalization rollback, authorship, independent checker and unknown origin' AS result;
