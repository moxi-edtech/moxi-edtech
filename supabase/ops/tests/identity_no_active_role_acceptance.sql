-- Disposable PG17 only, after identity_core_fixture.sql and identity_core.sql.
-- Independent of installer and other test fixtures. Never run against hosted data.
BEGIN;
INSERT INTO klasse_identity.membership_state(membership_id,state) SELECT id,'active' FROM public.escola_users;
INSERT INTO klasse_identity.domain_transition(school_id,domain,mode) SELECT id,'academic','shadow' FROM public.escolas;
INSERT INTO klasse_identity.assignments(membership_id,role_code,scope_kind,created_by,operation_id)
VALUES ('00000000-0000-4000-8000-000000000102','director_general','school','00000000-0000-4000-8000-000000000001',gen_random_uuid()),
       ('00000000-0000-4000-8000-000000000202','director_general','school','00000000-0000-4000-8000-000000000001',gen_random_uuid());
DO $$ BEGIN
 IF EXISTS (
 SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE p.prosecdef AND (n.nspname='klasse_identity' OR (n.nspname='public' AND p.proname LIKE 'klasse_identity_%'))
 AND (NOT coalesce(p.proconfig @> ARRAY['search_path=""'],false) OR has_function_privilege('anon',p.oid,'EXECUTE'))
 ) THEN RAISE EXCEPTION 'identity definer has unsafe search_path or anonymous EXECUTE'; END IF;
 IF has_function_privilege('authenticated','klasse_identity.live_member(uuid)','EXECUTE')
 OR has_function_privilege('service_role','public.klasse_identity_preview(uuid,text,uuid,uuid)','EXECUTE')
 OR has_function_privilege('service_role','public.klasse_identity_lifecycle(uuid,uuid,text,uuid,text)','EXECUTE')
 THEN RAISE EXCEPTION 'unexpected private or human endpoint ACL'; END IF;
END $$;
SELECT set_config('test.uid','00000000-0000-4000-8000-000000000002',true),
 set_config('test.sid','00000000-0000-4000-8000-000000000020',true),
 set_config('test.rotation','false',true);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 IF (public.klasse_identity_preview('00000000-0000-4000-8000-000000000100','academic.summary')->>'candidate_allowed')::boolean IS DISTINCT FROM true
 OR (public.klasse_identity_preview('00000000-0000-4000-8000-000000000200','academic.summary')->>'candidate_allowed')::boolean IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'positive control failed'; END IF;
END $$;
RESET ROLE;
-- Deliberately leave valid grants intact to test the membership fence independently
-- of the normal lifecycle writer, which also revokes assignments.
UPDATE klasse_identity.membership_state SET state='suspended' WHERE membership_id='00000000-0000-4000-8000-000000000102';
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM klasse_identity.assignments WHERE membership_id='00000000-0000-4000-8000-000000000102' AND revoked_at IS NULL AND superseded_at IS NULL AND valid_from<=statement_timestamp() AND (valid_until IS NULL OR valid_until>statement_timestamp()))
 THEN RAISE EXCEPTION 'fixture must retain a valid grant'; END IF;
END $$;
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 IF (public.klasse_identity_preview('00000000-0000-4000-8000-000000000100','academic.summary')->>'candidate_allowed')::boolean IS DISTINCT FROM false
 OR (public.klasse_identity_preview('00000000-0000-4000-8000-000000000200','academic.summary')->>'candidate_allowed')::boolean IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'membership suspension did not isolate exactly one school'; END IF;
END $$;
SELECT set_config('test.uid','',true),set_config('test.sid','',true);
DO $$ BEGIN
 IF (public.klasse_identity_preview('00000000-0000-4000-8000-000000000200','academic.summary')->>'candidate_allowed')::boolean IS DISTINCT FROM false
 THEN RAISE EXCEPTION 'sessionless human authorization allowed'; END IF;
END $$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS identity: definer ACL/search_path, suspended membership despite valid grant, other school preserved, no-session denial';
