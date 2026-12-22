-- Disposable PG17 only; real membership rows plus the existing fixture JWT.
BEGIN;
INSERT INTO auth.users(id) VALUES('a7000000-0000-4000-8000-000000000020') ON CONFLICT DO NOTHING;
INSERT INTO auth.sessions(id,user_id,not_after)
 VALUES('a7000000-0000-4000-8000-000000000098','a7000000-0000-4000-8000-000000000020',now()+interval '1 hour');
UPDATE klasse_presence_private.institutional_staff_rollout
SET enabled=true,pedagogical_assignments_enabled=true,pedagogical_classes_enabled=true,
 pedagogical_assignment_changes_enabled=true,pedagogical_timetables_enabled=true,
 pedagogical_timetable_sync_enabled=true,pedagogical_timetable_editor_enabled=true
WHERE school_id='a7000000-0000-4000-8000-000000000001';
SELECT set_config('request.jwt.claim.role','authenticated',true),
 set_config('request.jwt.claims','{"role":"authenticated","sub":"a7000000-0000-4000-8000-000000000020","session_id":"a7000000-0000-4000-8000-000000000098"}',true),
 set_config('request.jwt.claim.sub','a7000000-0000-4000-8000-000000000020',true),
 set_config('fixture.tenant','a7000000-0000-4000-8000-000000000001',true),
 set_config('fixture.actor','a7000000-0000-4000-8000-000000000020',true),set_config('fixture.live','true',true);
DO $check$
DECLARE
 s CONSTANT uuid:='a7000000-0000-4000-8000-000000000001';
 actor CONSTANT uuid:='a7000000-0000-4000-8000-000000000020';
 foreign_school CONSTANT uuid:='a7000000-0000-4000-8000-000000000002';
 required CONSTANT text[]:=ARRAY['classes.read','classes.create','classes.edit','teachers.read','teachers.assign','teachers.replace','teachers.remove','schedules.read','schedules.publish_initial','schedules.sync_assignments','schedules.manage'];
 a jsonb;
 who text;
BEGIN
 FOREACH who IN ARRAY ARRAY['diretor','diretor_pedagogico','professor','aluno'] LOOP
   RESET ROLE;
   -- papel's schema is text on this canonical fixture.
   UPDATE public.escola_users SET papel=who WHERE escola_id=s AND user_id=actor;
   IF NOT FOUND THEN RAISE EXCEPTION 'missing parity fixture membership'; END IF;
   PERFORM set_config('fixture.role',who,true);
   SET LOCAL ROLE authenticated;
   a:=public.klasse_institutional_membership_authority(s);
   IF who IN ('diretor','diretor_pedagogico') THEN
     IF a->>'membership_role' IS DISTINCT FROM who OR a->>'user_id' IS DISTINCT FROM actor::text
       OR a->>'school_id' IS DISTINCT FROM s::text
       OR NOT coalesce(a->'capabilities' ?& required,false)
       OR coalesce(a->'capabilities' ?| ARRAY['finance.read','finance.summary','staff.manage','access.manage'],false)
     THEN RAISE EXCEPTION 'missing or excessive parity authority for %',who; END IF;
   ELSIF a IS NOT NULL THEN RAISE EXCEPTION 'non-director returned authority for %',who; END IF;
   IF public.klasse_institutional_membership_authority(foreign_school) IS NOT NULL THEN
     RAISE EXCEPTION 'foreign school authority for %',who; END IF;
 END LOOP;
 RESET ROLE;
 UPDATE public.escola_users SET papel='diretor' WHERE escola_id=s AND user_id=actor;
 UPDATE klasse_presence_private.institutional_staff_rollout SET pedagogical_timetable_editor_enabled=false WHERE school_id=s;
 PERFORM set_config('fixture.role','diretor',true);
 SET LOCAL ROLE authenticated;
 a:=public.klasse_institutional_membership_authority(s);
 IF NOT coalesce(a->'capabilities' ? 'schedules.read',false) OR coalesce(a->'capabilities' ? 'schedules.manage',false)
 THEN RAISE EXCEPTION 'closed editor gate bypassed'; END IF;
 RESET ROLE;
 UPDATE klasse_presence_private.institutional_staff_rollout SET enabled=false WHERE school_id=s;
 SET LOCAL ROLE authenticated;
 a:=public.klasse_institutional_membership_authority(s);
 IF a IS NULL OR coalesce(a->'capabilities' ?| required,false)
 THEN RAISE EXCEPTION 'disabled school gates bypassed'; END IF;
 RESET ROLE;
 -- The fixture installs the real live-session guard during later PG17 tests.
 -- Revoke the actual disposable session, not merely the old fixture flag.
 DELETE FROM auth.sessions WHERE id='a7000000-0000-4000-8000-000000000098' AND user_id=actor;
 IF NOT FOUND THEN RAISE EXCEPTION 'missing disposable session to revoke'; END IF;
 PERFORM set_config('fixture.live','false',true);
 SET LOCAL ROLE authenticated;
 IF coalesce(public.klasse_auth_session_live(),false) OR public.klasse_institutional_membership_authority(s) IS NOT NULL THEN RAISE EXCEPTION 'revoked session returned authority'; END IF;
 RESET ROLE;
END $check$;
ROLLBACK;
SELECT 'PASS directors class/timetable capability parity, role/tenant negatives, closed editor, revoked session';
