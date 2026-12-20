-- Run in the deployment database BEFORE opening a write transaction.
-- A mismatch requires explicit reconciliation, never replay of v1 candidates.
DO $check$
DECLARE x record; actual text;
BEGIN
  FOR x IN SELECT * FROM (VALUES
    ('public.resolve_regime_academico(uuid)','9f1c2c9fec9b7ffac837edd65e35f549'),
    ('public.resolve_regime_academico_atributos(text,integer,integer,integer,text,text,text)','78ed8c5d8e9b744c22f4e62b6808cdc0'),
    ('internal.raa_technical_preset_descriptor_v1(text,text,integer)','7f59384143cd5a728fd9f954fdb3d909'),
    ('internal.klasse_raw_resolve_raa_progression_for_matricula(uuid,uuid)','6211091efb8ff1cbc3daa1116b5666af'),
    ('internal.klasse_raw_resolve_raa_decreto_for_matricula(uuid,uuid)','3d99f38e435c28a8cc5a9ff561beec9c'),
    ('internal.klasse_raw_resolve_estado_resultado_academico_base(uuid,uuid)','f9f73acfcfcc05f9f30657fe91be7a54'),
    ('internal.raa_prepare_stage_v1(uuid,uuid,uuid,uuid)','1d9f1f242f910eb5d3401acd039b794f'),
    ('internal.raa_publish_pap_act_v1(uuid,uuid,uuid,uuid,text,text,text,date,text,numeric)','21735df72dc898772cee6cf68d9b2299')
  ) AS baseline(signature,digest)
  LOOP
    SELECT md5(pg_get_functiondef(to_regprocedure(x.signature))) INTO actual;
    IF actual IS DISTINCT FROM x.digest THEN
      RAISE EXCEPTION 'Reconcile installed contract % before applying: expected %, observed %',x.signature,x.digest,coalesce(actual,'missing');
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
    WHERE conrelid='public.exame_sessoes'::regclass AND conname='raa_pap_activation_gate_v1'
      AND convalidated AND pg_get_constraintdef(oid) LIKE '%tipo <> ''pap''%')
    OR NOT EXISTS (SELECT 1 FROM pg_constraint
    WHERE conrelid='public.exame_resultados'::regclass AND conname='raa_pap_result_activation_gate_v1'
      AND convalidated AND pg_get_constraintdef(oid) LIKE '%NOT alvo_pap%')
  THEN RAISE EXCEPTION 'Expected PAP activation gates missing or changed'; END IF;
END
$check$;
