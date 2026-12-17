-- Disposable PostgreSQL 17: no production data or replay.
\set ON_ERROR_STOP on
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role;
CREATE SCHEMA auth;
CREATE SCHEMA klasse_private;
GRANT USAGE ON SCHEMA auth,klasse_private TO authenticated;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT '10000000-0000-4000-8000-000000000099'::uuid$$;
CREATE FUNCTION klasse_private.crm_admin() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT current_setting('fixture.admin',true)='true'$$;
CREATE FUNCTION public.check_public_rate_limit(text,text,int,int,int) RETURNS jsonb LANGUAGE sql AS $$SELECT jsonb_build_object('allowed',coalesce(current_setting('fixture.limited',true),'')<>'true')$$;
CREATE TABLE public.crm_leads(id uuid PRIMARY KEY,onboarding_request_id uuid,archived_at timestamptz);
CREATE TABLE public.onboarding_requests(id uuid PRIMARY KEY,crm_lead_id uuid,status text,tracking_token text UNIQUE);
CREATE TABLE public.onboarding_doubts(id uuid PRIMARY KEY,onboarding_id uuid,sender_type text NOT NULL,sender_name text,message text,created_at timestamptz DEFAULT now());
ALTER TABLE public.onboarding_doubts ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.crm_leads,public.onboarding_requests,public.onboarding_doubts TO authenticated;
CREATE POLICY admin_read ON public.onboarding_doubts FOR SELECT TO authenticated USING(klasse_private.crm_admin() IS TRUE);
\ir ../../migrations/20280125000200_crm_message_read_receipts.sql
INSERT INTO public.crm_leads VALUES
 ('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',NULL),
 ('10000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000002',NULL);
INSERT INTO public.onboarding_requests VALUES
 ('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','pendente','AAAA-BBBB-CCCC'),
 ('20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002','pendente','DDDD-EEEE-FFFF'),
 ('20000000-0000-4000-8000-000000000003',NULL,'cancelado','GGGG-HHHH-IIII');
INSERT INTO public.onboarding_doubts VALUES
 ('30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','escola','School A','From school',now(),NULL,NULL),
 ('30000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000001','classe','Internal identity','From KLASSE',now(),NULL,NULL),
 ('30000000-0000-4000-8000-000000000003','20000000-0000-4000-8000-000000000002','klasse','Internal identity','Other school',now(),NULL,NULL);
DO $$BEGIN
 IF has_function_privilege('anon','public.crm_admin_message_inbox(uuid,uuid[])','EXECUTE') OR has_function_privilege('authenticated','public.crm_school_message_inbox(text,uuid[])','EXECUTE') OR has_function_privilege('authenticated','klasse_private.crm_message_inbox(uuid,boolean,uuid[])','EXECUTE') OR has_table_privilege('authenticated','public.onboarding_doubts','UPDATE') THEN RAISE EXCEPTION 'unsafe grants'; END IF;
END$$;
SET ROLE service_role;
DO $$DECLARE p jsonb; BEGIN
 p:=public.crm_school_message_inbox('aaaa-bbbb-cccc');
 IF p->>'unread'<>'1' OR p::text LIKE '%Other school%' OR p::text LIKE '%Internal identity%' THEN RAISE EXCEPTION 'school inbox leak or incorrect count: %',p; END IF;
 p:=public.crm_school_message_inbox('AAAA-BBBB-CCCC',ARRAY['30000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000003']::uuid[]);
 IF p->>'unread'<>'1' THEN RAISE EXCEPTION 'own or foreign message marked'; END IF;
 p:=public.crm_school_message_inbox('AAAA-BBBB-CCCC',ARRAY['30000000-0000-4000-8000-000000000002']::uuid[]);
 IF p->>'unread'<>'0' THEN RAISE EXCEPTION 'read receipt missing'; END IF;
 IF public.crm_school_message_inbox('DDDD-EEEE-FFFF')->>'unread'<>'1' THEN RAISE EXCEPTION 'cross-school mutation'; END IF;
 BEGIN PERFORM public.crm_school_message_inbox('GGGG-HHHH-IIII'); RAISE EXCEPTION 'cancelled accessible'; EXCEPTION WHEN no_data_found THEN NULL; END;
 PERFORM set_config('fixture.limited','true',false);
 BEGIN PERFORM public.crm_school_message_inbox('AAAA-BBBB-CCCC'); RAISE EXCEPTION 'rate bypass'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'rate limited' THEN RAISE; END IF; END;
 PERFORM set_config('fixture.limited','false',false);
END$$;
RESET ROLE;
SET ROLE authenticated;
DO $$BEGIN
 BEGIN PERFORM public.crm_admin_message_inbox('20000000-0000-4000-8000-000000000001'); RAISE EXCEPTION 'non-admin allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.crm_unread_school_message_counts(ARRAY[]::uuid[]); RAISE EXCEPTION 'non-admin count'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END$$;
SELECT set_config('fixture.admin','true',false);
DO $$DECLARE p jsonb; a uuid:='20000000-0000-4000-8000-000000000001'; l uuid:='10000000-0000-4000-8000-000000000001'; BEGIN
 IF (SELECT unread_messages FROM public.crm_unread_school_message_counts(ARRAY[l]))<>1 THEN RAISE EXCEPTION 'kanban count missing'; END IF;
 p:=public.crm_admin_message_inbox(a,ARRAY['30000000-0000-4000-8000-000000000002']::uuid[]);
 IF p->>'unread'<>'1' THEN RAISE EXCEPTION 'sender message marked'; END IF;
 p:=public.crm_admin_message_inbox(a,ARRAY['30000000-0000-4000-8000-000000000001']::uuid[]);
 IF p->>'unread'<>'0' OR (SELECT unread_messages FROM public.crm_unread_school_message_counts(ARRAY[l]))<>0 THEN RAISE EXCEPTION 'read state not synchronized'; END IF;
 PERFORM public.crm_admin_message_inbox(a,ARRAY['30000000-0000-4000-8000-000000000001']::uuid[]);
END$$;
RESET ROLE;
-- More than 100 unread messages: first page contains oldest unread; exact marking leaves new arrivals unread.
INSERT INTO public.onboarding_doubts(id,onboarding_id,sender_type,sender_name,message,created_at)
SELECT gen_random_uuid(),'20000000-0000-4000-8000-000000000001','escola','School A','Message '||i,now()+i*interval '1 second' FROM generate_series(1,101) i;
SET ROLE authenticated;
DO $$DECLARE p jsonb; ids uuid[]; a uuid:='20000000-0000-4000-8000-000000000001'; BEGIN
 p:=public.crm_admin_message_inbox(a); IF p->>'unread'<>'101' OR jsonb_array_length(p->'messages')<>100 THEN RAISE EXCEPTION 'bounded pagination'; END IF;
 SELECT array_agg((v->>'id')::uuid) INTO ids FROM jsonb_array_elements(p->'messages') v WHERE v->>'unread'='true';
 p:=public.crm_admin_message_inbox(a,ids); IF p->>'unread'<>'1' OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p->'messages') v WHERE v->>'unread'='true' AND v->>'message'='Message 101') THEN RAISE EXCEPTION 'new message lost'; END IF;
END$$;
RESET ROLE;
SELECT 'CRM message receipts contract passed' AS result;
