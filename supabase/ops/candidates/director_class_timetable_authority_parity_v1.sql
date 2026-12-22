-- Incremental exact-role class/timetable presentation parity. No table policy,
-- ACL, role assignment or writer change. Both exact directors consume the
-- existing school-specific rollout (closed gates remain closed).
BEGIN;
SET LOCAL lock_timeout='5s';
DO $apply$
DECLARE
 f regprocedure:=to_regprocedure('klasse_private.institutional_membership_authority(uuid)');
 ddl text; previous_acl aclitem[]; previous_owner oid;
 old_block CONSTANT text:=$old$   IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled) THEN
     v_caps:=v_caps||ARRAY['classes.read','teachers.read','teachers.assign'];
   END IF;
   IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_classes_enabled) THEN
     v_caps:=v_caps||ARRAY['classes.create','classes.edit'];
   END IF;
   IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
     WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_assignment_changes_enabled) THEN
     v_caps:=v_caps||ARRAY['teachers.replace','teachers.remove'];
   END IF;
   IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_timetables_enabled) THEN
     v_caps:=v_caps||ARRAY['schedules.read','schedules.publish_initial'];
   END IF;
   IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
     WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled
       AND g.pedagogical_assignment_changes_enabled AND g.pedagogical_timetables_enabled AND g.pedagogical_timetable_sync_enabled) THEN
     v_caps:=v_caps||ARRAY['schedules.sync_assignments'];
     IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g WHERE g.school_id=p_school AND g.pedagogical_timetable_editor_enabled) THEN
       v_caps:=v_caps||ARRAY['schedules.manage'];
     END IF;
   END IF;
$old$;
 tail CONSTANT text:=$tail$ END CASE;
 RETURN jsonb_build_object('user_id',v_uid,'school_id',p_school,'membership_role',v_role,$tail$;
BEGIN
 IF f IS NULL OR NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=f AND
   md5(btrim(prosrc)) IN ('c4f95b084b67feaecb11e0aa8b2a2c06','0d02524144fef548de6987d36c6181c8')
   AND prosecdef AND provolatile='s' AND proconfig=ARRAY['search_path=""']) THEN
   RAISE EXCEPTION 'DIRECTOR_CLASS_TIMETABLE_AUTHORITY_BASELINE_CHANGED';
 END IF;
 SELECT pg_get_functiondef(oid),proacl,proowner INTO STRICT ddl,previous_acl,previous_owner FROM pg_proc WHERE oid=f;
 IF (length(ddl)-length(replace(ddl,old_block,'')))<>length(old_block)
 OR (length(ddl)-length(replace(ddl,tail,'')))<>length(tail) THEN
   RAISE EXCEPTION 'DIRECTOR_CLASS_TIMETABLE_AUTHORITY_FRAGMENT_CHANGED';
 END IF;
 -- Move, rather than duplicate, the existing gated bundle from the DP case.
 ddl:=replace(ddl,old_block,'');
 ddl:=replace(ddl,tail,$new$ END CASE;
 IF v_role IN ('diretor','diretor_pedagogico') THEN
$new$||old_block||$new$ END IF;
 RETURN jsonb_build_object('user_id',v_uid,'school_id',p_school,'membership_role',v_role,$new$);
 EXECUTE ddl;
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=f AND proacl IS NOT DISTINCT FROM previous_acl
    AND proowner=previous_owner AND prosecdef AND provolatile='s' AND proconfig=ARRAY['search_path=""']) THEN
   RAISE EXCEPTION 'DIRECTOR_CLASS_TIMETABLE_AUTHORITY_METADATA_CHANGED';
 END IF;
END $apply$;
NOTIFY pgrst,'reload schema';
COMMIT;
