-- Foundation only: capture immutable dated group identity, before enabling a writer.
-- No group is expanded from live membership during reads. No backfill or new grants.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE TABLE internal.shared_attendance_occurrences (
 id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
 group_id uuid NOT NULL REFERENCES internal.shared_lesson_groups(id),
 school_id uuid NOT NULL,
 year_id uuid NOT NULL,
 subject_id uuid NOT NULL,
 professor_id uuid NOT NULL,
 attendance_day date NOT NULL,
 occurrence_no integer NOT NULL CHECK (occurrence_no > 0),
 begins_at timestamptz NOT NULL,
 ends_at timestamptz NOT NULL CHECK (ends_at > begins_at),
 UNIQUE (group_id, attendance_day, occurrence_no),
 UNIQUE (id, school_id, attendance_day)
);

CREATE TABLE internal.shared_attendance_occurrence_members (
 occurrence_id uuid NOT NULL,
 school_id uuid NOT NULL,
 attendance_day date NOT NULL,
 turma_id uuid NOT NULL,
 turma_disciplina_id uuid NOT NULL,
 slot_id uuid NOT NULL,
 official_version_id uuid NOT NULL,
 PRIMARY KEY (occurrence_id, turma_id),
 UNIQUE (school_id, turma_disciplina_id, attendance_day, slot_id),
 FOREIGN KEY (occurrence_id, school_id, attendance_day)
   REFERENCES internal.shared_attendance_occurrences(id, school_id, attendance_day)
);

ALTER TABLE internal.shared_attendance_occurrences ENABLE ROW LEVEL SECURITY;
ALTER TABLE internal.shared_attendance_occurrence_members ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON internal.shared_attendance_occurrences, internal.shared_attendance_occurrence_members
 FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION internal.shared_attendance_immutable_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $immutable$
BEGIN
  RAISE EXCEPTION 'SHARED_ATTENDANCE_OCCURRENCE_IMMUTABLE' USING ERRCODE='55000';
END
$immutable$;
REVOKE ALL ON FUNCTION internal.shared_attendance_immutable_v1() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER shared_attendance_occurrences_immutable BEFORE UPDATE OR DELETE OR TRUNCATE
 ON internal.shared_attendance_occurrences FOR EACH STATEMENT EXECUTE FUNCTION internal.shared_attendance_immutable_v1();
CREATE TRIGGER shared_attendance_members_immutable BEFORE UPDATE OR DELETE OR TRUNCATE
 ON internal.shared_attendance_occurrence_members FOR EACH STATEMENT EXECUTE FUNCTION internal.shared_attendance_immutable_v1();

-- Predecessor remains unchanged: existing daily attendance readers and writers
-- retain their previous behaviour. No portal may write this foundation yet.
COMMIT;

