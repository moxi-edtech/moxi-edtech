-- Run after identity_core.sql's synthetic contract. Transaction rolls back all
-- scenarios so the existing concurrent-expiry contract keeps its fixture.
BEGIN;
SELECT set_config('test.uid',public.test_id(1)::text,false),set_config('test.sid',public.test_id(10)::text,false);
SET LOCAL ROLE authenticated;
SELECT public.klasse_identity_lifecycle(public.test_id(100),public.test_id(2),'suspend',public.test_id(2000),'Suspend local membership');
SELECT public.klasse_identity_lifecycle(public.test_id(100),public.test_id(2),'suspend',public.test_id(2000),'Suspend local membership');
RESET ROLE;
SELECT public.test_assert((SELECT state='suspended' FROM klasse_identity.membership_state WHERE membership_id=public.test_id(102)),'lifecycle suspended');
SELECT public.test_assert((SELECT id=public.test_id(102) FROM public.escola_users WHERE escola_id=public.test_id(100) AND user_id=public.test_id(2)),'membership UUID preserved');
SELECT public.test_assert(NOT EXISTS(SELECT 1 FROM klasse_identity.assignments WHERE membership_id=public.test_id(102) AND revoked_at IS NULL AND superseded_at IS NULL),'all roles remain revoked');
SELECT public.test_assert(NOT EXISTS(SELECT 1 FROM klasse_identity.delegations WHERE membership_id=public.test_id(102) AND revoked_at IS NULL),'all delegation remains revoked');
UPDATE klasse_identity.delegations SET revoked_at=clock_timestamp() WHERE membership_id=public.test_id(101) AND role_code='director_pedagogical';
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 BEGIN
  PERFORM public.klasse_identity_lifecycle(public.test_id(100),public.test_id(2),'reactivate',public.test_id(2001),'Missing recovery delegation');
  RAISE EXCEPTION 'recovery without delegation allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
UPDATE klasse_identity.delegations SET revoked_at=NULL WHERE membership_id=public.test_id(101) AND role_code='director_pedagogical';
SET LOCAL ROLE authenticated;
SELECT public.klasse_identity_lifecycle(public.test_id(100),public.test_id(2),'reactivate',public.test_id(2002),'Recover membership only');
SELECT public.klasse_identity_lifecycle(public.test_id(100),public.test_id(2),'reactivate',public.test_id(2002),'Recover membership only');
RESET ROLE;
SELECT public.test_assert((SELECT state='active' AND legacy_blocked FROM klasse_identity.membership_state WHERE membership_id=public.test_id(102)),'recovered but legacy authority fenced');
SELECT public.test_assert(NOT EXISTS(SELECT 1 FROM klasse_identity.assignments WHERE membership_id=public.test_id(102) AND revoked_at IS NULL AND superseded_at IS NULL),'recovery did not recreate roles');
SELECT public.test_assert(NOT EXISTS(SELECT 1 FROM klasse_identity.delegations WHERE membership_id=public.test_id(102) AND revoked_at IS NULL),'recovery did not restore delegation');
SELECT set_config('test.uid',public.test_id(2)::text,false),set_config('test.sid',public.test_id(21)::text,false);
SET LOCAL ROLE authenticated;
SELECT public.test_assert(NOT(public.klasse_identity_preview(public.test_id(100),'curriculum.manage')->>'candidate_allowed')::boolean,'old session denied after recovery');
SELECT public.test_assert((public.klasse_identity_preview(public.test_id(200),'academic.summary')->>'candidate_allowed')::boolean,'other school keeps the same session');
RESET ROLE;
INSERT INTO auth.sessions(id,user_id) VALUES(public.test_id(22),public.test_id(2));
SELECT set_config('test.sid',public.test_id(22)::text,false);
SET LOCAL ROLE authenticated;
SELECT public.test_assert(NOT(public.klasse_identity_preview(public.test_id(100),'curriculum.manage')->>'candidate_allowed')::boolean,'fresh login alone has no authority');
RESET ROLE;
SELECT set_config('test.uid',public.test_id(1)::text,false),set_config('test.sid',public.test_id(10)::text,false);
SET LOCAL ROLE authenticated;
SELECT public.klasse_identity_change(public.test_id(100),public.test_id(2),'assign','director_pedagogical',NULL,public.test_id(2003),'Explicit new authority',clock_timestamp()+interval '5 minutes');
RESET ROLE;
SELECT set_config('test.uid',public.test_id(2)::text,false),set_config('test.sid',public.test_id(21)::text,false);
SET LOCAL ROLE authenticated;
SELECT public.test_assert(NOT(public.klasse_identity_preview(public.test_id(100),'curriculum.manage')->>'candidate_allowed')::boolean,'new role does not revive old session');
SELECT set_config('test.sid',public.test_id(22)::text,false);
SELECT public.test_assert((public.klasse_identity_preview(public.test_id(100),'curriculum.manage')->>'candidate_allowed')::boolean,'fresh session with explicit role allowed');
RESET ROLE;
SELECT set_config('test.uid',public.test_id(1)::text,false),set_config('test.sid',public.test_id(10)::text,false);
SET LOCAL ROLE authenticated;
SELECT public.klasse_identity_lifecycle(public.test_id(100),public.test_id(2),'close',public.test_id(2004),'Close institutional membership');
DO $$ BEGIN
 BEGIN
  PERFORM public.klasse_identity_lifecycle(public.test_id(100),public.test_id(2),'reactivate',public.test_id(2005),'Attempt reopening closed');
  RAISE EXCEPTION 'terminal close reopened';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SELECT public.test_assert((SELECT count(*)=3 FROM klasse_identity.authority_events WHERE operation_id IN (public.test_id(2000),public.test_id(2002),public.test_id(2004))),'one atomic event per transition');
SELECT public.test_assert(NOT has_function_privilege('service_role','public.klasse_identity_lifecycle(uuid,uuid,text,uuid,text)','EXECUTE'),'service cannot impersonate lifecycle actor');
ROLLBACK;
SELECT 'PASS lifecycle: stable membership, explicit recovery, no restored grants, stale session denied, other school preserved, terminal close';
