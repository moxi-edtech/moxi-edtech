\set ON_ERROR_STOP on
BEGIN;
INSERT INTO klasse_identity.domain_transition(school_id,domain,mode,sod_required) VALUES('00000000-0000-4000-8000-000000000a11','finance','shadow',true);
SELECT set_config('request.jwt.claims','{"escola_id":"00000000-0000-4000-8000-000000000a11"}',true);
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000a14',true);
-- Create the same real review scenario used by the original installed fixture.
UPDATE pagamentos SET evidence_url='alternate-proof',created_by='00000000-0000-4000-8000-000000000a14'
WHERE id='00000000-0000-4000-8000-000000000a37';
-- Exercise the installed service-intent materializer, not a synthetic insert.
CREATE TRIGGER fixture_materialize_intent AFTER INSERT OR UPDATE ON public.pagamento_intents
FOR EACH ROW EXECUTE FUNCTION public.financeiro_materialize_intent_payment();
UPDATE pagamento_intents SET evidence_url='alternate-service-proof',created_by='00000000-0000-4000-8000-000000000a14'
WHERE id='00000000-0000-4000-8000-000000000a31';
SET ROLE authenticated;
DO $$ DECLARE s uuid:='00000000-0000-4000-8000-000000000a11'; p uuid:='00000000-0000-4000-8000-000000000a37'; m uuid:='00000000-0000-4000-8000-000000000a36'; BEGIN
 BEGIN
  PERFORM public.financeiro_settle_pagamento(s,p,'{}');
  RAISE EXCEPTION 'ALTERNATE_SELF_SETTLED';
 EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM NOT LIKE '%SOD_SELF_APPROVAL' THEN RAISE; END IF; END;
 BEGIN
  PERFORM public.registrar_pagamento(m,'cash','bypass',200,NULL);
  RAISE EXCEPTION 'COMPAT_DUPLICATE_SETTLED';
 EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE '%SOD_PENDING_REVIEW_EXISTS' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
-- Direct proof-bearing settled insert without a reviewed parent cannot pass.
DO $$ BEGIN
 BEGIN
  INSERT INTO public.pagamentos(escola_id,aluno_id,valor_pago,metodo,status,evidence_url,created_by)
  VALUES('00000000-0000-4000-8000-000000000a11','00000000-0000-4000-8000-000000000a12',100,'transfer','settled','invented-proof','00000000-0000-4000-8000-000000000a14');
  RAISE EXCEPTION 'DIRECT_PROOF_SETTLED';
 EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE '%SOD_PROOF_REVIEW_REQUIRED' THEN RAISE; END IF; END;
END $$;
-- Different authorized checker. Revoked session must still fail.
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000a99',true);
SET ROLE authenticated;
SELECT set_config('fixture.session','revoked',true);
DO $$ BEGIN
 BEGIN
  PERFORM public.financeiro_settle_pagamento('00000000-0000-4000-8000-000000000a11','00000000-0000-4000-8000-000000000a37','{}');
  RAISE EXCEPTION 'REVOKED_CHECKER_SETTLED';
 EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM NOT LIKE '%SOD_PROVENANCE_UNVERIFIED' THEN RAISE; END IF; END;
END $$;
SELECT set_config('fixture.session','live',true);
SELECT (public.financeiro_settle_pagamento('00000000-0000-4000-8000-000000000a11','00000000-0000-4000-8000-000000000a37','{}')).status;
SELECT public.validar_pagamento('00000000-0000-4000-8000-000000000a31',true,NULL);
RESET ROLE;
DO $$ BEGIN
 IF (SELECT approval_checker_id FROM public.pagamentos WHERE id='00000000-0000-4000-8000-000000000a37') IS DISTINCT FROM '00000000-0000-4000-8000-000000000a99'::uuid THEN RAISE EXCEPTION 'CHECKER_NOT_PERSISTED'; END IF;
 IF (SELECT count(*) FROM public.pagamentos WHERE pagamento_intent_id='00000000-0000-4000-8000-000000000a31' AND status='settled'
 AND approval_checker_id='00000000-0000-4000-8000-000000000a99' AND settled_by=approval_checker_id
 AND '00000000-0000-4000-8000-000000000a14'::uuid=ANY(approval_maker_ids))<>1 THEN RAISE EXCEPTION 'MATERIALIZED_PROVENANCE_FAILED'; END IF;
END $$;
ROLLBACK;
SELECT 'PASS alternative finance writers: self settlement, duplicate obligation, direct proof, live checker, exact materialization' AS result;
