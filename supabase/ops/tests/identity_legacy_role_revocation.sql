-- Disposable fixture only, after identity_core.sql test has populated history.
BEGIN;
-- The preceding expiry/concurrency test deliberately leaves the synthetic
-- teacher delegation expired. Establish this scenario's own delegation;
-- transaction rollback preserves the earlier negative test and its history.
UPDATE klasse_identity.delegations SET valid_until=clock_timestamp()+interval '1 hour'
 WHERE membership_id=public.test_id(101) AND role_code='teacher' AND revoked_at IS NULL;
SELECT public.test_assert((SELECT valid_until>clock_timestamp()+interval '10 minutes'
 FROM klasse_identity.delegations WHERE membership_id=public.test_id(101) AND role_code='teacher' AND revoked_at IS NULL),'independent unexpired teaching delegation');
INSERT INTO klasse_identity.domain_transition(school_id,domain,mode) VALUES(public.test_id(100),'identity_admin','read_only'),(public.test_id(100),'teaching_access','enforced') ON CONFLICT(school_id,domain) DO UPDATE SET mode=excluded.mode;
UPDATE klasse_identity.membership_state SET state='active',legacy_blocked=false,session_valid_after='-infinity' WHERE membership_id=public.test_id(102);
UPDATE public.escola_users SET papel='secretaria' WHERE id=public.test_id(102);
UPDATE public.profiles SET role='secretaria' WHERE user_id=public.test_id(2);
UPDATE klasse_identity.assignments SET revoked_at=clock_timestamp() WHERE membership_id=public.test_id(102) AND role_code='director_pedagogical' AND revoked_at IS NULL AND superseded_at IS NULL;
UPDATE public.turma_disciplinas SET professor_id=public.test_id(400) WHERE id=public.test_id(902);
INSERT INTO klasse_identity.assignments(membership_id,role_code,scope_kind,created_by,operation_id)
 VALUES(public.test_id(102),'secretary','school',public.test_id(1),public.test_id(4100));
SELECT set_config('test.uid',public.test_id(1)::text,false),set_config('test.sid',public.test_id(10)::text,false);
SET LOCAL ROLE authenticated;
SELECT public.klasse_identity_change(public.test_id(100),public.test_id(2),'assign','teacher',NULL,public.test_id(4101),'Explicit teaching authority',clock_timestamp()+interval '10 minutes');
SELECT public.klasse_identity_change(public.test_id(100),public.test_id(2),'assign','class_director',NULL,public.test_id(4102),'Independent class direction',clock_timestamp()+interval '10 minutes');
RESET ROLE;
SELECT set_config('test.teacher_assignment',(SELECT id::text FROM klasse_identity.assignments WHERE operation_id=public.test_id(4101)),false);
CREATE TABLE public.identity_test_role_records(escola_id uuid,scope text,PRIMARY KEY(escola_id,scope));
INSERT INTO public.identity_test_role_records VALUES
 (public.test_id(100),'teacher'),(public.test_id(100),'secretary'),(public.test_id(100),'class_director'),(public.test_id(200),'teacher');
ALTER TABLE public.identity_test_role_records ENABLE ROW LEVEL SECURITY;
-- Deliberately emulate legacy independent role predicates, as in production.
CREATE POLICY teacher_read ON public.identity_test_role_records FOR SELECT TO authenticated USING(
 scope='teacher' AND public.has_access_to_escola_fast(escola_id)
 AND public.klasse_identity_legacy_role_allowed(escola_id,'teacher'));
CREATE POLICY secretary_read ON public.identity_test_role_records FOR SELECT TO authenticated USING(
 scope='secretary' AND public.user_has_role_in_school(escola_id,ARRAY['professor','secretaria']));
CREATE POLICY class_direction_read ON public.identity_test_role_records FOR SELECT TO authenticated USING(
 scope='class_director' AND public.has_access_to_escola_fast(escola_id)
 AND public.klasse_identity_legacy_role_allowed(escola_id,'class_director'));
