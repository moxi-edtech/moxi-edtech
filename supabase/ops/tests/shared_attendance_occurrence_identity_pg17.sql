\set ON_ERROR_STOP on
CREATE SCHEMA internal;
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE TABLE internal.shared_lesson_groups (id uuid PRIMARY KEY);
INSERT INTO internal.shared_lesson_groups VALUES ('10000000-0000-0000-0000-000000000001');
\ir ../candidates/shared_attendance_occurrence_identity_v1.sql
INSERT INTO internal.shared_attendance_occurrences
 (group_id, school_id, year_id, subject_id, professor_id, attendance_day, occurrence_no, begins_at, ends_at)
SELECT '10000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000002',
 '10000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000004',
 '10000000-0000-0000-0000-000000000005', '2026-12-21', n,
 '2026-12-21 08:00+01'::timestamptz + (n-1)*interval '2 hours',
 '2026-12-21 08:45+01'::timestamptz + (n-1)*interval '2 hours' FROM generate_series(1,2) n;
INSERT INTO internal.shared_attendance_occurrence_members
SELECT id, school_id, attendance_day, format('20000000-0000-0000-0000-00000000000%s',n)::uuid,
 format('30000000-0000-0000-0000-00000000000%s',n)::uuid,
 format('40000000-0000-0000-0000-0000000000%s%s',occurrence_no,n)::uuid,school_id
FROM internal.shared_attendance_occurrences CROSS JOIN generate_series(1,3) n;
DO $test$
BEGIN
 IF (SELECT count(*) FROM internal.shared_attendance_occurrences) <> 2
 OR (SELECT count(*) FROM internal.shared_attendance_occurrence_members) <> 6
 OR pg_catalog.has_table_privilege('authenticated','internal.shared_attendance_occurrences','INSERT')
 OR pg_catalog.has_table_privilege('authenticated','internal.shared_attendance_occurrence_members','SELECT')
 THEN RAISE EXCEPTION 'bad fixture result'; END IF;
 BEGIN
  INSERT INTO internal.shared_attendance_occurrence_members
  SELECT id, '00000000-0000-0000-0000-000000000001', attendance_day, school_id, subject_id, year_id, id
  FROM internal.shared_attendance_occurrences LIMIT 1;
  RAISE EXCEPTION 'foreign-school member accepted';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 BEGIN
  DELETE FROM internal.shared_attendance_occurrence_members;
  RAISE EXCEPTION 'history deletion accepted';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
END
$test$;

