\set ON_ERROR_STOP on
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA auth;
CREATE SCHEMA klasse_private;
GRANT USAGE ON SCHEMA auth,klasse_private TO authenticated;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT '10000000-0000-4000-8000-000000000099'::uuid$$;
CREATE FUNCTION klasse_private.crm_admin() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT current_setting('fixture.admin',true)='true'$$;
CREATE TABLE public.onboarding_requests(id uuid PRIMARY KEY,crm_lead_id uuid,status text NOT NULL,escola_id uuid,escola_email text);
CREATE TABLE public.crm_leads(id uuid PRIMARY KEY,onboarding_request_id uuid,archived_at timestamptz);
CREATE TABLE public.onboarding_doubts(id uuid DEFAULT gen_random_uuid(),onboarding_id uuid,sender_type text NOT NULL,message text,school_read_at timestamptz,klasse_read_at timestamptz);
CREATE TABLE public.crm_school_intake(onboarding_id uuid,section text,revision int,status text,data jsonb,PRIMARY KEY(onboarding_id,section));
CREATE TABLE public.onboarding_uploads(id uuid DEFAULT gen_random_uuid(),onboarding_id uuid,created_by text,status text,original_name text);
INSERT INTO public.crm_leads VALUES
 ('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',NULL),
 ('10000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000002',NULL),
 ('10000000-0000-4000-8000-000000000003','20000000-0000-4000-8000-000000000003',now());
INSERT INTO public.onboarding_requests VALUES
 ('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','pendente',NULL,'a@example.test'),
 ('20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002','pendente',NULL,'b@example.test'),
 ('20000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000003','pendente',NULL,'archived@example.test'),
 ('20000000-0000-4000-8000-000000000004',NULL,'pendente',NULL,'unlinked@example.test');
-- Existing messages must not trigger historical emails during migration.
INSERT INTO public.onboarding_doubts(onboarding_id,sender_type,message) VALUES('20000000-0000-4000-8000-000000000001','escola','historical');
\ir ../../migrations/20280125000300_crm_email_notifications.sql
DO $$BEGIN
 IF EXISTS(SELECT 1 FROM public.crm_email_notifications) THEN RAISE EXCEPTION 'unexpected historical backfill'; END IF;
 IF has_table_privilege('anon','public.crm_email_notifications','SELECT') OR has_table_privilege('authenticated','public.crm_email_notifications','UPDATE') OR has_function_privilege('authenticated','public.crm_claim_email_notifications(integer)','EXECUTE') OR has_function_privilege('authenticated','klasse_private.crm_enqueue_email(uuid,text,text)','EXECUTE') THEN RAISE EXCEPTION 'unsafe grants'; END IF;
END$$;
BEGIN;
INSERT INTO public.onboarding_doubts(onboarding_id,sender_type,message) VALUES('20000000-0000-4000-8000-000000000001','escola','rollback');
ROLLBACK;
DO $$BEGIN IF EXISTS(SELECT 1 FROM public.crm_email_notifications) THEN RAISE EXCEPTION 'orphaned queue after rollback'; END IF; END$$;
INSERT INTO public.onboarding_doubts(onboarding_id,sender_type,message) VALUES
 ('20000000-0000-4000-8000-000000000001','escola','secret A'),
 ('20000000-0000-4000-8000-000000000001','escola','second'),
 ('20000000-0000-4000-8000-000000000001','klasse','secret reply'),
 ('20000000-0000-4000-8000-000000000002','escola','secret B'),
 ('20000000-0000-4000-8000-000000000003','escola','archived'),
 ('20000000-0000-4000-8000-000000000004','escola','unlinked');
INSERT INTO public.crm_school_intake VALUES('20000000-0000-4000-8000-000000000001','instituicao',1,'pendente','{"escola_email":"unreviewed@example.test"}');
UPDATE public.crm_school_intake SET status='corrigir';
INSERT INTO public.onboarding_uploads(onboarding_id,created_by,status,original_name) VALUES
 ('20000000-0000-4000-8000-000000000001','escola','pendente','private.xls'),
 ('20000000-0000-4000-8000-000000000001','escola','pendente','private.pdf'),
 ('20000000-0000-4000-8000-000000000001','parceiro','pendente','internal.pdf');
