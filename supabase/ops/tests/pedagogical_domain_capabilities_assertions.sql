\set ON_ERROR_STOP on
BEGIN;
CREATE TABLE public.fixture_authority_payloads(name text,payload jsonb);
DO $tests$
DECLARE a uuid:='00000000-0000-4000-8000-000000000001'; actor uuid:='10000000-0000-4000-8000-000000000001';
 r record; g record; payload jsonb; baseline jsonb; actual text[]; expected text[]; n integer; reset_sql text;
BEGIN
 -- CREATE OR REPLACE must preserve the existing signature, owner and ACL.
 IF EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN public.fixture_authority_function_meta m
   WHERE p.oid='klasse_private.institutional_membership_authority(uuid)'::regprocedure
   AND (p.proowner IS DISTINCT FROM m.proowner OR p.proacl IS DISTINCT FROM m.proacl
     OR p.prorettype IS DISTINCT FROM m.prorettype OR pg_get_function_identity_arguments(p.oid) IS DISTINCT FROM m.args))
 THEN RAISE EXCEPTION 'authority owner/ACL/signature changed'; END IF;
 SELECT count(*) INTO n FROM pg_attribute at JOIN pg_attrdef d ON d.adrelid=at.attrelid AND d.adnum=at.attnum
 WHERE at.attrelid='klasse_presence_private.institutional_staff_rollout'::regclass AND at.attname IN (
 'pedagogical_students_enabled','pedagogical_attendance_enabled','pedagogical_lessons_enabled','pedagogical_academic_close_enabled',
 'pedagogical_reports_enabled','pedagogical_calendar_read_enabled','pedagogical_calendar_manage_enabled','pedagogical_preferences_enabled',
 'pedagogical_teacher_workload_enabled','pedagogical_teacher_regimes_enabled','pedagogical_academic_documents_enabled','pedagogical_exam_authoring_enabled')
 AND at.atttypid='boolean'::regtype AND at.attnotnull AND pg_get_expr(d.adbin,d.adrelid)='false';
 IF n<>12 THEN RAISE EXCEPTION 'expected twelve NOT NULL boolean false defaults, got %',n; END IF;
 IF EXISTS((SELECT schemaname,tablename,policyname,permissive,roles,cmd,qual,with_check FROM pg_policies EXCEPT SELECT * FROM public.fixture_authority_policy_baseline)
 UNION ALL (SELECT * FROM public.fixture_authority_policy_baseline EXCEPT SELECT schemaname,tablename,policyname,permissive,roles,cmd,qual,with_check FROM pg_policies))
 THEN RAISE EXCEPTION 'authority candidate changed RLS'; END IF;
 -- Every existing actor/school snapshot is byte-equivalent as JSONB with defaults off.
 FOR r IN SELECT * FROM public.fixture_authority_snapshots LOOP
  PERFORM set_config('test.uid',r.actor::text,true);
  payload:=public.klasse_institutional_membership_authority(r.school);
  IF payload IS DISTINCT FROM r.payload THEN RAISE EXCEPTION 'default changed authority % %',r.actor,r.school; END IF;
  IF payload IS NOT NULL THEN INSERT INTO public.fixture_authority_payloads VALUES('defaults',payload); END IF;
 END LOOP;
 PERFORM set_config('test.uid',actor::text,true);
 baseline:=public.klasse_institutional_membership_authority(a);
 IF jsonb_array_length(baseline->'capabilities')<>20 THEN RAISE EXCEPTION 'baseline should contain twenty capabilities'; END IF;
 reset_sql:='UPDATE klasse_presence_private.institutional_staff_rollout SET '
  ||(SELECT string_agg(format('%I=false',at.attname),',') FROM pg_attribute at
     WHERE at.attrelid='klasse_presence_private.institutional_staff_rollout'::regclass AND at.attnum>11 AND NOT at.attisdropped)
  ||' WHERE school_id=$1';
 FOR g IN SELECT * FROM (VALUES
  ('pedagogical_students_enabled',ARRAY['students.read'],ARRAY[]::text[]),
  ('pedagogical_attendance_enabled',ARRAY['attendance.read'],ARRAY[]::text[]),
  ('pedagogical_lessons_enabled',ARRAY['lessons.review'],ARRAY[]::text[]),
  ('pedagogical_academic_close_enabled',ARRAY['academic.close','attendance.read'],ARRAY['pedagogical_attendance_enabled']),
  ('pedagogical_reports_enabled',ARRAY['reports.academic'],ARRAY[]::text[]),
  ('pedagogical_calendar_read_enabled',ARRAY['calendar.read'],ARRAY[]::text[]),
  ('pedagogical_calendar_manage_enabled',ARRAY['calendar.read','calendar.manage'],ARRAY['pedagogical_calendar_read_enabled']),
  ('pedagogical_preferences_enabled',ARRAY['academic.settings.manage'],ARRAY[]::text[]),
  ('pedagogical_teacher_workload_enabled',ARRAY['teachers.workload.manage'],ARRAY[]::text[]),
  ('pedagogical_teacher_regimes_enabled',ARRAY['teachers.regime.manage'],ARRAY[]::text[]),
  ('pedagogical_academic_documents_enabled',ARRAY['documents.academic.read','documents.academic.issue'],ARRAY[]::text[]),
  ('pedagogical_exam_authoring_enabled',ARRAY['exams.author','exams.distribute','exams.print'],ARRAY[]::text[])
 ) gates(col,caps,deps) LOOP
  EXECUTE reset_sql USING a;
  FOR r IN SELECT unnest(g.deps) AS col LOOP
   EXECUTE format('UPDATE klasse_presence_private.institutional_staff_rollout SET %I=true WHERE school_id=$1',r.col) USING a;
  END LOOP;
  EXECUTE format('UPDATE klasse_presence_private.institutional_staff_rollout SET %I=true WHERE school_id=$1',g.col) USING a;
  payload:=public.klasse_institutional_membership_authority(a);
  SELECT array_agg(cap ORDER BY cap) INTO actual FROM (
    SELECT jsonb_array_elements_text(payload->'capabilities') cap EXCEPT SELECT jsonb_array_elements_text(baseline->'capabilities')) q;
  SELECT array_agg(cap ORDER BY cap) INTO expected FROM unnest(g.caps) cap;
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'gate %: expected %, got %',g.col,expected,actual; END IF;
  INSERT INTO public.fixture_authority_payloads VALUES(g.col,payload);
  -- Changing a school's gates cannot change the Director-Geral or the other school.
  PERFORM set_config('test.uid','10000000-0000-4000-8000-000000000002',true);
  IF public.klasse_institutional_membership_authority(a) IS DISTINCT FROM
    (SELECT s.payload FROM public.fixture_authority_snapshots s WHERE s.actor=auth.uid() AND s.school=a)
  THEN RAISE EXCEPTION 'gate leaked into Director-Geral'; END IF;
  PERFORM set_config('test.uid',actor::text,true);
  IF public.klasse_institutional_membership_authority('00000000-0000-4000-8000-000000000002') IS NOT NULL THEN RAISE EXCEPTION 'foreign school granted'; END IF;
 END LOOP;
 EXECUTE reset_sql USING a;
 -- Database dependency constraints must reject incomplete gate combinations.
 BEGIN
  UPDATE klasse_presence_private.institutional_staff_rollout SET pedagogical_assignments_enabled=false,pedagogical_students_enabled=true WHERE school_id=a;
  RAISE EXCEPTION 'assignments dependency accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  UPDATE klasse_presence_private.institutional_staff_rollout SET pedagogical_calendar_manage_enabled=true WHERE school_id=a;
  RAISE EXCEPTION 'calendar dependency accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  UPDATE klasse_presence_private.institutional_staff_rollout SET pedagogical_academic_close_enabled=true WHERE school_id=a;
  RAISE EXCEPTION 'close dependency accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  UPDATE klasse_presence_private.institutional_staff_rollout SET pedagogical_exams_enabled=false,pedagogical_exam_authoring_enabled=true WHERE school_id=a;
  RAISE EXCEPTION 'exam dependency accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 -- All gates together remain academic, distinct and exactly enumerated.
 EXECUTE replace(reset_sql,'=false','=true') USING a;
 payload:=public.klasse_institutional_membership_authority(a);
 IF jsonb_array_length(payload->'capabilities')<>35 OR
   (SELECT count(DISTINCT cap) FROM jsonb_array_elements_text(payload->'capabilities') cap)<>35
 THEN RAISE EXCEPTION 'all gates should produce thirty-five distinct capabilities'; END IF;
 IF payload->'capabilities' ?| ARRAY['finance.read','finance.summary','payments.receive','enrollments.create','access.manage','staff.manage','staff.workload','school.settings','documents.issue']
 THEN RAISE EXCEPTION 'non-academic authority leaked'; END IF;
 INSERT INTO public.fixture_authority_payloads VALUES('all_domains',payload);
 UPDATE klasse_presence_private.institutional_staff_rollout SET enabled=false WHERE school_id=a;
 IF public.klasse_institutional_membership_authority(a) IS NOT NULL THEN RAISE EXCEPTION 'main gate off accepted'; END IF;
 UPDATE klasse_presence_private.institutional_staff_rollout SET enabled=true WHERE school_id=a;
 UPDATE auth.fixture_sessions SET live=false WHERE user_id=actor;
 IF public.klasse_institutional_membership_authority(a) IS NOT NULL THEN RAISE EXCEPTION 'revoked session accepted'; END IF;
 UPDATE auth.fixture_sessions SET live=true,rotation_required=true WHERE user_id=actor;
 IF public.klasse_institutional_membership_authority(a) IS NOT NULL THEN RAISE EXCEPTION 'password rotation accepted'; END IF;
 UPDATE auth.fixture_sessions SET rotation_required=false,session_stale=true WHERE user_id=actor;
 IF public.klasse_institutional_membership_authority(a) IS NOT NULL THEN RAISE EXCEPTION 'stale session accepted'; END IF;
 UPDATE auth.fixture_sessions SET session_stale=false WHERE user_id=actor;
 INSERT INTO klasse_presence_private.school_staff_suspensions VALUES(a,actor);
 IF public.klasse_institutional_membership_authority(a) IS NOT NULL THEN RAISE EXCEPTION 'suspension accepted'; END IF;
 DELETE FROM klasse_presence_private.school_staff_suspensions WHERE school_id=a AND user_id=actor;
 UPDATE public.escolas SET status='suspensa' WHERE id=a;
 IF public.klasse_institutional_membership_authority(a) IS NOT NULL THEN RAISE EXCEPTION 'inactive school accepted'; END IF;
 UPDATE public.escolas SET status='ativa',tenant_type='formacao' WHERE id=a;
 IF public.klasse_institutional_membership_authority(a) IS NOT NULL THEN RAISE EXCEPTION 'formation tenant accepted'; END IF;
 UPDATE public.escolas SET tenant_type='k12' WHERE id=a;
 UPDATE public.profiles SET deleted_at=now() WHERE user_id=actor;
 IF public.klasse_institutional_membership_authority(a) IS NOT NULL THEN RAISE EXCEPTION 'archived identity accepted'; END IF;
 UPDATE public.profiles SET deleted_at=NULL,role='guest' WHERE user_id=actor;
 IF public.klasse_institutional_membership_authority(a) IS NOT NULL THEN RAISE EXCEPTION 'guest identity accepted'; END IF;
 UPDATE public.profiles SET role='diretor_pedagogico' WHERE user_id=actor;
 DELETE FROM public.escola_users WHERE escola_id=a AND user_id=actor;
 IF public.klasse_institutional_membership_authority(a) IS NOT NULL THEN RAISE EXCEPTION 'missing membership accepted'; END IF;
END $tests$;
-- An ordinary client cannot turn on its gates or read the private grant store.
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 BEGIN
  UPDATE klasse_presence_private.institutional_staff_rollout SET pedagogical_students_enabled=true;
  RAISE EXCEPTION 'client changed own gate';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
-- Cross-layer proof: these exact SQL payloads are validated by the real TS parser.
SELECT jsonb_build_object('name',name,'payload',payload)::text FROM public.fixture_authority_payloads;
ROLLBACK;
