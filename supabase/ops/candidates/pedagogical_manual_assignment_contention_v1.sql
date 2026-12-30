-- One guarded increment; preserve the installed grants, authority and writer.
-- Only identify the initial lock miss; do not retry business staleness or
-- serialization failures emitted by later steps.
BEGIN;
SET LOCAL lock_timeout='4s';
DO $guard$
DECLARE
  target regprocedure := 'public.assign_professor_turma_disciplina_atomic(uuid,uuid,uuid,uuid,jsonb,jsonb)'::regprocedure;
  before_def text;
  before_acl aclitem[];
  lock_clause constant text := $lock$IF NOT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('klasse:teacher-assign:' || p_escola_id::text,0)) THEN
      RAISE EXCEPTION 'TEACHER_PROPOSAL_CHANGED' USING ERRCODE='PT409';
    END IF;$lock$;
BEGIN
  SELECT pg_get_functiondef(oid), proacl INTO STRICT before_def, before_acl FROM pg_proc WHERE oid=target;
  IF md5(before_def) IS DISTINCT FROM 'a077176f22ea95e529848908569d1d36'
     OR (length(before_def)-length(replace(before_def,lock_clause,''))) <> length(lock_clause) THEN
    RAISE EXCEPTION 'TEACHER_ASSIGNMENT_CONTENTION_PREDECESSOR_CHANGED';
  END IF;
  EXECUTE replace(before_def,lock_clause,replace(lock_clause,'TEACHER_PROPOSAL_CHANGED','TEACHER_ASSIGNMENT_BUSY'));
  IF (SELECT proacl FROM pg_proc WHERE oid=target) IS DISTINCT FROM before_acl THEN
    RAISE EXCEPTION 'TEACHER_ASSIGNMENT_CONTENTION_GRANTS_CHANGED';
  END IF;
END $guard$;
COMMIT;