UPDATE public.onboarding_uploads SET status='aprovado' WHERE original_name='private.xls';
UPDATE public.onboarding_uploads SET status='rejeitado' WHERE original_name='private.pdf';
UPDATE public.onboarding_doubts SET school_read_at=now(),klasse_read_at=now();
DO $$DECLARE a uuid:='20000000-0000-4000-8000-000000000001'; BEGIN
 IF (SELECT count(*) FROM public.crm_email_notifications)<>3 THEN RAISE EXCEPTION 'grouping/scope invalid'; END IF;
 IF (SELECT kinds FROM public.crm_email_notifications WHERE onboarding_id=a AND recipient_side='klasse')<>ARRAY['document','intake','message'] THEN RAISE EXCEPTION 'missing admin kinds'; END IF;
 IF (SELECT kinds FROM public.crm_email_notifications WHERE onboarding_id=a AND recipient_side='school')<>ARRAY['document_approved','document_correction','intake_correction','message'] THEN RAISE EXCEPTION 'missing school kinds'; END IF;
 IF EXISTS(SELECT 1 FROM public.crm_email_notifications q WHERE to_jsonb(q)::text LIKE '%secret%' OR to_jsonb(q)::text LIKE '%example.test%' OR to_jsonb(q)::text LIKE '%private.xls%') THEN RAISE EXCEPTION 'payload leak'; END IF;
END$$;
SET ROLE authenticated;
DO $$BEGIN
 BEGIN PERFORM public.crm_email_notification_history('20000000-0000-4000-8000-000000000001'); RAISE EXCEPTION 'non-admin history'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END$$;
SELECT set_config('fixture.admin','true',false);
DO $$DECLARE h jsonb; BEGIN
 h:=public.crm_email_notification_history('20000000-0000-4000-8000-000000000001');
 IF jsonb_array_length(h)<>2 OR h::text LIKE '%recipient_hash%' OR h::text LIKE '%locked_by%' THEN RAISE EXCEPTION 'history projection'; END IF;
END$$;
RESET ROLE;
SET ROLE service_role;
DO $$BEGIN IF (SELECT count(*) FROM public.crm_claim_email_notifications(10))<>0 THEN RAISE EXCEPTION 'debounce bypass'; END IF; END$$;
UPDATE public.crm_email_notifications SET next_attempt_at=now()-interval '1 minute';
DO $$DECLARE claimed public.crm_email_notifications%ROWTYPE; old_lock text; BEGIN
 SELECT * INTO claimed FROM public.crm_claim_email_notifications(1);
 IF claimed.status<>'processing' OR claimed.attempts<>1 OR claimed.locked_by IS NULL THEN RAISE EXCEPTION 'invalid claim'; END IF;
 old_lock:=claimed.locked_by;
 IF EXISTS(SELECT 1 FROM public.crm_claim_email_notifications(10) q WHERE q.id=claimed.id) THEN RAISE EXCEPTION 'double claim'; END IF;
 UPDATE public.crm_email_notifications SET locked_at=now()-interval '11 minutes' WHERE id=claimed.id;
 SELECT * INTO claimed FROM public.crm_claim_email_notifications(1);
 IF claimed.attempts<>2 OR claimed.locked_by=old_lock THEN RAISE EXCEPTION 'lease recovery'; END IF;
 UPDATE public.crm_email_notifications SET status='sent' WHERE id=claimed.id AND locked_by=old_lock;
 IF FOUND THEN RAISE EXCEPTION 'stale worker transition'; END IF;
 UPDATE public.crm_email_notifications SET status='failed',created_at=now()-interval '21 hours',locked_at=NULL,locked_by=NULL WHERE id=claimed.id;
 PERFORM public.crm_claim_email_notifications(10);
 IF (SELECT status FROM public.crm_email_notifications WHERE id=claimed.id)<>'dead' THEN RAISE EXCEPTION 'unsafe retry window'; END IF;
END$$;
RESET ROLE;
-- Leave two due notifications for the two-session claim test.
UPDATE public.crm_email_notifications SET status='dead' WHERE status='processing';
INSERT INTO public.onboarding_doubts(onboarding_id,sender_type,message) VALUES
 ('20000000-0000-4000-8000-000000000001','escola','race A'),
 ('20000000-0000-4000-8000-000000000002','escola','race B');
UPDATE public.crm_email_notifications SET next_attempt_at=now()-interval '1 minute' WHERE status='pending';
SELECT 'CRM email notification contract passed' AS result;
