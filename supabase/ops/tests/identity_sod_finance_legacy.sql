\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('request.jwt.claims','{"escola_id":"00000000-0000-4000-8000-000000000a11"}',true);
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000a14',true);
UPDATE pagamentos SET evidence_url='legacy-own-proof',created_by='00000000-0000-4000-8000-000000000a14'
 WHERE id='00000000-0000-4000-8000-000000000a37';
SET ROLE authenticated;
SELECT public.validar_pagamento('00000000-0000-4000-8000-000000000a37',true,NULL);
RESET ROLE;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.pagamentos WHERE id='00000000-0000-4000-8000-000000000a37' AND status='settled' AND approval_maker_ids IS NULL AND approval_checker_id IS NULL)
 THEN RAISE EXCEPTION 'LEGACY_FINANCE_REGRESSION'; END IF;
 BEGIN
  UPDATE public.pagamentos SET approval_maker_ids=ARRAY['00000000-0000-4000-8000-000000000a14'::uuid] WHERE id='00000000-0000-4000-8000-000000000a37';
  RAISE EXCEPTION 'LEGACY_PROVENANCE_SPOOFED';
 EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM NOT LIKE '%SOD_PROVENANCE_IMMUTABLE' THEN RAISE; END IF; END;
END $$;
ROLLBACK;
SELECT 'PASS unactivated finance: existing validation remains functional; provenance cannot be forged' AS result;
