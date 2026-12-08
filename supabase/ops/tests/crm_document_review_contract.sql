-- Disposable PostgreSQL 17 fixture: document review, rollback, authorization and page counts.
\set ON_ERROR_STOP on
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE SCHEMA auth;
CREATE SCHEMA klasse_private;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT '10000000-0000-4000-8000-000000000099'::uuid$$;
CREATE FUNCTION klasse_private.crm_admin() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT current_setting('fixture.admin',true)='true'$$;
GRANT USAGE ON SCHEMA klasse_private TO authenticated;
GRANT EXECUTE ON FUNCTION klasse_private.crm_admin() TO authenticated;
CREATE TABLE public.crm_leads(id uuid PRIMARY KEY,onboarding_request_id uuid,archived_at timestamptz);
CREATE TABLE public.onboarding_requests(id uuid PRIMARY KEY,crm_lead_id uuid,status text,created_at timestamptz DEFAULT now());
CREATE TABLE public.onboarding_steps(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),onboarding_id uuid,step_code text,status text,started_at timestamptz,completed_at timestamptz,updated_at timestamptz,updated_by uuid);
CREATE TABLE public.onboarding_uploads(id uuid PRIMARY KEY,onboarding_id uuid,step_code text,status text,created_by text,intake_category text,rejection_reason text,created_at timestamptz,updated_at timestamptz,updated_by uuid);
CREATE TABLE public.audit_logs(user_id uuid,acao text,entity text,entity_id text,details jsonb);
CREATE TABLE public.workflow_sync_fixture(onboarding_id uuid);
CREATE FUNCTION public.sync_onboarding_workflow_state(p_id uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 IF current_setting('fixture.sync_fail',true)='true' THEN RAISE EXCEPTION 'fixture sync failure'; END IF;
 INSERT INTO public.workflow_sync_fixture VALUES(p_id);
END; $$;
GRANT SELECT ON public.crm_leads,public.onboarding_requests,public.onboarding_uploads,public.onboarding_steps,public.audit_logs,public.workflow_sync_fixture TO authenticated;
\ir ../../migrations/20280125000100_crm_document_review.sql
INSERT INTO public.crm_leads VALUES
 ('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',NULL),
 ('10000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000002',NULL),
 ('10000000-0000-4000-8000-000000000003','20000000-0000-4000-8000-000000000003',now());
INSERT INTO public.onboarding_requests(id,crm_lead_id,status) VALUES
 ('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','pendente'),
 ('20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002','pendente'),
 ('20000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000003','pendente');
INSERT INTO public.onboarding_steps(onboarding_id,step_code,status) VALUES
 ('20000000-0000-4000-8000-000000000001','planilhas','em_progresso'),
 ('20000000-0000-4000-8000-000000000002','planilhas','pendente');
INSERT INTO public.onboarding_uploads(id,onboarding_id,step_code,status,created_by,intake_category,created_at,updated_at) VALUES
 ('30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','planilhas','pendente','escola','alunos','2026-12-01','2026-12-01'),
 ('30000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000001','planilhas','aprovado','escola','horarios','2026-12-01','2026-12-01'),
 ('30000000-0000-4000-8000-000000000003','20000000-0000-4000-8000-000000000002','planilhas','pendente','escola','alunos','2026-12-01','2026-12-01'),
 ('30000000-0000-4000-8000-000000000004','20000000-0000-4000-8000-000000000003','planilhas','pendente','escola','alunos','2026-12-01','2026-12-01');
DO $$BEGIN
 IF has_function_privilege('anon','public.crm_review_school_document(uuid,uuid,timestamptz,text,text)','EXECUTE') OR has_function_privilege('anon','public.crm_pending_school_document_counts(uuid[])','EXECUTE') THEN RAISE EXCEPTION 'anonymous execution'; END IF;
END$$;
SET ROLE authenticated;
DO $$BEGIN
 BEGIN PERFORM public.crm_pending_school_document_counts(ARRAY[]::uuid[]); RAISE EXCEPTION 'missing admin claim accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.crm_review_school_document('30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','2026-12-01','aprovado',NULL); RAISE EXCEPTION 'missing admin claim accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END$$;
SELECT set_config('fixture.admin','true',false);
DO $$DECLARE a uuid:='20000000-0000-4000-8000-000000000001'; b uuid:='20000000-0000-4000-8000-000000000002'; u uuid:='30000000-0000-4000-8000-000000000001'; l uuid:='10000000-0000-4000-8000-000000000001'; t timestamptz:='2026-12-01'; p jsonb;
BEGIN
 IF (SELECT pending_documents FROM public.crm_pending_school_document_counts(ARRAY[l]))<>1 THEN RAISE EXCEPTION 'incorrect pending count'; END IF;
 BEGIN PERFORM public.crm_review_school_document(u,b,t,'aprovado',NULL); RAISE EXCEPTION 'cross request accepted'; EXCEPTION WHEN no_data_found THEN NULL; END;
 BEGIN PERFORM public.crm_review_school_document(u,a,t-interval '1 day','aprovado',NULL); RAISE EXCEPTION 'stale stamp accepted'; EXCEPTION WHEN serialization_failure THEN NULL; END;
 BEGIN PERFORM public.crm_review_school_document(u,a,t,'rejeitado',' '); RAISE EXCEPTION 'empty reason accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.crm_review_school_document('30000000-0000-4000-8000-000000000004','20000000-0000-4000-8000-000000000003',t,'aprovado',NULL); RAISE EXCEPTION 'archived lead accepted'; EXCEPTION WHEN serialization_failure THEN NULL; END;
 PERFORM set_config('fixture.sync_fail','true',false);
 BEGIN PERFORM public.crm_review_school_document(u,a,t,'aprovado',NULL); RAISE EXCEPTION 'workflow failure ignored'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'fixture sync failure' THEN RAISE; END IF; END;
 IF (SELECT status FROM public.onboarding_uploads WHERE id=u)<>'pendente' OR (SELECT status FROM public.onboarding_steps WHERE onboarding_id=a)<>'em_progresso' OR EXISTS(SELECT 1 FROM public.audit_logs) THEN RAISE EXCEPTION 'partial commit'; END IF;
 PERFORM set_config('fixture.sync_fail','false',false);
 p:=public.crm_review_school_document(u,a,t,'rejeitado','Corrigir NIF');
 IF p->>'status'<>'rejeitado' OR (SELECT rejection_reason FROM public.onboarding_uploads WHERE id=u)<>'Corrigir NIF' OR (SELECT status FROM public.onboarding_steps WHERE onboarding_id=a)<>'em_progresso' THEN RAISE EXCEPTION 'correction missing or step falsely completed'; END IF;
 IF (SELECT pending_documents FROM public.crm_pending_school_document_counts(ARRAY[l]))<>0 THEN RAISE EXCEPTION 'review did not clear pending indicator'; END IF;
 p:=public.crm_review_school_document(u,a,t,'rejeitado','Corrigir NIF');
 IF p->>'idempotent'<>'true' OR (SELECT count(*) FROM public.audit_logs)<>1 THEN RAISE EXCEPTION 'duplicate review'; END IF;
 BEGIN PERFORM public.crm_review_school_document('30000000-0000-4000-8000-000000000002',a,t,'rejeitado','Revoke approved'); RAISE EXCEPTION 'approved document reversed'; EXCEPTION WHEN serialization_failure THEN NULL; END;
END$$;
RESET ROLE;
INSERT INTO public.onboarding_uploads(id,onboarding_id,step_code,status,created_by,intake_category,created_at,updated_at) VALUES
 ('30000000-0000-4000-8000-000000000005','20000000-0000-4000-8000-000000000001','planilhas','pendente','escola','alunos','2026-12-02','2026-12-02');
SET ROLE authenticated;
DO $$DECLARE a uuid:='20000000-0000-4000-8000-000000000001'; u uuid:='30000000-0000-4000-8000-000000000005';
BEGIN
 PERFORM public.crm_review_school_document(u,a,'2026-12-02','aprovado',NULL);
 IF (SELECT status FROM public.onboarding_steps WHERE onboarding_id=a)<>'concluido' OR (SELECT status FROM public.onboarding_uploads WHERE id='30000000-0000-4000-8000-000000000001')<>'rejeitado' THEN RAISE EXCEPTION 'new approved version did not resolve step or erased history'; END IF;
 IF (SELECT count(*) FROM public.workflow_sync_fixture)<>2 THEN RAISE EXCEPTION 'workflow sync count'; END IF;
END$$;
RESET ROLE;
SELECT 'CRM document review contract passed' AS result;
