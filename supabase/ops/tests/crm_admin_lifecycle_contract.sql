\set ON_ERROR_STOP on
-- The earlier canonical commercial fixture and migration are loaded by the runner.
CREATE TABLE public.crm_commercial_proposals(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),crm_lead_id uuid NOT NULL REFERENCES public.crm_leads(id),status text,plano_estimado text,alunos_estimados integer,trial_days integer,taxa_ativacao integer,mensalidade_kz integer,proposal_file_path text,proposal_file_name text,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now());
INSERT INTO public.crm_commercial_proposals(crm_lead_id,status,plano_estimado,mensalidade_kz,proposal_file_name)
VALUES('10000000-0000-0000-0000-000000000001','proposta_enviada','profissional',35000,'proposta-anterior.pdf');
\ir ../../migrations/20280123000000_crm_admin_lifecycle_and_proposal_history.sql
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
DO $$DECLARE lid uuid:='10000000-0000-0000-0000-000000000001'; expected timestamptz; rid uuid;
BEGIN
 SELECT updated_at,onboarding_request_id INTO expected,rid FROM public.crm_leads WHERE id=lid;
 IF (SELECT count(*) FROM public.crm_proposal_versions WHERE crm_lead_id=lid)<>2 THEN RAISE EXCEPTION 'proposal preservation'; END IF;
 PERFORM public.crm_commercial_command(lid,expected,'follow_up','{"proxima_acao":"Recolher dados","proxima_acao_data":"2026-12-09T19:27:00+01:00","internal_owner_id":null}');
 IF NOT EXISTS(SELECT 1 FROM public.crm_leads WHERE id=lid AND proxima_acao='Recolher dados' AND proxima_acao_data='2026-12-09T18:27:00Z'::timestamptz AND onboarding_request_id=rid) THEN RAISE EXCEPTION 'follow-up not saved'; END IF;
 IF (SELECT count(*) FROM public.crm_proposal_versions WHERE crm_lead_id=lid)<>2 THEN RAISE EXCEPTION 'unexpected proposal revision'; END IF;
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(public.crm_commercial_history(lid)) h WHERE h->>'acao'='CRM_LEAD_FOLLOW_UP_UPDATED' AND h->>'notes'='Recolher dados') THEN RAISE EXCEPTION 'follow-up audit missing'; END IF;
 BEGIN PERFORM public.crm_commercial_command(lid,(SELECT updated_at FROM public.crm_leads WHERE id=lid),'follow_up','{"proxima_acao":"","proxima_acao_data":"2026-12-09T19:27:00+01:00","internal_owner_id":null}'); RAISE EXCEPTION 'invalid deadline accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 PERFORM public.crm_commercial_command(lid,(SELECT updated_at FROM public.crm_leads WHERE id=lid),'record_payment','{"kind":"mensalidade","amount_kz":40000,"paid_on":"2026-01-01","reference":"QA-RECEIPT-1"}');
 IF NOT EXISTS(SELECT 1 FROM public.crm_payment_confirmations WHERE crm_lead_id=lid AND amount_kz=40000 AND voided_at IS NULL) THEN RAISE EXCEPTION 'commercial confirmation'; END IF;
 BEGIN PERFORM public.crm_commercial_command(lid,(SELECT updated_at FROM public.crm_leads WHERE id=lid),'record_payment','{"kind":"mensalidade","amount_kz":40000,"paid_on":"2026-01-01","reference":"QA-RECEIPT-1"}'); RAISE EXCEPTION 'duplicate receipt'; EXCEPTION WHEN unique_violation THEN NULL; END;
 PERFORM public.crm_commercial_command(lid,(SELECT updated_at FROM public.crm_leads WHERE id=lid),'void_payment',jsonb_build_object('id',(SELECT id FROM public.crm_payment_confirmations WHERE crm_lead_id=lid),'reason','Duplicate test entry'));
 IF NOT EXISTS(SELECT 1 FROM public.crm_payment_confirmations WHERE crm_lead_id=lid AND voided_at IS NOT NULL) THEN RAISE EXCEPTION 'void missing'; END IF;
 SELECT updated_at INTO expected FROM public.crm_leads WHERE id=lid;
 PERFORM public.crm_archive_lead(lid,expected,true);
 IF NOT EXISTS(SELECT 1 FROM public.crm_leads WHERE id=lid AND archived_at IS NOT NULL AND onboarding_request_id=rid) THEN RAISE EXCEPTION 'archive state or link'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.onboarding_requests WHERE id=rid AND crm_lead_id=lid) THEN RAISE EXCEPTION 'reverse link'; END IF;
 BEGIN PERFORM public.crm_commercial_command(lid,(SELECT updated_at FROM public.crm_leads WHERE id=lid),'note','{"notes":"Archive"}'); RAISE EXCEPTION 'archived edit'; EXCEPTION WHEN serialization_failure THEN NULL; END;
 BEGIN PERFORM public.crm_commercial_command(lid,(SELECT updated_at FROM public.crm_leads WHERE id=lid),'follow_up','{"proxima_acao":"Archived","proxima_acao_data":null,"internal_owner_id":null}'); RAISE EXCEPTION 'archived follow-up accepted'; EXCEPTION WHEN serialization_failure THEN NULL; END;
 PERFORM public.crm_archive_lead(lid,(SELECT updated_at FROM public.crm_leads WHERE id=lid),false);
 IF NOT EXISTS(SELECT 1 FROM public.crm_leads WHERE id=lid AND archived_at IS NULL AND onboarding_request_id=rid) THEN RAISE EXCEPTION 'restore state'; END IF;
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(public.crm_commercial_history(lid)) h WHERE h->>'acao'='CRM_LEAD_RESTORED') THEN RAISE EXCEPTION 'restore audit'; END IF;
END$$;
RESET ROLE;
UPDATE public.crm_internal_members SET ativo=true WHERE user_id='00000000-0000-0000-0000-000000000002';
INSERT INTO public.crm_leads(id,nome_escola,internal_owner_id) VALUES('10000000-0000-0000-0000-000000000002','Lifecycle fixture','00000000-0000-0000-0000-000000000002');
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
DO $$DECLARE lid uuid:='10000000-0000-0000-0000-000000000002';
BEGIN
 UPDATE public.crm_leads SET mensalidade_kz=12000 WHERE id=lid;
 IF NOT EXISTS(SELECT 1 FROM public.crm_proposal_versions WHERE crm_lead_id=lid AND snapshot->>'mensalidade_kz'='12000') THEN RAISE EXCEPTION 'revision missing'; END IF;
 PERFORM public.crm_archive_lead(lid,(SELECT updated_at FROM public.crm_leads WHERE id=lid),true);
END$$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
DO $$BEGIN
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(public.crm_internal_staff_list(0)->'leads') l WHERE l->>'id'='10000000-0000-0000-0000-000000000002') THEN RAISE EXCEPTION 'archived lead in staff list'; END IF;
 IF EXISTS(SELECT 1 FROM public.crm_payment_confirmations) THEN RAISE EXCEPTION 'staff payment data visible'; END IF;
 IF EXISTS(SELECT 1 FROM public.crm_proposal_versions) THEN RAISE EXCEPTION 'staff proposals visible'; END IF;
 BEGIN PERFORM public.crm_archive_lead('10000000-0000-0000-0000-000000000002',NULL,false); RAISE EXCEPTION 'staff archive permitted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END$$;
RESET ROLE;
SELECT 'CRM admin lifecycle and proposal history contract passed' AS result;
