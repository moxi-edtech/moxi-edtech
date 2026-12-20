-- Reconcile the existing helper with the already-approved 35-capability wire contract.
-- Same signature, identity/tenant checks, owner and ACL. No preset-derived grant.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $cap$
DECLARE def text; old_list text:='''academic.settings.manage'',''academic.close'',''exams.author'',''exams.distribute'',''exams.print'',''documents.academic.issue'',''documents.academic.read'''; new_list text:='''dashboard.read'',''academic.summary'',''curriculum.read'',''curriculum.manage'',''classes.read'',''classes.create'',''classes.edit'',''teachers.read'',''teachers.assign'',''teachers.replace'',''teachers.remove'',''teachers.workload.manage'',''teachers.regime.manage'',''schedules.read'',''schedules.publish_initial'',''schedules.sync_assignments'',''schedules.manage'',''grades.read'',''grades.reopen'',''exams.read'',''exams.review'',''exams.approve'',''exams.author'',''exams.distribute'',''exams.print'',''students.read'',''attendance.read'',''lessons.review'',''academic.close'',''reports.academic'',''calendar.read'',''calendar.manage'',''academic.settings.manage'',''documents.academic.read'',''documents.academic.issue''';
BEGIN
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('klasse_private.has_academic_capability(uuid,text)'))
 IS DISTINCT FROM 'a0002244884f956bd668cbe23ecc3409' THEN RAISE EXCEPTION 'ACADEMIC_CAPABILITY_CONTRACT_BASELINE_CHANGED'; END IF;
 SELECT pg_get_functiondef('klasse_private.has_academic_capability(uuid,text)'::regprocedure) INTO def;
 IF (length(def)-length(replace(def,old_list,'')))/length(old_list)<>1 THEN
 RAISE EXCEPTION 'ACADEMIC_CAPABILITY_CONTRACT_GUARD_CHANGED'; END IF;
 EXECUTE replace(def,old_list,new_list);
END $cap$;
COMMIT;