GRANT SELECT ON public.identity_test_role_records TO authenticated;
SELECT set_config('test.uid',public.test_id(2)::text,false),set_config('test.sid',public.test_id(21)::text,false);
SET LOCAL ROLE authenticated;
SELECT public.test_assert((SELECT count(*)=4 FROM public.identity_test_role_records),'all independent branches initially available');
SELECT public.test_assert(public.user_has_role_in_school(public.test_id(100),ARRAY['professor']),'composite user can exercise teaching with explicit grant');
SELECT public.test_assert((public.klasse_identity_preview(public.test_id(100),'enrollments.read')->>'candidate_allowed')::boolean,'secretary before');
RESET ROLE;
SELECT set_config('test.uid',public.test_id(1)::text,false),set_config('test.sid',public.test_id(10)::text,false);
SET LOCAL ROLE authenticated;
SELECT public.klasse_identity_teaching_change(public.test_id(100),public.test_id(2),'operacoes','teacher','suspend',current_setting('test.teacher_assignment')::uuid,public.test_id(4103),'Suspend teaching only');
SELECT public.klasse_identity_teaching_change(public.test_id(100),public.test_id(2),'operacoes','teacher','suspend',current_setting('test.teacher_assignment')::uuid,public.test_id(4103),'Suspend teaching only');
RESET ROLE;
SELECT set_config('test.uid',public.test_id(2)::text,false),set_config('test.sid',public.test_id(21)::text,false);
SET LOCAL ROLE authenticated;
SELECT public.test_assert(NOT public.klasse_identity_legacy_role_allowed(public.test_id(100),'teacher'),'teaching denied on same session');
SELECT public.test_assert(public.user_has_role_in_school(public.test_id(100),ARRAY['professor','secretaria']),'mixed request retains secretarial role');
SELECT public.test_assert(public.has_access_to_escola_fast(public.test_id(100)),'school membership remains active');
SELECT public.test_assert((public.klasse_identity_preview(public.test_id(100),'enrollments.read')->>'candidate_allowed')::boolean,'secretary after');
SELECT public.test_assert(NOT(public.klasse_identity_preview(public.test_id(100),'grades.read',NULL,public.test_id(902))->>'candidate_allowed')::boolean,'teaching grant denied in candidate evaluator');
SELECT public.test_assert((SELECT count(*)=3 FROM public.identity_test_role_records),'only local teaching branch removed');
SELECT public.test_assert(EXISTS(SELECT 1 FROM public.identity_test_role_records WHERE escola_id=public.test_id(200) AND scope='teacher'),'other school remains available');
RESET ROLE;
-- Simulate a stale legacy role and verify the general role helper cannot revive it.
UPDATE public.escola_users SET papel='professor' WHERE id=public.test_id(102);
SET LOCAL ROLE authenticated;
SELECT public.test_assert(NOT public.user_has_role_in_school(public.test_id(100),ARRAY['professor']),'legacy professor label cannot revive teaching');
RESET ROLE;
UPDATE public.escola_users SET papel='secretaria' WHERE id=public.test_id(102);
SELECT public.test_assert((SELECT state='active' AND NOT legacy_blocked FROM klasse_identity.membership_state WHERE membership_id=public.test_id(102)),'no membership-wide suspension');
SELECT public.test_assert(EXISTS(SELECT 1 FROM auth.sessions WHERE id=public.test_id(21) AND user_id=public.test_id(2)),'same global session preserved');
SELECT public.test_assert((SELECT count(*)=1 FROM klasse_identity.authority_events WHERE operation_id=public.test_id(4103)),'idempotent role audit');
SELECT public.test_assert(NOT has_function_privilege('anon','public.klasse_identity_legacy_role_allowed(uuid,text)','EXECUTE') AND NOT has_function_privilege('service_role','public.klasse_identity_legacy_role_allowed(uuid,text)','EXECUTE'),'no anonymous or service endpoint');
SELECT set_config('test.uid',public.test_id(1)::text,false),set_config('test.sid',public.test_id(10)::text,false);
SET LOCAL ROLE authenticated;
SELECT public.test_assert((public.klasse_identity_teaching_controls(public.test_id(100),public.test_id(2),'operacoes')->>'available')::boolean,'controls available with scoped delegation');
SELECT public.klasse_identity_teaching_change(public.test_id(100),public.test_id(2),'operacoes','teacher','reactivate',current_setting('test.teacher_assignment')::uuid,public.test_id(4104),'Reactivate only teaching',clock_timestamp()+interval '10 minutes');
RESET ROLE;
SELECT set_config('test.uid',public.test_id(2)::text,false),set_config('test.sid',public.test_id(21)::text,false);
SET LOCAL ROLE authenticated;
SELECT public.test_assert(public.user_has_role_in_school(public.test_id(100),ARRAY['professor']),'explicit reactivation restores only teaching');
SELECT public.test_assert(public.user_has_role_in_school(public.test_id(100),ARRAY['secretaria']),'secretary still active');
RESET ROLE;
ROLLBACK;
SELECT 'PASS selective teaching revocation: same session, secretary and other school preserved; no legacy teacher fallback';
