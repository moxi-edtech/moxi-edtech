-- Execute only against an isolated, current schema after the CRM intake migration.
-- Required fixture: an authorized super-admin UUID in psql variable crm_admin_id.
\set ON_ERROR_STOP on
BEGIN;
INSERT INTO public.crm_leads(id,nome_escola) VALUES('10000000-0000-0000-0000-000000000546','CRM intake isolated fixture');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', :'crm_admin_id', true);
DO $$
DECLARE lid uuid:='10000000-0000-0000-0000-000000000546'; rid uuid; stamp timestamptz; terms jsonb;
BEGIN
 SELECT updated_at INTO stamp FROM public.crm_leads WHERE id=lid;
 rid:=(public.crm_commercial_command(lid,stamp,'prepare_intake','{}')->>'id')::uuid;
 IF rid IS NULL OR (public.crm_commercial_command(lid,stamp,'prepare_intake','{}')->>'id')::uuid IS DISTINCT FROM rid THEN
   RAISE EXCEPTION 'intake preparation must be idempotent';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.crm_leads WHERE id=lid AND onboarding_request_id=rid AND converted_at IS NULL AND etapa<>'ganho') THEN
   RAISE EXCEPTION 'intake preparation changed commercial state';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.onboarding_requests WHERE id=rid AND crm_lead_id=lid AND crm_intake_only AND status='pendente' AND escola_id IS NULL AND condicoes_publicadas IS NULL AND tracking_token IS NOT NULL) THEN
   RAISE EXCEPTION 'intake request is not safely isolated';
 END IF;
 BEGIN
   PERFORM public.provisionar_escola_from_onboarding(rid,'10000000-0000-0000-0000-000000000999'::uuid,NULL::uuid);
   RAISE EXCEPTION 'intake provision accepted';
 EXCEPTION WHEN check_violation THEN
   IF SQLERRM <> 'ONBOARDING_COMMERCIAL_ACTIVATION_REQUIRED' THEN RAISE; END IF;
 END;
 BEGIN
   PERFORM public.create_and_provision_escola_from_onboarding(rid,'CRM blocked fixture',NULL,NULL,NULL,NULL,NULL,NULL,NULL);
   RAISE EXCEPTION 'intake create and provision accepted';
 EXCEPTION WHEN check_violation THEN
   IF SQLERRM <> 'ONBOARDING_COMMERCIAL_ACTIVATION_REQUIRED' THEN RAISE; END IF;
 END;
 SELECT updated_at INTO stamp FROM public.crm_leads WHERE id=lid;
 BEGIN
   PERFORM public.crm_commercial_command(lid,stamp,'convert','{}');
   RAISE EXCEPTION 'unaccepted commercial activation succeeded';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 terms:='{"nome_escola":"CRM intake isolated fixture","nome_contacto":"Director","telefone":"123","email":"director@test.invalid","segmento":"privada","alunos_estimados":500,"plano_estimado":"profissional","trial_days":0,"taxa_ativacao":0,"taxa_ativacao_original":50000,"mensalidade_kz":null,"commercial_status":"rascunho","etapa":"contacto","motivo_perda":"","curriculum_preset":"","niveis_ensino":[],"contacto_secretaria":null,"contacto_financeiro":null,"contacto_pedagogico":null}';
 PERFORM public.crm_commercial_command(lid,stamp,'save',terms);
 IF NOT EXISTS(SELECT 1 FROM public.crm_leads WHERE id=lid AND taxa_ativacao=0 AND taxa_ativacao_original=50000 AND mensalidade_kz IS NULL AND trial_days=0) THEN
   RAISE EXCEPTION 'financial draft invariants not preserved';
 END IF;
 SELECT updated_at INTO stamp FROM public.crm_leads WHERE id=lid;
 BEGIN
   PERFORM public.crm_commercial_command(lid,stamp,'record_payment',jsonb_build_object('kind','activacao','amount_kz',50000,'paid_on',(clock_timestamp() AT TIME ZONE 'Africa/Luanda')::date,'reference','draft-waived-activation'));
   RAISE EXCEPTION 'payment of waived activation accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN
   PERFORM public.crm_commercial_command(lid,stamp,'save',terms||'{"etapa":"ganho","commercial_status":"aceite_comercial"}');
   RAISE EXCEPTION 'agreement without monthly price accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 PERFORM public.crm_commercial_command(lid,stamp,'save',terms||'{"etapa":"ganho","commercial_status":"aceite_comercial","mensalidade_kz":40000}');
 SELECT updated_at INTO stamp FROM public.crm_leads WHERE id=lid;
 IF (public.crm_commercial_command(lid,stamp,'convert','{}')->>'id')::uuid IS DISTINCT FROM rid THEN
   RAISE EXCEPTION 'conversion did not reuse the intake request';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.onboarding_requests WHERE id=rid AND NOT crm_intake_only AND escola_id IS NULL AND financeiro->>'taxa_ativacao_original'='50000' AND financeiro->>'taxa_ativacao'='0' AND financeiro->>'trial_days'='0' AND financeiro->>'mensalidade_kz'='40000') THEN
   RAISE EXCEPTION 'conversion did not preserve terms or created a school';
 END IF;
 IF (SELECT count(*) FROM public.onboarding_requests WHERE crm_lead_id=lid)<>1 THEN
   RAISE EXCEPTION 'duplicate request';
 END IF;
END$$;
RESET ROLE;
ROLLBACK;
